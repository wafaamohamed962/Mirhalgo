import { http, type RequestHandler } from 'msw';
import {
  SUPPORT_RULES,
  supportMessageSchema,
  supportTicketSchema,
  type SupportMessage,
  type SupportStatus,
  type SupportTicket,
  type SupportTicketSummary,
} from '@mirhalgo/shared';
import type { FakeCompanyApi } from './fakeCompanyApi';
import { companyRoute, fail, formOf, ok } from './fakeKit';

/*
 * Test-only stand-in for the REAL company API: support tickets (MW_006 §10): list, details, new ticket, messages.
 * Uses fakeKit.ts (companyRoute = membership + permission check, ok / fail, formOf).
 *
 * Mirrors backend/src/services/support.ts + the SQL functions (create_support_ticket,
 * add_support_message): every member (no extra permission, `work` = all roles), ids
 * `TK-000001`, the related order kept only when it is one of the company's matched orders,
 * a 5 MB attachment limit (413 FILE_TOO_LARGE), opening a ticket marks the support replies
 * seen, a company message reopens a resolved ticket, a support reply moves an open ticket to
 * "in progress" (or sets the given status).
 */

type FakeTicket = Omit<SupportTicket, 'hasNewReply'> & { seenAt: string };

const MEMBER_NAME = 'Owner Demo';

export function createSupportFake(base: FakeCompanyApi) {
  const state = {
    tickets: [] as FakeTicket[],
    /** The files the API received (name + size), in order. */
    uploads: [] as Array<{ ticketId: string; name: string; size: number }>,
    seq: { ticket: 0, message: 0 },
  };

  const now = () => new Date().toISOString();
  const hasNewReply = (t: FakeTicket) =>
    t.messages.some((m) => m.from === 'support' && m.at > t.seenAt);
  const summary = ({ messages, seenAt, ...t }: FakeTicket): SupportTicketSummary => ({
    ...t,
    hasNewReply: hasNewReply({ ...t, messages, seenAt }),
  });
  const detail = (t: FakeTicket): SupportTicket => ({ ...summary(t), messages: t.messages });

  const message = (
    from: SupportMessage['from'],
    body: string,
    file: File | null,
  ): SupportMessage => {
    const id = String(++state.seq.message);
    return {
      id,
      from,
      author: from === 'company' ? MEMBER_NAME : null,
      body,
      at: now(),
      attachment: file ? { id, name: file.name } : null,
    };
  };

  const route = (handler: Parameters<typeof companyRoute>[2]) =>
    companyRoute(() => base.state.role, 'work', handler);
  const find = (id: string) => state.tickets.find((t) => t.id === id);
  const tooLarge = (file: File | null) =>
    file !== null && file.size > SUPPORT_RULES.attachmentMaxBytes;

  const handlers: RequestHandler[] = [
    http.get(
      '*/api/company/support/tickets',
      route(() =>
        ok([...state.tickets].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(summary)),
      ),
    ),
    http.post(
      '*/api/company/support/tickets',
      route(async (_ctx, request) => {
        const { field, file } = await formOf(request);
        if (tooLarge(file)) return fail(413, 'FILE_TOO_LARGE');
        const parsed = supportTicketSchema.safeParse({
          category: field('category'),
          subject: field('subject'),
          orderReference: field('orderReference'),
          message: field('message'),
        });
        if (!parsed.success) return fail(400, 'VALIDATION_ERROR');
        const input = parsed.data;
        const matched = base.state.orders.some((o) => o.matched && o.id === input.orderReference);
        const id = `TK-${String(++state.seq.ticket).padStart(6, '0')}`;
        const first = message('company', input.message, file);
        const ticket: FakeTicket = {
          id,
          subject: input.subject,
          category: input.category,
          status: 'open',
          orderReference: matched ? input.orderReference! : null,
          createdAt: first.at,
          updatedAt: first.at,
          seenAt: first.at,
          messages: [first],
        };
        state.tickets.push(ticket);
        if (file) state.uploads.push({ ticketId: id, name: file.name, size: file.size });
        return ok(detail(ticket), 201);
      }),
    ),
    http.get(
      '*/api/company/support/tickets/:id',
      route((_ctx, _request, params) => {
        const ticket = find(params.id!);
        if (!ticket) return fail(404, 'NOT_FOUND');
        const view = detail(ticket);
        ticket.seenAt = now();
        return ok(view);
      }),
    ),
    http.post(
      '*/api/company/support/tickets/:id/messages',
      route(async (_ctx, request, params) => {
        const ticket = find(params.id!);
        if (!ticket) return fail(404, 'NOT_FOUND');
        const { field, file } = await formOf(request);
        if (tooLarge(file)) return fail(413, 'FILE_TOO_LARGE');
        const parsed = supportMessageSchema.safeParse({ message: field('message') });
        if (!parsed.success) return fail(400, 'VALIDATION_ERROR');
        const added = message('company', parsed.data.message, file);
        ticket.messages.push(added);
        ticket.updatedAt = added.at;
        ticket.seenAt = added.at;
        if (ticket.status === 'resolved') ticket.status = 'open';
        if (file) state.uploads.push({ ticketId: ticket.id, name: file.name, size: file.size });
        return ok(detail(ticket), 201);
      }),
    ),
    http.get(
      '*/api/company/support/tickets/:id/files/:messageId',
      route((_ctx, _request, params) => {
        const ticket = find(params.id!);
        const m = ticket?.messages.find((x) => x.id === params.messageId);
        if (!m?.attachment) return fail(404, 'NOT_FOUND');
        return ok({ url: `https://files.test/${m.attachment.name}`, expiresIn: 300 });
      }),
    ),
  ];

  const helpers = {
    /** The `ticket-reply` CLI: a support answer, optionally with a status. */
    supportReply(id: string, body: string, status?: SupportStatus) {
      const ticket = find(id)!;
      const reply = message('support', body, null);
      ticket.messages.push(reply);
      ticket.updatedAt = reply.at;
      ticket.status = status ?? (ticket.status === 'open' ? 'in_progress' : ticket.status);
      return reply;
    },
    /** A ticket created earlier (seeds the list). */
    seedTicket(input: Pick<FakeTicket, 'subject' | 'category'> & { status?: SupportStatus }) {
      const id = `TK-${String(++state.seq.ticket).padStart(6, '0')}`;
      // an hour ago, so anything that happens in the test is newer
      const first = {
        ...message('company', 'The first message of this ticket.', null),
        at: new Date(Date.now() - 3_600_000).toISOString(),
      };
      state.tickets.push({
        id,
        subject: input.subject,
        category: input.category,
        status: input.status ?? 'open',
        orderReference: null,
        createdAt: first.at,
        updatedAt: first.at,
        seenAt: first.at,
        messages: [first],
      });
      return id;
    },
  };
  return { state, handlers, helpers };
}
