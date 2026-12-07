import { db, createSignInClient } from '../lib/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';

/*
 * MW_006: actions that need the current password (ownership transfer, login email / phone /
 * password change, deactivation). Supabase checks the password; the session that check
 * creates is removed at once, so it never shows up in "Active sessions".
 */

/** The `session_id` claim of a Supabase access token (already verified by auth.getUser). */
export function sessionIdOf(accessToken: string | undefined): string | null {
  const payload = accessToken?.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      session_id?: unknown;
    };
    return typeof claims.session_id === 'string' ? claims.session_id : null;
  } catch {
    return null;
  }
}

/** Throws INVALID_CREDENTIALS when the password is wrong (same message as login). */
export async function assertPassword(userId: string, email: string, password: string) {
  const { data, error } = await createSignInClient().auth.signInWithPassword({ email, password });
  if (error || !data.session || data.user.id !== userId) {
    throw new HttpError(400, 'INVALID_CREDENTIALS', 'Invalid email/phone or password');
  }
  const sessionId = sessionIdOf(data.session.access_token);
  if (sessionId) await db.rpc('revoke_session', { p_user: userId, p_session: sessionId });
}
