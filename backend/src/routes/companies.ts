import { Router } from 'express';
import {
  COMPANY_CATEGORIES,
  COMPANY_SORTS,
  REVIEW_SORTS,
  companyRegistrationSchema,
} from '@mirhalgo/shared';
import { z } from 'zod';
import { respond } from '../middleware/asyncHandler.js';
import { companyRegisterLimit } from '../middleware/rateLimit.js';
import { authUser, requireCustomer } from '../middleware/requireAuth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { companyUpload, parseApplicationField } from '../middleware/upload.js';
import * as companies from '../services/companies.js';
import type { IncomingFiles } from '../services/companyFiles.js';
import { getDirectoryCompany, listDirectory, listDirectoryReviews } from '../services/directory.js';

/** /api/companies/* (MW_002 A3). Rate limit → multipart → shared Zod → service. */
export const companiesRouter = Router();

companiesRouter.post(
  '/register',
  companyRegisterLimit,
  companyUpload,
  parseApplicationField,
  validateBody(companyRegistrationSchema),
  respond(
    (req) =>
      companies.registerCompany(req.body, req.files as IncomingFiles | undefined, {
        ip: req.ip,
        userAgent: req.get('user-agent'),
      }),
    201,
  ),
);

// ── MW_006 §6.2: the client directory on real data (customers) ───────────────────────────

const directoryQuery = z.object({
  q: z.string().trim().max(60).optional(),
  category: z.enum(COMPANY_CATEGORIES).optional(),
  sort: z.enum(COMPANY_SORTS).optional(),
});

companiesRouter.get(
  '/',
  requireCustomer,
  validateQuery(directoryQuery),
  respond((req) => listDirectory(req.res!.locals.query)),
);

companiesRouter.get(
  '/:id',
  requireCustomer,
  respond((req) => {
    authUser(req);
    return getDirectoryCompany(
      String(req.params.id ?? ''),
      req.acceptsLanguages('ar', 'en') === 'en' ? 'en' : 'ar',
    );
  }),
);

const reviewsQuery = z.object({ sort: z.enum(REVIEW_SORTS).optional() });

companiesRouter.get(
  '/:id/reviews',
  requireCustomer,
  validateQuery(reviewsQuery),
  respond((req) => listDirectoryReviews(String(req.params.id ?? ''), req.res!.locals.query.sort)),
);
