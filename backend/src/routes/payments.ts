import express, { Router } from 'express';
import { respond } from '../middleware/asyncHandler.js';
import { handleWebhook } from '../services/payments/index.js';

/**
 * /api/payments (MW_006 §12.3). The webhook reads the RAW body (signatures are computed over
 * the exact bytes) and answers 503 while PAYMENTS_ENABLED=false.
 */
export const paymentsRouter = Router();

paymentsRouter.post(
  '/webhook/:provider',
  express.raw({ type: '*/*', limit: '64kb' }),
  respond((req) =>
    handleWebhook(
      String(req.params.provider ?? ''),
      Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
      req.headers as Record<string, string | undefined>,
    ),
  ),
);
