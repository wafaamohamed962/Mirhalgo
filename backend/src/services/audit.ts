import { db } from '../lib/supabase.js';

/*
 * MW_006 §14: an audit entry for every settings, team, document, privacy and billing change:
 * who, what, before → after, when, IP. Never secrets (no passwords, tokens or codes).
 * Writing the entry never fails the user's action (logged instead).
 */

export type AuditEntry = {
  companyId: string | null;
  actorId: string | null;
  action: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string;
};

export async function audit(entry: AuditEntry): Promise<void> {
  const { error } = await db.from('audit_log').insert({
    company_id: entry.companyId,
    actor_id: entry.actorId,
    action: entry.action,
    entity_id: entry.entityId ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ip: entry.ip ?? null,
  });
  if (error) console.error(`audit: could not write ${entry.action}: ${error.message}`);
}
