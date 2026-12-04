import {
  SUPPORT_RULES,
  TICKET_ID_PATTERN,
  type SupportMessage,
  type SupportStatus,
  type SupportTicket,
  type SupportTicketInput,
  type SupportTicketSummary,
} from '@mirhalgo/shared';
import { logEvent } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import type { CompanyActor } from '../middleware/requireMember.js';
import type { SupportMessageRow, SupportTicketRow } from '../types/database.js';
import type { IncomingFile } from './companyFiles.js';
import { mail } from './mail/index.js';
import { memberNames, notFound, rowsOf, rpc } from './marketplace.js';
import { removePortalFile, signedUrl, storePortalFile } from './portalFiles.js';

/*
 * MW_006 §10: company support tickets. Each new ticket and company message is emailed to the
 * support inbox (a failed email is logged, never fails the ticket); the team answers with the
 * protected `ticket-reply` CLI script until the admin panel exists.
 */

async function ownTicket(actor: CompanyActor, id: string): Promise<SupportTicketRow> {
  if (!TICKET_ID_PATTERN.test(id)) throw notFound();
  const { data, error } = await db
    .from('support_tickets')
    .select('*')
    .eq('id', id)
    .eq('company_id', actor.companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  return data as SupportTicketRow;
}

async function references(rows: SupportTicketRow[]) {
  const ids = rows.flatMap((r) => (r.order_id ? [r.order_id] : []));
  if (!ids.length) return new Map<string, string>();
  const orders = await rowsOf(db.from('orders').select('id, reference').in('id', ids));
  return new Map(orders.map((o) => [o.id, o.reference]));
}

async function summaries(rows: SupportTicketRow[]): Promise<SupportTicketSummary[]> {
  const ids = rows.map((r) => r.id);
  const [refs, replies] = await Promise.all([
    references(rows),
    ids.length
      ? rowsOf(
          db
            .from('support_messages')
            .select('ticket_id, created_at')
            .in('ticket_id', ids)
            .eq('author_type', 'support'),
        )
      : Promise.resolve([]),
  ]);
  return rows.map((row) => ({
    id: row.id,
    subject: row.subject,
    category: row.category,
    status: row.status,
    orderReference: row.order_id ? (refs.get(row.order_id) ?? null) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    hasNewReply: replies.some((m) => m.ticket_id === row.id && m.created_at > row.company_seen_at),
  }));
}

/** GET /api/company/support/tickets */
export async function listTickets(actor: CompanyActor): Promise<SupportTicketSummary[]> {
  const rows = (await rowsOf(
    db
      .from('support_tickets')
      .select('*')
      .eq('company_id', actor.companyId)
      .order('updated_at', { ascending: false })
      .limit(200),
  )) as SupportTicketRow[];
  return summaries(rows);
}

/** GET /api/company/support/tickets/:id: opening it clears the "new reply" badge. */
export async function getTicket(actor: CompanyActor, id: string): Promise<SupportTicket> {
  const row = await ownTicket(actor, id);
  const messages = (await rowsOf(
    db.from('support_messages').select('*').eq('ticket_id', id).order('id'),
  )) as SupportMessageRow[];
  const [summary] = await summaries([row]);
  await db
    .from('support_tickets')
    .update({ company_seen_at: new Date().toISOString() })
    .eq('id', id);
  const names = await memberNames(messages.map((m) => m.author_id));
  return {
    ...summary!,
    messages: messages.map((m): SupportMessage => ({
      id: String(m.id),
      from: m.author_type,
      author: m.author_type === 'company' && m.author_id ? (names.get(m.author_id) ?? null) : null,
      body: m.body,
      at: m.created_at,
      attachment: m.file_name ? { id: String(m.id), name: m.file_name } : null,
    })),
  };
}

async function companyName(companyId: string) {
  const { data } = await db
    .from('companies')
    .select('legal_name')
    .eq('id', companyId)
    .maybeSingle();
  return data?.legal_name ?? companyId;
}

/** Best effort: the ticket is saved even when the email fails (logged). */
async function emailSupport(
  actor: CompanyActor,
  ticket: { id: string; category: string; subject: string; orderReference: string | null },
  message: string,
  isReply: boolean,
) {
  try {
    await mail.supportTicket({
      ticketId: ticket.id,
      companyName: await companyName(actor.companyId),
      memberEmail: actor.email,
      category: ticket.category,
      subject: ticket.subject,
      orderReference: ticket.orderReference,
      message,
      isReply,
    });
  } catch (error) {
    logEvent('support_email_failed', undefined, {
      reference: ticket.id,
      reason: (error as Error).message,
    });
  }
}

/** POST /api/company/support/tickets (10 / day / company). */
export async function createTicket(
  actor: CompanyActor,
  input: SupportTicketInput & { subject: string; message: string },
  file?: IncomingFile,
): Promise<SupportTicket> {
  const stored = file
    ? await storePortalFile(actor.companyId, 'support', file, SUPPORT_RULES.attachmentMaxBytes)
    : null;
  let id: string;
  try {
    id = await rpc('create_support_ticket', {
      p_company: actor.companyId,
      p_member: actor.memberId,
      p_category: input.category,
      p_subject: input.subject,
      p_order: input.orderReference ?? null,
      p_body: input.message,
      p_file: stored,
    });
  } catch (error) {
    await removePortalFile(stored?.path);
    throw error;
  }
  const ticket = await getTicket(actor, id);
  await emailSupport(actor, ticket, input.message, false);
  return ticket;
}

/** POST /api/company/support/tickets/:id/messages: a resolved ticket opens again. */
export async function addTicketMessage(
  actor: CompanyActor,
  id: string,
  message: string,
  file?: IncomingFile,
): Promise<SupportTicket> {
  await ownTicket(actor, id);
  const stored = file
    ? await storePortalFile(actor.companyId, 'support', file, SUPPORT_RULES.attachmentMaxBytes)
    : null;
  try {
    await rpc('add_support_message', {
      p_ticket: id,
      p_author_type: 'company',
      p_author: actor.memberId,
      p_body: message,
      p_file: stored,
    });
  } catch (error) {
    await removePortalFile(stored?.path);
    throw error;
  }
  const ticket = await getTicket(actor, id);
  await emailSupport(actor, ticket, message, true);
  return ticket;
}

/** GET /api/company/support/tickets/:id/files/:messageId */
export async function ticketFileUrl(actor: CompanyActor, id: string, messageId: string) {
  await ownTicket(actor, id);
  if (!/^\d{1,18}$/.test(messageId)) throw notFound();
  const { data, error } = await db
    .from('support_messages')
    .select('file_path, file_name')
    .eq('id', Number(messageId))
    .eq('ticket_id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data?.file_path || !data.file_name) throw notFound();
  return signedUrl(data.file_path, data.file_name);
}

/** The `ticket-reply` CLI: a support answer (and optionally a status). */
export async function supportReply(id: string, message: string, status?: SupportStatus) {
  if (!TICKET_ID_PATTERN.test(id)) throw notFound();
  await rpc('add_support_message', {
    p_ticket: id,
    p_author_type: 'support',
    p_author: null,
    p_body: message,
    p_file: null,
    p_status: status ?? null,
  });
}
