import { Router } from 'express';
import { markNotificationsReadSchema, notificationListQuerySchema } from '@mirhalgo/shared';
import { t } from '../i18n/index.js';
import { respond } from '../middleware/asyncHandler.js';
import { authUser, requireAuthenticated } from '../middleware/requireAuth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { escapeHtml } from '../services/mail/escape.js';
import {
  listNotifications,
  markNotificationsRead,
  unsubscribe,
} from '../services/notifications.js';

/** /api/notifications (MW_006 §9): the logged-in user's own notifications (any role). */
export const notificationsRouter = Router();

/** The signed unsubscribe link of the emails (no login): a tiny bilingual page. */
notificationsRouter.get('/unsubscribe', (req, res, next) => {
  const value = (key: string) =>
    typeof req.query[key] === 'string' ? (req.query[key] as string) : '';
  unsubscribe(value('u'), value('t'), value('s')).then((ok) => {
    const body = (lang: 'ar' | 'en') =>
      escapeHtml(ok ? t(lang, 'email.unsubscribe.done') : t(lang, 'email.unsubscribe.invalid'));
    res
      .status(ok ? 200 : 400)
      .type('html')
      .send(
        `<!doctype html><html lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>MirhalGo</title></head><body style="font-family:Cairo,Inter,Arial,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;line-height:1.7"><p dir="rtl">${body('ar')}</p><p dir="ltr">${body('en')}</p></body></html>`,
      );
  }, next);
});

notificationsRouter.use(requireAuthenticated);

notificationsRouter.get(
  '/',
  validateQuery(notificationListQuerySchema),
  respond((req) => listNotifications(authUser(req).id, req.res!.locals.query)),
);

notificationsRouter.post(
  '/read',
  validateBody(markNotificationsReadSchema),
  respond((req) => markNotificationsRead(authUser(req).id, req.body)),
);
