import type { Request, RequestHandler } from 'express';
import { can, type MemberRole, type Permission } from '@mirhalgo/shared';
import { db } from '../lib/supabase.js';
import type { MemberContextRow } from '../types/database.js';
import { HttpError } from './errorHandler.js';
import { authUser, requireRole } from './requireAuth.js';

/*
 * MW_006 §3, §14: every company endpoint checks membership + role + company status on the
 * server, on every call (one read: member_context). A deactivated member or company is
 * refused at once, whatever the browser still shows.
 */

/** The calling member and the company they act for. */
export type CompanyActor = {
  companyId: string;
  memberId: string;
  email: string;
  role: MemberRole;
  offerSubmission: MemberContextRow['offer_submission'];
  suspensionReason: MemberContextRow['suspension_reason'];
};

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireCompanyMember; read it with companyActor(req). */
    companyActor?: CompanyActor;
  }
}

const forbidden = () => new HttpError(403, 'FORBIDDEN', 'Not allowed');
const deactivated = () => new HttpError(403, 'ACCOUNT_DEACTIVATED', 'Account deactivated');

export async function loadMemberContext(userId: string): Promise<MemberContextRow | null> {
  const { data, error } = await db.rpc('member_context', { p_user: userId });
  if (error) throw error;
  return (data as MemberContextRow[])[0] ?? null;
}

/** Company role (JWT) + an active membership of an approved, active company. */
export const requireCompanyMember: RequestHandler[] = [
  requireRole('company'),
  (req, _res, next) => {
    const user = authUser(req);
    loadMemberContext(user.id).then((ctx) => {
      if (!ctx) return next(forbidden());
      if (ctx.member_status !== 'active' || ctx.deactivated) return next(deactivated());
      if (ctx.company_status !== 'approved') return next(forbidden());
      req.companyActor = {
        companyId: ctx.company_id,
        memberId: user.id,
        email: user.email,
        role: ctx.role,
        offerSubmission: ctx.offer_submission,
        suspensionReason: ctx.suspension_reason,
      };
      next();
    }, next);
  },
];

/** One row of the permission table (spec §3.1). Hiding a button is never enough. */
export const requirePermission =
  (permission: Permission): RequestHandler =>
  (req, _res, next) =>
    next(can(companyActor(req).role, permission) ? undefined : forbidden());

export function companyActor(req: Request): CompanyActor {
  if (!req.companyActor) throw new Error('companyActor() used without requireCompanyMember');
  return req.companyActor;
}
