import nodemailer from 'nodemailer';
import { config } from '../../config.js';

/*
 * MW_006 §9.3: the mail service sits behind one interface so the provider can change through
 * environment variables only. Today: Gmail SMTP (~500 emails / day). A transactional provider
 * (SES, Postmark, Resend…) = another MailProvider here + MAIL_PROVIDER, nothing else changes.
 */

export type OutgoingMail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
};

export interface MailProvider {
  readonly name: string;
  /** False when the provider cannot send (e.g. SMTP_PASS empty). */
  readonly configured: boolean;
  send(mail: OutgoingMail): Promise<void>;
  verify(): Promise<void>;
}

const FROM = { name: 'MirhalGo', address: config.SMTP_USER };

function smtpProvider(): MailProvider {
  const transporter = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
  });
  return {
    name: 'smtp',
    configured: config.SMTP_PASS.length > 0,
    send: async (mail) => {
      await transporter.sendMail({ from: FROM, ...mail });
    },
    verify: async () => {
      await transporter.verify();
    },
  };
}

/** Development: prints who and what (never the body: it may hold a code or a link). */
function logProvider(): MailProvider {
  return {
    name: 'log',
    configured: true,
    send: async (mail) => {
      console.log(JSON.stringify({ type: 'mail', provider: 'log', subject: mail.subject }));
    },
    verify: async () => undefined,
  };
}

export const mailProvider: MailProvider =
  config.MAIL_PROVIDER === 'log' ? logProvider() : smtpProvider();
