import { createHash } from 'node:crypto';
import {
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MINUTES,
  type AccountNameInput,
  type AccountSettings,
  type ChangePasswordInput,
  type EmailChangeInput,
  type LoginRecord,
  type PhoneChangeInput,
  type SessionInfo,
} from '@mirhalgo/shared';
import { logEvent } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { AuthUser } from '../middleware/requireAuth.js';
import type { EmailChangeRequestRow } from '../types/database.js';
import { audit } from './audit.js';
import { assertPassword, sessionIdOf } from './credentials.js';
import { assertMailConfigured, mail } from './mail/index.js';
import { notFound, rowsOf } from './marketplace.js';
import { notifyUser } from './notifications.js';
import { generateOtpCode, hashOtp, otpHashesMatch } from './otp.js';
import { UNIQUE_VIOLATION, findProfileByEmail, findProfileByPhone, setPassword } from './users.js';

/*
 * MW_006 §8.4: the logged-in member's own account. Every sensitive change needs the current
 * password; the login email changes only with a code sent to the NEW address, and the old
 * address gets a security alert; a new password signs out every other session.
 */

type Ctx = { ip?: string; companyId?: string | null };

// ── user agent → device / browser (display only) ───────────────────────────────────────

export function describeUserAgent(ua: string | null | undefined): {
  device: string;
  browser: string;
} {
  const text = ua ?? '';
  const browser = /Edg\//.test(text)
    ? 'Edge'
    : /OPR\//.test(text)
      ? 'Opera'
      : /Chrome\//.test(text)
        ? 'Chrome'
        : /Firefox\//.test(text)
          ? 'Firefox'
          : /Safari\//.test(text)
            ? 'Safari'
            : 'Other';
  const device = /iPhone|iPad/.test(text)
    ? 'iOS'
    : /Android/.test(text)
      ? 'Android'
      : /Windows/.test(text)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(text)
          ? 'macOS'
          : /Linux/.test(text)
            ? 'Linux'
            : 'Other';
  return { device, browser };
}

const deviceKey = (ua: string | null | undefined) =>
  createHash('sha256')
    .update(describeUserAgent(ua).device + '|' + describeUserAgent(ua).browser)
    .digest('hex');

// ── login history + "new device" alert ─────────────────────────────────────────────────

/** Called by POST /auth/login. Never fails the login (logged instead). */
export async function recordLogin(
  userId: string,
  success: boolean,
  { ip, userAgent }: { ip?: string; userAgent?: string },
) {
  try {
    const key = deviceKey(userAgent);
    let known = true;
    if (success) {
      const { data } = await db
        .from('login_history')
        .select('device_key')
        .eq('user_id', userId)
        .eq('success', true)
        .limit(200);
      known = !data?.length || data.some((row) => row.device_key === key);
    }
    await db.from('login_history').insert({
      user_id: userId,
      success,
      ip: ip ?? null,
      user_agent: userAgent?.slice(0, 400) ?? null,
      device_key: key,
    });
    if (success && !known) {
      const { device, browser } = describeUserAgent(userAgent);
      await notifyUser(userId, 'new_login', { device: `${browser} · ${device}` });
    }
  } catch (error) {
    console.error(`login history: ${(error as Error).message}`);
  }
}

// ── account ─────────────────────────────────────────────────────────────────────────────

async function pendingEmailChange(userId: string): Promise<EmailChangeRequestRow | null> {
  const { data, error } = await db
    .from('email_change_requests')
    .select('*')
    .eq('user_id', userId)
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as EmailChangeRequestRow | null;
}

/** GET /api/company/account */
export async function getAccountSettings(user: AuthUser): Promise<AccountSettings> {
  const [{ data, error }, pending] = await Promise.all([
    db.from('profiles').select('first_name, last_name, email, phone').eq('id', user.id).single(),
    pendingEmailChange(user.id),
  ]);
  if (error || !data) throw error ?? notFound();
  return {
    firstName: data.first_name ?? '',
    lastName: data.last_name ?? '',
    email: data.email,
    phone: data.phone,
    pendingEmail: pending?.new_email ?? null,
  };
}

/** PATCH /api/company/account: the member's name. */
export async function updateAccountName(user: AuthUser, input: AccountNameInput, ctx: Ctx) {
  const { error } = await db
    .from('profiles')
    .update({ first_name: input.firstName, last_name: input.lastName })
    .eq('id', user.id);
  if (error) throw error;
  await audit({
    companyId: ctx.companyId ?? null,
    actorId: user.id,
    action: 'account.name',
    after: input,
    ip: ctx.ip,
  });
  return getAccountSettings(user);
}

/** PATCH /api/company/account/phone: current password; the phone stays unique. */
export async function changePhone(user: AuthUser, input: PhoneChangeInput, ctx: Ctx) {
  await assertPassword(user.id, user.email, input.currentPassword);
  const owner = await findProfileByPhone(input.phone);
  if (owner && owner.id !== user.id) {
    throw new HttpError(409, 'PHONE_ALREADY_REGISTERED', 'PHONE_ALREADY_REGISTERED');
  }
  const { error } = await db.from('profiles').update({ phone: input.phone }).eq('id', user.id);
  if (error?.code === UNIQUE_VIOLATION) {
    throw new HttpError(409, 'PHONE_ALREADY_REGISTERED', 'PHONE_ALREADY_REGISTERED');
  }
  if (error) throw error;
  await audit({
    companyId: ctx.companyId ?? null,
    actorId: user.id,
    action: 'account.phone',
    ip: ctx.ip,
  });
  return getAccountSettings(user);
}

/** POST /api/company/account/email-change: a code to the NEW address (3 / hour). */
export async function startEmailChange(user: AuthUser, input: EmailChangeInput, ctx: Ctx) {
  assertMailConfigured();
  await assertPassword(user.id, user.email, input.currentPassword);
  if (input.email === user.email) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid input');
  if (await findProfileByEmail(input.email)) {
    throw new HttpError(409, 'EMAIL_ALREADY_REGISTERED', 'EMAIL_ALREADY_REGISTERED');
  }
  const now = new Date().toISOString();
  await db
    .from('email_change_requests')
    .update({ used_at: now })
    .eq('user_id', user.id)
    .is('used_at', null);
  const code = generateOtpCode();
  const { error } = await db.from('email_change_requests').insert({
    user_id: user.id,
    new_email: input.email,
    code_hash: hashOtp(code),
    expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString(),
  });
  if (error) throw error;
  await mail.emailChangeCode(input.email, code);
  logEvent('email_change_requested', ctx.ip, { userId: user.id });
  return getAccountSettings(user);
}

/** POST /api/company/account/email-change/verify: 5 attempts per code, then it is void. */
export async function verifyEmailChange(user: AuthUser, code: string, ctx: Ctx) {
  const request = await pendingEmailChange(user.id);
  if (!request) throw new HttpError(400, 'OTP_EXPIRED', 'Code expired');
  if (request.attempts >= OTP_MAX_ATTEMPTS) {
    throw new HttpError(400, 'OTP_TOO_MANY_ATTEMPTS', 'Too many attempts');
  }
  if (!otpHashesMatch(request.code_hash, hashOtp(code))) {
    await db
      .from('email_change_requests')
      .update({ attempts: request.attempts + 1 })
      .eq('id', request.id);
    logEvent('otp_verify_failed', ctx.ip, { userId: user.id, reason: 'email_change' });
    throw new HttpError(400, 'OTP_INVALID', 'Invalid code');
  }
  const oldEmail = user.email;
  const updated = await db.auth.admin.updateUserById(user.id, {
    email: request.new_email,
    email_confirm: true,
  });
  if (updated.error) throw updated.error;
  const { error } = await db
    .from('profiles')
    .update({ email: request.new_email })
    .eq('id', user.id);
  if (error) throw error;
  await db
    .from('email_change_requests')
    .update({ used_at: new Date().toISOString() })
    .eq('id', request.id);
  // security alert: in-app + the new address (notify_user) and the OLD address (outbox)
  await notifyUser(user.id, 'email_changed');
  await db.from('email_outbox').insert({
    to_email: oldEmail,
    template: 'notification',
    data: { type: 'email_changed', data: {} },
  });
  await audit({
    companyId: ctx.companyId ?? null,
    actorId: user.id,
    action: 'account.email',
    before: { email: oldEmail },
    after: { email: request.new_email },
    ip: ctx.ip,
  });
  logEvent('email_changed', ctx.ip, { userId: user.id });
  return getAccountSettings({ ...user, email: request.new_email });
}

/** POST /api/company/account/password: every OTHER session is signed out. */
export async function changePassword(
  user: AuthUser,
  accessToken: string | undefined,
  input: ChangePasswordInput,
  ctx: Ctx,
) {
  await assertPassword(user.id, user.email, input.currentPassword);
  await setPassword(user.id, input.password);
  const { error } = await db.rpc('revoke_other_sessions', {
    p_user: user.id,
    p_keep: sessionIdOf(accessToken),
  });
  if (error) throw error;
  await notifyUser(user.id, 'password_changed');
  await audit({
    companyId: ctx.companyId ?? null,
    actorId: user.id,
    action: 'account.password',
    ip: ctx.ip,
  });
  logEvent('password_changed', ctx.ip, { userId: user.id });
  return { ok: true };
}

// ── sessions + login history ───────────────────────────────────────────────────────────

/** GET /api/company/account/sessions */
export async function listSessions(
  user: AuthUser,
  accessToken: string | undefined,
): Promise<SessionInfo[]> {
  const { data, error } = await db.rpc('list_user_sessions', { p_user: user.id });
  if (error) throw error;
  const current = sessionIdOf(accessToken);
  return (data ?? []).map((row) => ({
    id: row.id,
    ...describeUserAgent(row.user_agent),
    ip: row.ip,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
    current: row.id === current,
  }));
}

/** DELETE /api/company/account/sessions/:id */
export async function revokeSession(user: AuthUser, sessionId: string, ctx: Ctx) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw notFound();
  const { data, error } = await db.rpc('revoke_session', { p_user: user.id, p_session: sessionId });
  if (error) throw error;
  if (!data) throw notFound();
  await audit({
    companyId: ctx.companyId ?? null,
    actorId: user.id,
    action: 'account.session_revoke',
    entityId: sessionId,
    ip: ctx.ip,
  });
  return { ok: true };
}

/** DELETE /api/company/account/sessions: "Sign out of all other devices". */
export async function revokeOtherSessions(
  user: AuthUser,
  accessToken: string | undefined,
  ctx: Ctx,
) {
  const { data, error } = await db.rpc('revoke_other_sessions', {
    p_user: user.id,
    p_keep: sessionIdOf(accessToken),
  });
  if (error) throw error;
  await audit({
    companyId: ctx.companyId ?? null,
    actorId: user.id,
    action: 'account.sessions_revoke',
    ip: ctx.ip,
  });
  return { revoked: data ?? 0 };
}

/** GET /api/company/account/logins: the last 20 sign-ins. */
export async function listLogins(user: AuthUser): Promise<LoginRecord[]> {
  const rows = await rowsOf(
    db
      .from('login_history')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(20),
  );
  return rows.map((row) => ({
    id: String(row.id),
    at: row.created_at,
    ip: row.ip,
    ...describeUserAgent(row.user_agent),
    success: row.success,
  }));
}
