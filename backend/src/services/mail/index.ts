import type { ContactInput, OtpPurpose } from '@mirhalgo/shared';
import { config } from '../../config.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { mailProvider, type OutgoingMail } from './provider.js';
import {
  accountExistsEmail,
  companyApplicationReceivedEmail,
  contactEmail,
  emailChangeCodeEmail,
  invitationEmail,
  newCompanyApplicationEmail,
  otpEmail,
  phoneTakenEmail,
  supportTicketEmail,
  type MailContent,
} from './templates.js';

/*
 * Direct emails (the user waits for them: codes, invitations, contact form). Event emails go
 * through the outbox instead (services/outbox.ts), so a failed email never fails an action.
 * The provider (Gmail SMTP today) is chosen in provider.ts.
 */

/**
 * Call BEFORE any account lookup in flows that may send an email, so the answer is the
 * same for every address (no user enumeration) when the provider is not configured.
 */
export function assertMailConfigured() {
  if (!mailProvider.configured) {
    throw new HttpError(503, 'MAIL_NOT_CONFIGURED', 'Email sending is not configured');
  }
}

/** Any provider failure surfaces as MAIL_FAILED (the message is logged, never sent to clients). */
export async function sendMail(mail: OutgoingMail) {
  assertMailConfigured();
  try {
    await mailProvider.send(mail);
  } catch (error) {
    console.error(`mail: send failed: ${(error as Error).message}`);
    throw new HttpError(503, 'MAIL_FAILED', 'Could not send the email');
  }
}

const send = (to: string, content: MailContent, replyTo?: string) =>
  sendMail({ to, replyTo, ...content });

const supportInbox = () => config.SUPPORT_INBOX ?? config.CONTACT_TO;

export const mail = {
  otp: (to: string, code: string, purpose: OtpPurpose) => send(to, otpEmail(code, purpose)),
  accountExists: (to: string) => send(to, accountExistsEmail()),
  phoneTaken: (to: string) => send(to, phoneTakenEmail()),
  /** To the team inbox; Reply-To = the customer (spec 3.5). */
  contact: (input: ContactInput) => send(config.CONTACT_TO, contactEmail(input), input.email),
  companyApplicationReceived: (
    to: string,
    details: Parameters<typeof companyApplicationReceivedEmail>[0],
  ) => send(to, companyApplicationReceivedEmail(details)),
  /** To the team inbox (decision 12). */
  newCompanyApplication: (details: Parameters<typeof newCompanyApplicationEmail>[0]) =>
    send(config.CONTACT_TO, newCompanyApplicationEmail(details)),
  // MW_006
  invitation: (to: string, details: Parameters<typeof invitationEmail>[0]) =>
    send(to, invitationEmail(details)),
  emailChangeCode: (to: string, code: string) => send(to, emailChangeCodeEmail(code)),
  /** To the support inbox until the admin panel exists (spec §10). */
  supportTicket: (details: Parameters<typeof supportTicketEmail>[0]) =>
    send(supportInbox(), supportTicketEmail(details)),
};

/** Startup check of the provider (logs only, never blocks the API). */
export function verifyMailTransport() {
  if (!mailProvider.configured) {
    console.warn('SMTP_PASS is empty: OTP and contact emails are disabled (MAIL_NOT_CONFIGURED).');
    return;
  }
  mailProvider.verify().then(
    () => console.log(`mail ready (${mailProvider.name})`),
    (error: Error) => console.error(`mail not ready: ${error.message}`),
  );
}
