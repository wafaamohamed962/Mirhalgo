import { Router } from 'express';
import { acceptInvitationSchema } from '@mirhalgo/shared';
import { respond } from '../middleware/asyncHandler.js';
import { invitationAcceptLimit } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { acceptInvitation, previewInvitation } from '../services/team.js';

/** /api/invitations/:token (MW_006 §3.2): public, the single-use token is the secret. */
export const invitationsRouter = Router();
invitationsRouter.use(invitationAcceptLimit);

invitationsRouter.get(
  '/:token',
  respond((req) => previewInvitation(String(req.params.token ?? ''))),
);

invitationsRouter.post(
  '/:token/accept',
  validateBody(acceptInvitationSchema),
  respond((req) => acceptInvitation(String(req.params.token ?? ''), req.body, req.ip), 201),
);
