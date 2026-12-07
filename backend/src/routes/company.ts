import { Router, type Request } from 'express';
import {
  REPORT_TYPES,
  SETTINGS_LIMITS,
  SHIPMENT_RULES,
  SUPPORT_RULES,
  accountNameSchema,
  billingProfileSchema,
  changePasswordSchema,
  companyContactSettingsSchema,
  companyInquiriesQuerySchema,
  companyOffersQuerySchema,
  companyProfileSchema,
  companyRequestsQuerySchema,
  dashboardQuerySchema,
  deactivateCompanySchema,
  documentUploadSchema,
  emailChangeSchema,
  emailChangeVerifySchema,
  inquiryReplySchema,
  inviteMemberSchema,
  markNotificationsReadSchema,
  notificationListQuerySchema,
  notificationPreferencesSchema,
  offerInputSchema,
  offerPrivacySchema,
  phoneChangeSchema,
  preferencesUpdateSchema,
  reportQuerySchema,
  reviewListQuerySchema,
  reviewReplySchema,
  reviewReportSchema,
  shipmentDocumentSchema,
  shipmentListQuerySchema,
  shipmentUpdateSchema,
  supportMessageSchema,
  supportTicketSchema,
  transferOwnershipSchema,
  updateMemberSchema,
  withdrawOfferSchema,
  type ReportType,
} from '@mirhalgo/shared';
import { respond } from '../middleware/asyncHandler.js';
import { HttpError } from '../middleware/errorHandler.js';
import {
  emailChangeLimit,
  inquiryReplyLimit,
  invitationLimit,
  offerWriteLimit,
  passwordConfirmLimit,
  reportExportLimit,
  shipmentWriteLimit,
  supportMessageLimit,
  ticketCreateLimit,
} from '../middleware/rateLimit.js';
import { authUser } from '../middleware/requireAuth.js';
import {
  companyActor,
  requireCompanyMember,
  requirePermission,
} from '../middleware/requireMember.js';
import { singleFileUpload } from '../middleware/upload.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import * as account from '../services/account.js';
import * as competitors from '../services/competitors.js';
import * as portal from '../services/companyPortal.js';
import * as settings from '../services/companySettings.js';
import * as notifications from '../services/notifications.js';
import { getReport, reportCsv, reportFileName } from '../services/reports.js';
import * as reviews from '../services/reviews.js';
import * as shipments from '../services/shipments.js';
import * as support from '../services/support.js';
import * as team from '../services/team.js';

/**
 * /api/company/* (MW_005 §7.1 + MW_006 §13.1). Every endpoint: an active member of an approved,
 * active company (re-checked on every call), then the role's permission (spec §3.1).
 */
export const companyRouter = Router();
companyRouter.use(requireCompanyMember);

const param = (req: Request, name: string) => String(req.params[name] ?? '');
const query = <T>(req: Request) => req.res!.locals.query as T;
const actor = companyActor;
const ctx = (req: Request) => ({ ip: req.ip, companyId: actor(req).companyId });
const bearer = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '')?.[1];
const work = requirePermission('work');

// ── account + overview ──────────────────────────────────────────────────────────────────

companyRouter.get(
  '/me',
  respond((req) => portal.getAccount(actor(req))),
);

companyRouter.get(
  '/dashboard',
  work,
  validateQuery(dashboardQuerySchema),
  respond((req) => portal.getDashboard(actor(req), query<{ range: 'all' }>(req).range)),
);

// ── requests (spec §2.1) ────────────────────────────────────────────────────────────────

companyRouter.get(
  '/requests',
  work,
  validateQuery(companyRequestsQuerySchema),
  respond((req) => portal.listRequests(actor(req), query(req))),
);
companyRouter.get(
  '/requests/:id',
  work,
  respond((req) => portal.getRequest(actor(req), param(req, 'id'))),
);
companyRouter.post(
  '/requests/:id/hide',
  work,
  respond((req) => portal.setRequestHidden(actor(req), param(req, 'id'), true)),
);
companyRouter.delete(
  '/requests/:id/hide',
  work,
  respond((req) => portal.setRequestHidden(actor(req), param(req, 'id'), false)),
);
companyRouter.post(
  '/requests/:id/offers',
  work,
  offerWriteLimit,
  validateBody(offerInputSchema),
  respond((req) => portal.submitOffer(actor(req), param(req, 'id'), req.body, req.ip), 201),
);

// ── offers (spec §2.3) ──────────────────────────────────────────────────────────────────

companyRouter.get(
  '/offers',
  work,
  validateQuery(companyOffersQuerySchema),
  respond((req) => portal.listOffers(actor(req), query(req))),
);
companyRouter.patch(
  '/offers/:id',
  work,
  offerWriteLimit,
  validateBody(offerInputSchema),
  respond((req) => portal.updateOffer(actor(req), param(req, 'id'), req.body)),
);
companyRouter.post(
  '/offers/:id/withdraw',
  work,
  offerWriteLimit,
  validateBody(withdrawOfferSchema),
  respond((req) => portal.withdrawOffer(actor(req), param(req, 'id'), req.body.reason)),
);
companyRouter.post(
  '/offers/:id/duplicate',
  work,
  respond((req) => portal.duplicateOffer(actor(req), param(req, 'id'))),
);
companyRouter.post(
  '/offers/:id/delivered',
  work,
  respond((req) => portal.markDelivered(actor(req), param(req, 'id'), req.ip)),
);

// ── shipments (spec §4) ─────────────────────────────────────────────────────────────────

companyRouter.get(
  '/shipments',
  work,
  validateQuery(shipmentListQuerySchema),
  respond((req) => shipments.listShipments(actor(req), query(req))),
);
companyRouter.get(
  '/shipments/:id',
  work,
  respond((req) => shipments.getShipment(actor(req), param(req, 'id'))),
);
companyRouter.post(
  '/shipments/:id/updates',
  work,
  shipmentWriteLimit,
  singleFileUpload(SHIPMENT_RULES.updateFileMaxBytes),
  validateBody(shipmentUpdateSchema),
  respond(
    (req) => shipments.addShipmentUpdate(actor(req), param(req, 'id'), req.body, req.file),
    201,
  ),
);
companyRouter.post(
  '/shipments/:id/documents',
  work,
  shipmentWriteLimit,
  singleFileUpload(SHIPMENT_RULES.documentMaxBytes),
  validateBody(shipmentDocumentSchema),
  respond(
    (req) => shipments.addShipmentDocument(actor(req), param(req, 'id'), req.body, req.file),
    201,
  ),
);
companyRouter.get(
  '/shipments/:id/files/:fileId',
  work,
  respond((req) =>
    shipments.companyShipmentFileUrl(actor(req), param(req, 'id'), param(req, 'fileId')),
  ),
);

// ── competitors (spec §5: Owner + Manager) ──────────────────────────────────────────────

const competitorsOnly = requirePermission('competitors');
companyRouter.get(
  '/competitors',
  competitorsOnly,
  respond((req) => competitors.listCompetitors(actor(req))),
);
companyRouter.get(
  '/competitors/:orderId',
  competitorsOnly,
  respond((req) => competitors.getComparison(actor(req), param(req, 'orderId'))),
);

// ── inquiries (spec §2.4) ───────────────────────────────────────────────────────────────

companyRouter.get(
  '/inquiries',
  work,
  validateQuery(companyInquiriesQuerySchema),
  respond((req) => portal.listInquiries(actor(req), query(req))),
);
companyRouter.post(
  '/inquiries/:id/reply',
  work,
  inquiryReplyLimit,
  singleFileUpload(5 * 1024 * 1024, 2),
  validateBody(inquiryReplySchema),
  respond((req) => portal.replyInquiry(actor(req), param(req, 'id'), req.body.reply, req.file)),
);
companyRouter.get(
  '/inquiries/:id/file',
  work,
  respond((req) => portal.inquiryFileUrl(actor(req), param(req, 'id'))),
);

// ── reviews (spec §6.2) ─────────────────────────────────────────────────────────────────

const replyReviews = requirePermission('reviews.reply');
companyRouter.get(
  '/reviews',
  work,
  validateQuery(reviewListQuerySchema),
  respond((req) => reviews.listCompanyReviews(actor(req), query<{ stars?: number }>(req).stars)),
);
companyRouter.post(
  '/reviews/:id/reply',
  replyReviews,
  validateBody(reviewReplySchema),
  respond((req) => reviews.replyToReview(actor(req), param(req, 'id'), req.body.text), 201),
);
companyRouter.patch(
  '/reviews/:id/reply',
  replyReviews,
  validateBody(reviewReplySchema),
  respond((req) => reviews.editReviewReply(actor(req), param(req, 'id'), req.body.text)),
);
companyRouter.post(
  '/reviews/:id/report',
  replyReviews,
  validateBody(reviewReportSchema),
  respond((req) => reviews.reportReview(actor(req), param(req, 'id'), req.body.reason)),
);

// ── reports (spec §7: Owner + Manager; team performance Owner only) ──────────────────────

function reportType(req: Request): ReportType {
  const type = param(req, 'type') as ReportType;
  if (!REPORT_TYPES.includes(type)) throw new HttpError(404, 'NOT_FOUND', 'Not found');
  if (type === 'team' && actor(req).role !== 'owner') {
    throw new HttpError(403, 'FORBIDDEN', 'Not allowed');
  }
  return type;
}
companyRouter.get(
  '/reports/:type/export.csv',
  requirePermission('reports'),
  reportExportLimit,
  validateQuery(reportQuerySchema),
  (req, res, next) => {
    const lang = req.query.lang === 'en' ? 'en' : 'ar';
    Promise.resolve()
      .then(() => getReport(actor(req), reportType(req), query(req)))
      .then((report) => {
        res
          .status(200)
          .type('text/csv; charset=utf-8')
          .attachment(reportFileName(report))
          .send(reportCsv(report, lang));
      }, next);
  },
);
companyRouter.get(
  '/reports/:type',
  requirePermission('reports'),
  validateQuery(reportQuerySchema),
  respond(async (req) => getReport(actor(req), reportType(req), query(req))),
);

// ── profile, services, documents (spec §8.1–8.3: Owner + Manager) ───────────────────────

const profileOnly = requirePermission('profile');
companyRouter.get(
  '/profile',
  work,
  respond((req) => settings.getProfile(actor(req))),
);
companyRouter.patch(
  '/profile',
  profileOnly,
  validateBody(companyProfileSchema),
  respond((req) => settings.updateProfile(actor(req), req.body, ctx(req))),
);
companyRouter.post(
  '/profile/logo',
  profileOnly,
  singleFileUpload(SETTINGS_LIMITS.logoMaxBytes, 0),
  respond((req) => settings.uploadLogo(actor(req), req.file, ctx(req))),
);
companyRouter.get(
  '/profile/public',
  work,
  respond(async (req) => {
    const profile = await settings.publicProfile(actor(req).companyId);
    if (!profile) throw new HttpError(404, 'NOT_FOUND', 'Not found');
    return profile;
  }),
);
companyRouter.get(
  '/services',
  work,
  respond((req) => settings.getServices(actor(req))),
);
companyRouter.patch(
  '/services',
  profileOnly,
  respond((req) => settings.updateServices(actor(req), req.body, ctx(req))),
);
companyRouter.get(
  '/services/changes',
  work,
  respond(async (req) => (await settings.getServices(actor(req))).pending),
);
companyRouter.get(
  '/documents',
  work,
  respond((req) => settings.listDocuments(actor(req))),
);
companyRouter.post(
  '/documents',
  profileOnly,
  singleFileUpload(SETTINGS_LIMITS.documentMaxBytes, 2),
  validateBody(documentUploadSchema),
  respond((req) => settings.uploadDocument(actor(req), req.body, req.file, ctx(req)), 201),
);
companyRouter.get(
  '/documents/:id/url',
  work,
  respond((req) => settings.documentUrl(actor(req), param(req, 'id'))),
);

// ── account & login of the current member (spec §8.4: everyone) ─────────────────────────

companyRouter.get(
  '/account',
  respond((req) => account.getAccountSettings(authUser(req))),
);
companyRouter.patch(
  '/account',
  validateBody(accountNameSchema),
  respond((req) => account.updateAccountName(authUser(req), req.body, ctx(req))),
);
companyRouter.patch(
  '/account/phone',
  passwordConfirmLimit,
  validateBody(phoneChangeSchema),
  respond((req) => account.changePhone(authUser(req), req.body, ctx(req))),
);
companyRouter.post(
  '/account/email-change',
  emailChangeLimit,
  validateBody(emailChangeSchema),
  respond((req) => account.startEmailChange(authUser(req), req.body, ctx(req))),
);
companyRouter.post(
  '/account/email-change/verify',
  validateBody(emailChangeVerifySchema),
  respond((req) => account.verifyEmailChange(authUser(req), req.body.code, ctx(req))),
);
companyRouter.post(
  '/account/password',
  passwordConfirmLimit,
  validateBody(changePasswordSchema),
  respond((req) => account.changePassword(authUser(req), bearer(req), req.body, ctx(req))),
);
companyRouter.get(
  '/account/sessions',
  respond((req) => account.listSessions(authUser(req), bearer(req))),
);
companyRouter.delete(
  '/account/sessions/:id',
  respond((req) => account.revokeSession(authUser(req), param(req, 'id'), ctx(req))),
);
companyRouter.delete(
  '/account/sessions',
  respond((req) => account.revokeOtherSessions(authUser(req), bearer(req), ctx(req))),
);
companyRouter.get(
  '/account/logins',
  respond((req) => account.listLogins(authUser(req))),
);
companyRouter.post(
  '/account/deactivate',
  requirePermission('deactivate'),
  passwordConfirmLimit,
  validateBody(deactivateCompanySchema),
  respond((req) => settings.deactivateCompany(actor(req), req.body, ctx(req))),
);

// ── team (spec §3: Owner only) ──────────────────────────────────────────────────────────

const teamOnly = requirePermission('team');
companyRouter.get(
  '/team',
  teamOnly,
  respond((req) => team.getTeam(actor(req))),
);
companyRouter.post(
  '/team/invitations',
  teamOnly,
  invitationLimit,
  validateBody(inviteMemberSchema),
  respond((req) => team.inviteMember(actor(req), req.body, req.ip), 201),
);
companyRouter.post(
  '/team/invitations/:id/resend',
  teamOnly,
  invitationLimit,
  respond((req) => team.resendInvitation(actor(req), param(req, 'id'), req.ip)),
);
companyRouter.delete(
  '/team/invitations/:id',
  teamOnly,
  respond((req) => team.revokeInvitation(actor(req), param(req, 'id'), req.ip)),
);
companyRouter.post(
  '/team/transfer-ownership',
  teamOnly,
  passwordConfirmLimit,
  validateBody(transferOwnershipSchema),
  respond((req) => team.transferOwnership(actor(req), req.body, req.ip)),
);
companyRouter.patch(
  '/team/:memberId',
  teamOnly,
  validateBody(updateMemberSchema),
  respond((req) => team.updateMember(actor(req), param(req, 'memberId'), req.body, req.ip)),
);
companyRouter.delete(
  '/team/:memberId',
  teamOnly,
  respond((req) => team.removeMember(actor(req), param(req, 'memberId'), req.ip)),
);

// ── settings (spec §8.5–8.11) ───────────────────────────────────────────────────────────

companyRouter.get(
  '/settings/contact',
  work,
  respond((req) => settings.getContact(actor(req))),
);
companyRouter.patch(
  '/settings/contact',
  profileOnly,
  validateBody(companyContactSettingsSchema),
  respond((req) => settings.updateContact(actor(req), req.body, ctx(req))),
);
companyRouter.patch(
  '/settings/privacy',
  requirePermission('privacy'),
  validateBody(offerPrivacySchema),
  respond((req) => settings.updatePrivacy(actor(req), req.body.hideOffers, ctx(req))),
);
companyRouter.get(
  '/settings/notifications',
  respond((req) => notifications.getNotificationPreferences(actor(req).memberId)),
);
companyRouter.patch(
  '/settings/notifications',
  validateBody(notificationPreferencesSchema),
  respond((req) => notifications.updateNotificationPreferences(actor(req).memberId, req.body)),
);
companyRouter.get(
  '/settings/preferences',
  respond((req) => settings.getPreferences(actor(req))),
);
companyRouter.patch(
  '/settings/preferences',
  validateBody(preferencesUpdateSchema),
  respond((req) => settings.updatePreferences(actor(req), req.body, ctx(req))),
);
const billingOnly = requirePermission('billing');
companyRouter.get(
  '/billing/profile',
  billingOnly,
  respond((req) => settings.getBillingProfile(actor(req))),
);
companyRouter.patch(
  '/billing/profile',
  billingOnly,
  validateBody(billingProfileSchema),
  respond((req) => settings.updateBillingProfile(actor(req), req.body, ctx(req))),
);
companyRouter.get(
  '/billing/invoices',
  billingOnly,
  respond((req) => settings.listInvoices(actor(req))),
);

// ── notifications (spec §9.1; same as /api/notifications) ───────────────────────────────

companyRouter.get(
  '/notifications',
  validateQuery(notificationListQuerySchema),
  respond((req) => notifications.listNotifications(actor(req).memberId, query(req))),
);
companyRouter.post(
  '/notifications/read',
  validateBody(markNotificationsReadSchema),
  respond((req) => notifications.markNotificationsRead(actor(req).memberId, req.body)),
);

// ── support (spec §10) ──────────────────────────────────────────────────────────────────

companyRouter.get(
  '/support/tickets',
  respond((req) => support.listTickets(actor(req))),
);
companyRouter.post(
  '/support/tickets',
  ticketCreateLimit,
  singleFileUpload(SUPPORT_RULES.attachmentMaxBytes, 5),
  validateBody(supportTicketSchema),
  respond((req) => support.createTicket(actor(req), req.body, req.file), 201),
);
companyRouter.get(
  '/support/tickets/:id',
  respond((req) => support.getTicket(actor(req), param(req, 'id'))),
);
companyRouter.post(
  '/support/tickets/:id/messages',
  supportMessageLimit,
  singleFileUpload(SUPPORT_RULES.attachmentMaxBytes, 2),
  validateBody(supportMessageSchema),
  respond(
    (req) => support.addTicketMessage(actor(req), param(req, 'id'), req.body.message, req.file),
    201,
  ),
);
companyRouter.get(
  '/support/tickets/:id/files/:messageId',
  respond((req) => support.ticketFileUrl(actor(req), param(req, 'id'), param(req, 'messageId'))),
);
