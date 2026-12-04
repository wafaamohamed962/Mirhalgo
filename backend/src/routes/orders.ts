import { Router, type Request, type RequestHandler } from 'express';
import {
  askQuestionSchema,
  cancelOrderSchema,
  clientOrderListQuerySchema,
  orderDraftSchema,
  orderReviewSchema,
  orderSchema,
  rejectOfferSchema,
  type ClientOrderListQuery,
} from '@mirhalgo/shared';
import { respond } from '../middleware/asyncHandler.js';
import { HttpError } from '../middleware/errorHandler.js';
import { draftSaveLimit, inquiryAskLimit, orderSubmitLimit } from '../middleware/rateLimit.js';
import { authUser, requireCustomer } from '../middleware/requireAuth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  acceptOffer,
  askQuestion,
  cancelOrder,
  clientFileUrl,
  confirmReceipt,
  getOrderDetails,
  listOrders,
  rejectOffer,
} from '../services/clientOrders.js';
import { discardDraft, getDraft, parseService, saveDraft } from '../services/orderDrafts.js';
import { submitOrder } from '../services/orders.js';
import { submitReview, updateReview } from '../services/reviews.js';

/** /api/orders/* (MW_003 B3 drafts, B4 submit + read). Customers only. */
export const ordersRouter = Router();

const ref = (req: Request) => String(req.params.reference ?? '');
const offerId = (req: Request) => String(req.params.offerId ?? '');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Submit needs an `Idempotency-Key` (a UUID made by the client per submit attempt). */
const requireIdempotencyKey: RequestHandler = (req, _res, next) => {
  const key = req.get('idempotency-key') ?? '';
  next(
    UUID.test(key)
      ? undefined
      : new HttpError(400, 'VALIDATION_ERROR', 'Idempotency-Key header required'),
  );
};

ordersRouter.post(
  '/',
  requireCustomer,
  orderSubmitLimit,
  requireIdempotencyKey,
  validateBody(orderSchema),
  (req, res, next) => {
    submitOrder(authUser(req), req.body, req.get('idempotency-key')!.toLowerCase(), req.ip).then(
      ({ status, result }) => res.status(status).json({ ok: true, data: result }),
      next,
    );
  },
);

ordersRouter.get(
  '/drafts/:service',
  requireCustomer,
  respond((req) => getDraft(authUser(req), parseService(req.params.service))),
);

ordersRouter.put(
  '/drafts/:service',
  requireCustomer,
  draftSaveLimit,
  validateBody(orderDraftSchema),
  respond((req) => saveDraft(authUser(req), parseService(req.params.service), req.body)),
);

ordersRouter.delete(
  '/drafts/:service',
  requireCustomer,
  respond(async (req) => {
    await discardDraft(authUser(req), parseService(req.params.service));
    return null;
  }),
);

// ── My Orders + marketplace actions (MW_005 spec §6, §7.2) ─────────────────────────────

ordersRouter.get(
  '/',
  requireCustomer,
  validateQuery(clientOrderListQuerySchema),
  respond((req) => listOrders(authUser(req), req.res!.locals.query as ClientOrderListQuery)),
);

// after the /drafts routes: "/:reference" is one path segment (MG1029)
ordersRouter.get(
  '/:reference',
  requireCustomer,
  respond((req) => getOrderDetails(authUser(req), ref(req))),
);

ordersRouter.post(
  '/:reference/offers/:offerId/accept',
  requireCustomer,
  respond((req) => acceptOffer(authUser(req), ref(req), offerId(req), req.ip)),
);

ordersRouter.post(
  '/:reference/offers/:offerId/reject',
  requireCustomer,
  validateBody(rejectOfferSchema),
  respond((req) => rejectOffer(authUser(req), ref(req), offerId(req), req.body.reason)),
);

ordersRouter.post(
  '/:reference/offers/:offerId/inquiries',
  requireCustomer,
  inquiryAskLimit,
  validateBody(askQuestionSchema),
  respond((req) => askQuestion(authUser(req), ref(req), offerId(req), req.body.question), 201),
);

ordersRouter.post(
  '/:reference/cancel',
  requireCustomer,
  validateBody(cancelOrderSchema),
  respond((req) => cancelOrder(authUser(req), ref(req), req.body.reason, req.ip)),
);

ordersRouter.post(
  '/:reference/confirm-receipt',
  requireCustomer,
  respond((req) => confirmReceipt(authUser(req), ref(req), req.ip)),
);

// ── MW_006: the review (spec §6.1) and the files the client may open (§2.4, §4.3) ─────────

ordersRouter.post(
  '/:reference/review',
  requireCustomer,
  validateBody(orderReviewSchema),
  respond((req) => submitReview(authUser(req), ref(req), req.body), 201),
);

ordersRouter.patch(
  '/:reference/review',
  requireCustomer,
  validateBody(orderReviewSchema),
  respond((req) => updateReview(authUser(req), ref(req), req.body)),
);

ordersRouter.get(
  '/:reference/files/:fileId',
  requireCustomer,
  respond((req) => clientFileUrl(authUser(req), ref(req), String(req.params.fileId ?? ''))),
);
