import type { ApplicationStatus } from '@mirhalgo/shared';
import { emailSchema } from '@mirhalgo/shared';
import { maskEmail } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import { SeedError } from './demoCompany.js';
import { findProfileByEmail } from './users.js';

/*
 * `approve-company <email>` (MW_005 spec §1 decision 8): there is no admin panel yet, so a
 * company is approved (or its offer submission suspended / allowed again) from this protected
 * CLI, never automatically. Same safety rules as the demo seed: a dry run without --yes,
 * production only with --allow-production, the email is printed masked.
 */

export type ApproveInput = {
  email: string;
  /** approve = move the application to `approved`; suspend / allow = offer submission. */
  action: 'approve' | 'suspend' | 'allow';
  write: boolean;
};

const FLAGS = ['--yes', '--allow-production', '--suspend', '--allow'] as const;

export function parseApproveInput(argv: readonly string[], nodeEnv: string): ApproveInput {
  const flags = argv.filter((arg) => arg.startsWith('--'));
  const args = argv.filter((arg) => !arg.startsWith('--'));
  const unknown = flags.filter((f) => !(FLAGS as readonly string[]).includes(f));
  if (unknown.length) throw new SeedError(`unknown option(s): ${unknown.join(' ')}`);
  if (args.length !== 1)
    throw new SeedError('usage: approve-company <email> [--suspend | --allow] [--yes]');
  const email = emailSchema.safeParse(args[0]);
  if (!email.success) throw new SeedError('the email is not valid.');
  if (flags.includes('--suspend') && flags.includes('--allow')) {
    throw new SeedError('use either --suspend or --allow, not both.');
  }
  if (nodeEnv === 'production' && !flags.includes('--allow-production')) {
    throw new SeedError('refusing to run with NODE_ENV=production without --allow-production.');
  }
  return {
    email: email.data,
    action: flags.includes('--suspend')
      ? 'suspend'
      : flags.includes('--allow')
        ? 'allow'
        : 'approve',
    write: flags.includes('--yes'),
  };
}

/** The allowed path to `approved` from each status (the MW_002 transition rules). */
const TO_APPROVED: Record<ApplicationStatus, ApplicationStatus[] | null> = {
  pending_verification: null, // the email is not verified yet
  pending_review: ['approved'],
  changes_requested: ['pending_review', 'approved'],
  approved: [],
  rejected: null,
};

export async function runApprove(input: ApproveInput, projectRef: string): Promise<string[]> {
  const who = maskEmail(input.email);
  const lines = [`target Supabase project: ${projectRef}`];
  if (!input.write)
    return [...lines, `dry run: would ${input.action} ${who}. Nothing changed; add --yes.`];

  const profile = await findProfileByEmail(input.email);
  if (!profile || profile.role !== 'company')
    throw new SeedError(`${who} is not a company account.`);

  if (input.action !== 'approve') {
    const { error } = await db
      .from('companies')
      .update({ offer_submission: input.action === 'suspend' ? 'suspended' : 'allowed' })
      .eq('id', profile.id);
    if (error) throw error;
    return [
      ...lines,
      `${who}: offer submission ${input.action === 'suspend' ? 'suspended' : 'allowed'}.`,
    ];
  }

  const { data: application, error } = await db
    .from('company_applications')
    .select('id, status')
    .eq('company_id', profile.id)
    .single();
  if (error) throw error;
  const steps = TO_APPROVED[application.status];
  if (!steps) {
    throw new SeedError(`${who} cannot be approved from "${application.status}".`);
  }
  for (const to of steps) {
    const moved = await db.rpc('transition_application_status', {
      p_application_id: application.id,
      p_to: to,
      p_actor_type: 'admin',
      p_note: 'approve-company CLI (MW_005)',
    });
    if (moved.error) throw moved.error;
  }
  return [
    ...lines,
    steps.length ? `${who}: approved (was ${application.status}).` : `${who}: already approved.`,
  ];
}
