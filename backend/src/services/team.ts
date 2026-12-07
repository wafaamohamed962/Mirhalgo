import { createHash, randomBytes } from 'node:crypto';
import {
  INVITATION_TOKEN_PATTERN,
  TEAM_RULES,
  type AcceptInvitationInput,
  type CompanyInvitation,
  type CompanyMember,
  type InvitationPreview,
  type InviteMemberInput,
  type TeamOverview,
  type TransferOwnershipInput,
  type UpdateMemberInput,
  type UserRole,
} from '@mirhalgo/shared';
import { config } from '../config.js';
import { logEvent } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { CompanyActor } from '../middleware/requireMember.js';
import type { CompanyInvitationRow, CompanyMemberRow } from '../types/database.js';
import { audit } from './audit.js';
import { assertPassword } from './credentials.js';
import { mail } from './mail/index.js';
import { notFound, rowsOf, rpc } from './marketplace.js';
import {
  UNIQUE_VIOLATION,
  findProfileByEmail,
  findProfileByPhone,
  revokeSessions,
} from './users.js';

/*
 * MW_006 §3: team members, invitations and ownership. Owner only (route permission `team`).
 * Invitation links carry a random single-use token; only its SHA-256 hash is stored, it
 * expires after 7 days, and an email that already has any account cannot be invited.
 */

const DAY = 86_400_000;
const conflict = (
  code: 'EMAIL_ALREADY_REGISTERED' | 'INVITATION_PENDING' | 'MEMBER_LIMIT_REACHED',
) => new HttpError(409, code, code);
const invalidInvitation = () => new HttpError(410, 'INVITATION_INVALID', 'INVITATION_INVALID');

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url'); // 43 characters

// ── read ────────────────────────────────────────────────────────────────────────────────

async function membersOf(companyId: string): Promise<CompanyMember[]> {
  const rows = (await rowsOf(
    db.from('company_members').select('*').eq('company_id', companyId).order('joined_at'),
  )) as CompanyMemberRow[];
  const ids = rows.map((r) => r.user_id);
  const [profiles, logins] = await Promise.all([
    ids.length
      ? rowsOf(db.from('profiles').select('id, first_name, last_name, email, phone').in('id', ids))
      : Promise.resolve([]),
    ids.length
      ? rowsOf(
          db
            .from('login_history')
            .select('user_id, created_at')
            .in('user_id', ids)
            .eq('success', true)
            .order('created_at', { ascending: false })
            .limit(500),
        )
      : Promise.resolve([]),
  ]);
  const invitedBy = new Map(
    profiles.map((p) => [p.id, `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim()]),
  );
  return rows.map((row) => {
    const p = profiles.find((x) => x.id === row.user_id);
    return {
      id: row.user_id,
      firstName: p?.first_name ?? '',
      lastName: p?.last_name ?? '',
      email: p?.email ?? '',
      phone: p?.phone ?? '',
      role: row.role,
      status: row.status,
      joinedAt: row.joined_at,
      invitedBy: row.invited_by ? (invitedBy.get(row.invited_by) ?? null) : null,
      lastLoginAt: logins.find((l) => l.user_id === row.user_id)?.created_at ?? null,
    };
  });
}

const toInvitation = (
  row: CompanyInvitationRow,
  names: Map<string, string>,
): CompanyInvitation => ({
  id: row.id,
  email: row.email,
  firstName: row.first_name,
  lastName: row.last_name,
  role: row.role as CompanyInvitation['role'],
  status:
    row.status === 'pending' && Date.parse(row.expires_at) < Date.now() ? 'expired' : row.status,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  invitedBy: row.invited_by ? (names.get(row.invited_by) ?? '') : '',
});

/** GET /api/company/team */
export async function getTeam(actor: CompanyActor): Promise<TeamOverview> {
  const [members, invitations, company] = await Promise.all([
    membersOf(actor.companyId),
    rowsOf(
      db
        .from('company_invitations')
        .select('*')
        .eq('company_id', actor.companyId)
        .eq('status', 'pending')
        .order('created_at', { ascending: false }),
    ) as Promise<CompanyInvitationRow[]>,
    db.from('companies').select('max_members').eq('id', actor.companyId).single(),
  ]);
  if (company.error) throw company.error;
  const names = new Map(members.map((m) => [m.id, `${m.firstName} ${m.lastName}`.trim()]));
  return {
    members,
    invitations: invitations.map((row) => toInvitation(row, names)),
    maxMembers: company.data.max_members ?? TEAM_RULES.maxMembers,
  };
}

// ── invitations ─────────────────────────────────────────────────────────────────────────

async function companyName(companyId: string) {
  const { data, error } = await db
    .from('companies')
    .select('legal_name, display_name')
    .eq('id', companyId)
    .single();
  if (error) throw error;
  return data.display_name ?? data.legal_name;
}

async function sendInvitation(row: CompanyInvitationRow, token: string) {
  await mail.invitation(row.email, {
    firstName: row.first_name,
    companyName: await companyName(row.company_id),
    role: row.role as 'manager' | 'agent',
    link: `${config.APP_URL}/invitation/${token}`,
    days: TEAM_RULES.invitationDays,
  });
}

/** POST /api/company/team/invitations */
export async function inviteMember(actor: CompanyActor, input: InviteMemberInput, ip?: string) {
  if (await findProfileByEmail(input.email)) throw conflict('EMAIL_ALREADY_REGISTERED');
  const [team, pending] = await Promise.all([
    getTeam(actor),
    db
      .from('company_invitations')
      .select('id', { count: 'exact', head: true })
      .eq('email', input.email)
      .eq('status', 'pending'),
  ]);
  if (pending.error) throw pending.error;
  if ((pending.count ?? 0) > 0) throw conflict('INVITATION_PENDING');
  if (team.members.length + team.invitations.length >= team.maxMembers) {
    throw conflict('MEMBER_LIMIT_REACHED');
  }

  const token = newToken();
  const { data, error } = await db
    .from('company_invitations')
    .insert({
      company_id: actor.companyId,
      email: input.email,
      first_name: input.firstName,
      last_name: input.lastName,
      role: input.role,
      token_hash: hashToken(token),
      invited_by: actor.memberId,
      expires_at: new Date(Date.now() + TEAM_RULES.invitationDays * DAY).toISOString(),
    })
    .select('*')
    .single();
  if (error?.code === UNIQUE_VIOLATION) throw conflict('INVITATION_PENDING');
  if (error || !data) throw error ?? new Error('invitation insert failed');
  try {
    await sendInvitation(data as CompanyInvitationRow, token);
  } catch (cause) {
    await db.from('company_invitations').delete().eq('id', data.id);
    throw cause;
  }
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'team.invite',
    entityId: data.id,
    after: { email: input.email, role: input.role },
    ip,
  });
  return getTeam(actor);
}

async function pendingInvitation(actor: CompanyActor, id: string) {
  const { data, error } = await db
    .from('company_invitations')
    .select('*')
    .eq('id', id)
    .eq('company_id', actor.companyId)
    .eq('status', 'pending')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  return data as CompanyInvitationRow;
}

/** POST /api/company/team/invitations/:id/resend: a new token; the old link stops working. */
export async function resendInvitation(actor: CompanyActor, id: string, ip?: string) {
  const row = await pendingInvitation(actor, id);
  const token = newToken();
  const { data, error } = await db
    .from('company_invitations')
    .update({
      token_hash: hashToken(token),
      expires_at: new Date(Date.now() + TEAM_RULES.invitationDays * DAY).toISOString(),
      sent_count: Math.min(row.sent_count + 1, 20),
    })
    .eq('id', id)
    .select('*')
    .single();
  if (error || !data) throw error ?? notFound();
  await sendInvitation(data as CompanyInvitationRow, token);
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'team.invite_resend',
    entityId: id,
    ip,
  });
  return getTeam(actor);
}

/** DELETE /api/company/team/invitations/:id */
export async function revokeInvitation(actor: CompanyActor, id: string, ip?: string) {
  await pendingInvitation(actor, id);
  const { error } = await db
    .from('company_invitations')
    .update({ status: 'revoked', revoked_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'team.invite_revoke',
    entityId: id,
    ip,
  });
  return getTeam(actor);
}

// ── members ─────────────────────────────────────────────────────────────────────────────

async function otherMember(actor: CompanyActor, memberId: string): Promise<CompanyMemberRow> {
  if (memberId === actor.memberId) throw new HttpError(403, 'FORBIDDEN', 'Not allowed');
  const { data, error } = await db
    .from('company_members')
    .select('*')
    .eq('user_id', memberId)
    .eq('company_id', actor.companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  if (data.role === 'owner') throw new HttpError(409, 'OWNER_REQUIRED', 'OWNER_REQUIRED');
  return data as CompanyMemberRow;
}

/** PATCH /api/company/team/:memberId: role and / or status. Deactivating signs them out. */
export async function updateMember(
  actor: CompanyActor,
  memberId: string,
  input: UpdateMemberInput,
  ip?: string,
) {
  const before = await otherMember(actor, memberId);
  if (input.role && input.role !== before.role) {
    const { error } = await db
      .from('company_members')
      .update({ role: input.role })
      .eq('user_id', memberId);
    if (error) throw error;
  }
  if (input.status && input.status !== before.status) {
    await rpc('set_member_status', {
      p_company: actor.companyId,
      p_actor: actor.memberId,
      p_member: memberId,
      p_status: input.status,
    });
    if (input.status === 'deactivated') await revokeSessions(memberId);
  }
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'team.member_update',
    entityId: memberId,
    before: { role: before.role, status: before.status },
    after: input,
    ip,
  });
  return getTeam(actor);
}

/**
 * DELETE /api/company/team/:memberId: the member leaves the company and is signed out. Their
 * account is deleted (their past offers keep a blank "by"); the founder account, whose id is
 * the company id, is blocked instead (deleting it would delete the company).
 */
export async function removeMember(actor: CompanyActor, memberId: string, ip?: string) {
  const before = await otherMember(actor, memberId);
  const { error } = await db.from('company_members').delete().eq('user_id', memberId);
  if (error) throw error;
  await revokeSessions(memberId);
  if (memberId === actor.companyId) {
    await db.auth.admin.updateUserById(memberId, { ban_duration: '876000h' });
  } else {
    await db.auth.admin.deleteUser(memberId);
  }
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'team.member_remove',
    entityId: memberId,
    before: { role: before.role, status: before.status },
    ip,
  });
  return getTeam(actor);
}

/** POST /api/company/team/transfer-ownership: to an active Manager, with the password. */
export async function transferOwnership(
  actor: CompanyActor,
  { memberId, password }: TransferOwnershipInput,
  ip?: string,
) {
  await assertPassword(actor.memberId, actor.email, password);
  await rpc('transfer_ownership', {
    p_company: actor.companyId,
    p_from: actor.memberId,
    p_to: memberId,
  });
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'team.transfer_ownership',
    entityId: memberId,
    ip,
  });
  return { ok: true };
}

// ── public: the invitee (spec §3.2) ────────────────────────────────────────────────────

async function invitationByToken(token: string): Promise<CompanyInvitationRow> {
  if (!INVITATION_TOKEN_PATTERN.test(token)) throw invalidInvitation();
  const { data, error } = await db
    .from('company_invitations')
    .select('*')
    .eq('token_hash', hashToken(token))
    .maybeSingle();
  if (error) throw error;
  if (!data || data.status !== 'pending' || Date.parse(data.expires_at) < Date.now()) {
    throw invalidInvitation();
  }
  return data as CompanyInvitationRow;
}

/** GET /api/invitations/:token */
export async function previewInvitation(token: string): Promise<InvitationPreview> {
  const row = await invitationByToken(token);
  return {
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    role: row.role as InvitationPreview['role'],
    companyName: await companyName(row.company_id),
    expiresAt: row.expires_at,
  };
}

/**
 * POST /api/invitations/:token/accept: creates the account (role company, email verified by
 * the link), joins it to the company once, then the client logs in from /login.
 */
export async function acceptInvitation(token: string, input: AcceptInvitationInput, ip?: string) {
  const row = await invitationByToken(token);
  if (await findProfileByEmail(row.email)) throw conflict('EMAIL_ALREADY_REGISTERED');
  if (await findProfileByPhone(input.phone)) {
    throw new HttpError(409, 'PHONE_ALREADY_REGISTERED', 'PHONE_ALREADY_REGISTERED');
  }
  const created = await db.auth.admin.createUser({
    email: row.email,
    password: input.password,
    email_confirm: true,
    app_metadata: { role: 'company' satisfies UserRole },
  });
  if (created.error) throw created.error;
  const userId = created.data.user.id;
  try {
    const { error } = await db.from('profiles').insert({
      id: userId,
      email: row.email,
      role: 'company',
      first_name: row.first_name,
      last_name: row.last_name,
      gender: input.gender,
      phone: input.phone,
      email_verified_at: new Date().toISOString(),
    });
    if (error?.code === UNIQUE_VIOLATION) {
      throw new HttpError(409, 'PHONE_ALREADY_REGISTERED', 'PHONE_ALREADY_REGISTERED');
    }
    if (error) throw error;
    await rpc('accept_invitation', { p_token_hash: hashToken(token), p_user: userId });
  } catch (cause) {
    await db.auth.admin.deleteUser(userId); // best effort rollback (the profile cascades)
    throw cause;
  }
  logEvent('member_joined', ip, { userId });
  await audit({
    companyId: row.company_id,
    actorId: userId,
    action: 'team.invite_accept',
    entityId: row.id,
    ip,
  });
  return { email: row.email };
}
