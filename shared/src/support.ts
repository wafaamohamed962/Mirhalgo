import { z } from 'zod';
import { optional, textSchema } from './schemas/fields.js';

/*
 * MW_006 §10: company support tickets. Until the admin panel exists, each new ticket and
 * company message is emailed to the support inbox and the team answers with the protected
 * `ticket-reply` CLI script.
 */

export const SUPPORT_CATEGORIES = [
  'technical',
  'account',
  'legal_change',
  'billing',
  'other',
] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const SUPPORT_STATUSES = ['open', 'in_progress', 'resolved'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const SUPPORT_RULES = {
  subject: { min: 3, max: 120 },
  message: { min: 10, max: 2000 },
  attachmentMaxBytes: 5 * 1024 * 1024,
  ticketsPerDay: 10,
} as const;

export const TICKET_ID_PATTERN = /^TK-\d{6,}$/;

/** POST /api/company/support/tickets (multipart: these fields + an optional `file`). */
export const supportTicketSchema = z.object({
  category: z.enum(SUPPORT_CATEGORIES, { errorMap: () => ({ message: 'validation.required' }) }),
  subject: textSchema(SUPPORT_RULES.subject, 'validation.ticketSubjectLength'),
  orderReference: optional(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^MG\d{4,}$/, 'validation.orderReference'),
  ),
  message: textSchema(SUPPORT_RULES.message, 'validation.ticketMessageLength', { multiline: true }),
});
export type SupportTicketInput = z.input<typeof supportTicketSchema>;

/** POST /api/company/support/tickets/:id/messages (multipart, optional `file`). */
export const supportMessageSchema = z.object({
  message: textSchema(SUPPORT_RULES.message, 'validation.ticketMessageLength', { multiline: true }),
});
export type SupportMessageInput = z.infer<typeof supportMessageSchema>;

export type SupportMessage = {
  id: string;
  from: 'company' | 'support';
  /** The member's name (company messages); null for the support team. */
  author: string | null;
  body: string;
  at: string;
  attachment: { id: string; name: string } | null;
};

export type SupportTicketSummary = {
  id: string;
  subject: string;
  category: SupportCategory;
  status: SupportStatus;
  orderReference: string | null;
  createdAt: string;
  updatedAt: string;
  /** A support reply the company has not opened yet (sidebar badge). */
  hasNewReply: boolean;
};

export type SupportTicket = SupportTicketSummary & { messages: SupportMessage[] };
