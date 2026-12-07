import {
  CURRENCY_CODES,
  SUPPORT_STATUSES,
  TICKET_ID_PATTERN,
  parseMoneyInput,
} from '@mirhalgo/shared';
import type { CurrencyCode, SupportStatus } from '@mirhalgo/shared';
import { SeedError } from './demoCompany.js';
import { mapRpcError } from './marketplace.js';
import { db } from '../lib/supabase.js';
import { recordManualPayment } from './payments/index.js';
import { supportReply } from './support.js';

/*
 * MW_006 protected CLI scripts (no admin panel yet). Same safety rules as approve-company:
 * a dry run without --yes, NODE_ENV=production only with --allow-production.
 *
 *   approve-change <change id>                       a pending service change (spec §8.2)
 *   approve-document <document id>                   a replaced company document (spec §8.3)
 *   ticket-reply <TK-000001> "<message>" [--status=in_progress|resolved]   (spec §10)
 *   record-payment <MG1001> <amount> <currency> <reference>   ManualProvider (spec §12.3)
 */

export type CliCommand =
  | { kind: 'approve-change'; id: string }
  | { kind: 'approve-document'; id: string }
  | { kind: 'ticket-reply'; id: string; message: string; status?: SupportStatus }
  | {
      kind: 'record-payment';
      reference: string;
      amountMinor: number;
      currency: CurrencyCode;
      providerRef: string;
    };

export type CliInput = { command: CliCommand; write: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USAGE: Record<CliCommand['kind'], string> = {
  'approve-change': 'usage: approve-change <change id> [--yes]',
  'approve-document': 'usage: approve-document <document id> [--yes]',
  'ticket-reply':
    'usage: ticket-reply <TK-000001> "<message>" [--status=in_progress|resolved] [--yes]',
  'record-payment': 'usage: record-payment <MG1001> <amount> <currency> <reference> [--yes]',
};

export function parseCliInput(
  kind: CliCommand['kind'],
  argv: readonly string[],
  nodeEnv: string,
): CliInput {
  const flags = argv.filter((a) => a.startsWith('--'));
  const args = argv.filter((a) => !a.startsWith('--'));
  const allowed = ['--yes', '--allow-production'];
  const status = flags.find((f) => f.startsWith('--status='))?.slice('--status='.length);
  const unknown = flags.filter(
    (f) => !allowed.includes(f) && !(kind === 'ticket-reply' && f.startsWith('--status=')),
  );
  if (unknown.length) throw new SeedError(`unknown option(s): ${unknown.join(' ')}`);
  if (nodeEnv === 'production' && !flags.includes('--allow-production')) {
    throw new SeedError('refusing to run with NODE_ENV=production without --allow-production.');
  }
  const write = flags.includes('--yes');
  const usage = () => new SeedError(USAGE[kind]);

  switch (kind) {
    case 'approve-change':
    case 'approve-document':
      if (args.length !== 1 || !UUID.test(args[0]!)) throw usage();
      return { command: { kind, id: args[0]! }, write };
    case 'ticket-reply': {
      const [id, message] = args;
      if (args.length !== 2 || !TICKET_ID_PATTERN.test(id!) || !message?.trim()) throw usage();
      if (message.trim().length > 2000)
        throw new SeedError('the message is longer than 2000 characters.');
      if (status && !(SUPPORT_STATUSES as readonly string[]).includes(status)) throw usage();
      return {
        command: {
          kind,
          id: id!,
          message: message.trim(),
          status: status as SupportStatus | undefined,
        },
        write,
      };
    }
    case 'record-payment': {
      const [reference, amount, currency, providerRef] = args;
      if (args.length !== 4 || !/^MG\d{4,}$/.test(reference!)) throw usage();
      if (!(CURRENCY_CODES as readonly string[]).includes(currency!)) throw usage();
      const amountMinor = parseMoneyInput(amount, currency as CurrencyCode);
      if (amountMinor === null) throw new SeedError('the amount is not a positive number.');
      if (!/^[\w./-]{1,100}$/.test(providerRef!)) throw usage();
      return {
        command: {
          kind,
          reference: reference!,
          amountMinor,
          currency: currency as CurrencyCode,
          providerRef: providerRef!,
        },
        write,
      };
    }
  }
}

/** Runs the command (or describes it in a dry run). Returns the lines to print. */
export async function runCli({ command, write }: CliInput, projectRef: string): Promise<string[]> {
  const lines = [`project: ${projectRef}`];
  const describe =
    command.kind === 'record-payment'
      ? `record a manual payment of ${command.amountMinor} minor ${command.currency} on ${command.reference}`
      : command.kind === 'ticket-reply'
        ? `reply to ${command.id}${command.status ? ` and set it ${command.status}` : ''}`
        : `${command.kind} ${command.id}`;
  if (!write) return [...lines, `dry run: would ${describe}. Add --yes to do it.`];
  try {
    switch (command.kind) {
      case 'approve-change': {
        const { error } = await db.rpc('approve_service_change', { p_change: command.id });
        if (error) throw mapRpcError(error);
        break;
      }
      case 'approve-document': {
        const { error } = await db.rpc('approve_company_document', { p_document: command.id });
        if (error) throw mapRpcError(error);
        break;
      }
      case 'ticket-reply':
        await supportReply(command.id, command.message, command.status);
        break;
      case 'record-payment':
        await recordManualPayment({
          orderReference: command.reference,
          amountMinor: command.amountMinor,
          currency: command.currency,
          reference: command.providerRef,
        });
        break;
    }
  } catch (error) {
    throw new SeedError(`failed: ${(error as Error).message}`);
  }
  return [...lines, `done: ${describe}.`];
}
