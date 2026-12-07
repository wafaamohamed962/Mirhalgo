import { SUPABASE_URL_RULE, isSupabaseProjectUrl } from '@mirhalgo/shared';
import { z } from 'zod';

/** Backend environment (spec 8.6). Validated once at startup; values are never logged. */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  SUPABASE_URL: z.string().url().refine(isSupabaseProjectUrl, SUPABASE_URL_RULE),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_USER: z.string().email(),
  /** Gmail App Password. May be empty: the API still runs, email steps return MAIL_NOT_CONFIGURED. */
  SMTP_PASS: z.string().trim().default(''),
  CONTACT_TO: z.string().email(),
  OTP_PEPPER: z.string().min(32, 'must be at least 32 characters (random)'),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  // ── MW_006 ──────────────────────────────────────────────────────────────────────────
  /** The web app (links in emails: invitations, notifications). No trailing slash. */
  APP_URL: z
    .string()
    .url()
    .default('http://localhost:5173')
    .transform((url) => url.replace(/\/+$/, '')),
  /** This API as the internet sees it (unsubscribe links). */
  PUBLIC_API_URL: z
    .string()
    .url()
    .default('http://localhost:4000')
    .transform((url) => url.replace(/\/+$/, '')),
  /** Support tickets are emailed here until the admin panel exists (spec §10). */
  SUPPORT_INBOX: z.string().email().optional(),
  /**
   * Mail provider (spec §9.3): `smtp` (Gmail today) or `log` (development: prints the
   * subject only). Another transactional provider = another MailProvider, chosen here.
   */
  MAIL_PROVIDER: z.enum(['smtp', 'log']).default('smtp'),
  /** Spec §12: payments stay off until a gateway is integrated (see docs/payments.md). */
  PAYMENTS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Run the scheduled jobs inside the API (off when an external scheduler runs them). */
  JOBS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});

export type Env = z.infer<typeof envSchema>;
