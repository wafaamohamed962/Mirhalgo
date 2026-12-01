import { Router, type Request, type RequestHandler } from 'express';
import {
  companyInquiriesQuerySchema,
  companyOffersQuerySchema,
  companyRequestsQuerySchema,
  dashboardQuerySchema,
  inquiryReplySchema,
  offerInputSchema,
} from '@mirhalgo/shared';
import { respond } from '../middleware/asyncHandler.js';
import { HttpError } from '../middleware/errorHandler.js';
import { inquiryReplyLimit, offerWriteLimit } from '../middleware/rateLimit.js';
import { authUser, requireRole } from '../middleware/requireAuth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { getCompanyStatus } from '../services/companies.js';
import {
  getAccount,
  getDashboard,
  getRequest,
  listInquiries,
  listOffers,
  listRequests,
  markDelivered,
  replyInquiry,
  submitOffer,
  updateOffer,
} from '../services/companyPortal.js';

/** /api/company/* (MW_005 spec §7.1). Approved companies only. */
export const companyRouter = Router();

/** Company role (JWT app_metadata) AND an approved application, re-checked on every call. */
const requireApprovedCompany: RequestHandler[] = [
  requireRole('company'),
  (req, _res, next) => {
    getCompanyStatus(authUser(req).id).then(
      (status) =>
        next(status === 'approved' ? undefined : new HttpError(403, 'FORBIDDEN', 'Not allowed')),
      next,
    );
  },
];
companyRouter.use(requireApprovedCompany);

const param = (req: Request, name: string) => String(req.params[name] ?? '');
const query = <T>(req: Request) => req.res!.locals.query as T;

companyRouter.get(
  '/me',
  respond((req) => getAccount(authUser(req))),
);

companyRouter.get(
  '/dashboard',
  validateQuery(dashboardQuerySchema),
  respond((req) => getDashboard(authUser(req), query<{ range: 'all' }>(req).range)),
);

companyRouter.get(
  '/requests',
  validateQuery(companyRequestsQuerySchema),
  respond((req) => listRequests(authUser(req), query<{ q?: string }>(req).q)),
);

companyRouter.get(
  '/requests/:id',
  respond((req) => getRequest(authUser(req), param(req, 'id'))),
);

companyRouter.post(
  '/requests/:id/offers',
  offerWriteLimit,
  validateBody(offerInputSchema),
  respond((req) => submitOffer(authUser(req), param(req, 'id'), req.body, req.ip), 201),
);

companyRouter.get(
  '/offers',
  validateQuery(companyOffersQuerySchema),
  respond((req) => listOffers(authUser(req), query(req))),
);

companyRouter.patch(
  '/offers/:id',
  offerWriteLimit,
  validateBody(offerInputSchema),
  respond((req) => updateOffer(authUser(req), param(req, 'id'), req.body)),
);

companyRouter.post(
  '/offers/:id/delivered',
  respond((req) => markDelivered(authUser(req), param(req, 'id'), req.ip)),
);

companyRouter.get(
  '/inquiries',
  validateQuery(companyInquiriesQuerySchema),
  respond((req) => listInquiries(authUser(req), query(req))),
);

companyRouter.post(
  '/inquiries/:id/reply',
  inquiryReplyLimit,
  validateBody(inquiryReplySchema),
  respond((req) => replyInquiry(authUser(req), param(req, 'id'), req.body.reply)),
);
