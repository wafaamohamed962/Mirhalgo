import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupportTicketSummary } from '@mirhalgo/shared';
import { stubNodeMultipart } from './fakeKit';
import {
  companyFetch,
  companyStatus,
  fakeApi,
  fakeAreas,
  renderCompany,
  resetCompanyMocks,
  server,
} from './renderCompany';

/*
 * Help & Support (MW_006 §10) over the fake real API (fakeSupport.ts): FAQ search, contact
 * links, new tickets (related order kept only when it is one of ours), the conversation, a
 * support reply ("new" until opened), a resolved ticket reopening, attachments.
 */

beforeAll(async () => {
  await stubNodeMultipart();
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const support = () => fakeAreas().support;
const main = () => within(screen.getByRole('main'));
const pdf = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' });
/** The <section> under a heading of the support page. */
const section = async (name: string) =>
  within((await main().findByRole('heading', { level: 2, name })).closest('section')!);
const ticketLink = (id: string) => main().findByRole('link', { name: new RegExp(id) });

describe('support page (§10)', { timeout: 20_000 }, () => {
  it('no tickets yet; the FAQ search; WhatsApp and email', async () => {
    const user = userEvent.setup();
    renderCompany('/company/support');
    const tickets = await section('My tickets');
    expect(await tickets.findByText('No tickets yet.')).toBeInTheDocument();

    const faq = await section('Frequently asked questions');
    expect(faq.getByText('Which requests do we receive?')).toBeInTheDocument();
    await user.type(faq.getByRole('searchbox', { name: 'Search the questions' }), 'expires');
    await waitFor(() =>
      expect(faq.queryByText('Which requests do we receive?')).not.toBeInTheDocument(),
    );
    expect(faq.getByText('What happens when an offer expires?')).toBeVisible();
    expect(faq.getByText('What if a document expires?')).toBeVisible();
    await user.clear(faq.getByRole('searchbox', { name: 'Search the questions' }));
    await user.type(faq.getByRole('searchbox', { name: 'Search the questions' }), 'zzzz');
    expect(await faq.findByText('No matching questions.')).toBeInTheDocument();

    const whatsapp = main().getByRole('link', { name: 'WhatsApp' });
    expect(whatsapp).toHaveAttribute('href', expect.stringMatching(/^https:\/\/wa\.me\/\d+$/));
    expect(whatsapp).toHaveAttribute('target', '_blank');
    expect(whatsapp).toHaveAttribute('rel', 'noopener noreferrer');
    expect(main().getByRole('link', { name: /@/ })).toHaveAttribute(
      'href',
      expect.stringMatching(/^mailto:/),
    );
  });

  it('a new ticket is checked, sent with its file, and opens its conversation', async () => {
    const user = userEvent.setup();
    const router = renderCompany('/company/support');
    await user.click(await main().findByRole('button', { name: 'New ticket' }));
    const dialog = within(screen.getByRole('dialog', { name: 'New ticket' }));

    await user.click(dialog.getByRole('button', { name: 'Send' }));
    expect(dialog.getByRole('combobox', { name: /Category/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(dialog.getByText('3 to 120 characters.')).toBeInTheDocument();
    expect(dialog.getByText('10 to 2000 characters.')).toBeInTheDocument();
    expect(support().state.tickets).toHaveLength(0);

    await user.selectOptions(dialog.getByRole('combobox', { name: /Category/ }), 'technical');
    await user.type(dialog.getByRole('textbox', { name: /Subject/ }), 'Cannot upload a file');
    await user.type(dialog.getByLabelText('Related order (optional)'), 'mg1015');
    await user.type(
      dialog.getByRole('textbox', { name: /Message/ }),
      'The upload stops at 90 percent every time.',
    );
    await user.upload(dialog.getByLabelText(/Attachment/), pdf('screenshot.pdf'));
    await user.click(dialog.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Ticket TK-000001 sent to the support team.')).toBeVisible();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/company/support/tickets/TK-000001'),
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'TK-000001 — Cannot upload a file' }),
    ).toBeVisible();
    expect(main().getByText('The upload stops at 90 percent every time.')).toBeVisible();
    expect(main().getByRole('button', { name: 'screenshot.pdf' })).toBeVisible();
    expect(main().getByText('Open')).toBeVisible();
    expect(main().getByText('MG1015')).toBeVisible(); // normalised to upper case

    expect(support().state.tickets[0]).toMatchObject({
      category: 'technical',
      orderReference: 'MG1015',
      status: 'open',
    });
    expect(support().state.uploads).toEqual([
      { ticketId: 'TK-000001', name: 'screenshot.pdf', size: 8 },
    ]);
  });

  it('a related order that is not ours is dropped (the ticket is still created)', async () => {
    const user = userEvent.setup();
    const foreign = fakeApi().state.orders.find((o) => !o.matched)!.id;
    renderCompany('/company/support');
    await user.click(await main().findByRole('button', { name: 'New ticket' }));
    const dialog = within(screen.getByRole('dialog', { name: 'New ticket' }));
    await user.selectOptions(dialog.getByRole('combobox', { name: /Category/ }), 'other');
    await user.type(dialog.getByRole('textbox', { name: /Subject/ }), 'Question');
    await user.type(dialog.getByLabelText('Related order (optional)'), foreign);
    await user.type(dialog.getByRole('textbox', { name: /Message/ }), 'A question about it.');
    await user.click(dialog.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Ticket TK-000001 sent to the support team.')).toBeVisible();
    expect(support().state.tickets[0]!.orderReference).toBeNull();
  });

  it('a support reply marks the ticket new and in progress until it is opened', async () => {
    const user = userEvent.setup();
    const older = support().helpers.seedTicket({
      subject: 'Billing question',
      category: 'billing',
    });
    const replied = support().helpers.seedTicket({ subject: 'Login issue', category: 'account' });
    support().helpers.supportReply(older, 'We are checking your invoice.');
    renderCompany('/company/support');

    // newest activity first: the reply moved the older ticket to the top
    const first = await ticketLink(older);
    const links = main()
      .getAllByRole('link')
      .filter((l) => /TK-/.test(l.textContent ?? ''));
    expect(links.map((l) => l.textContent?.match(/TK-\d+/)?.[0])).toEqual([older, replied]);
    expect(within(first).getByText('New')).toBeVisible();
    expect(within(first).getByText('In progress')).toBeVisible();
    expect(within(await ticketLink(replied)).queryByText('New')).not.toBeInTheDocument();

    await user.click(first);
    expect(await main().findByText('We are checking your invoice.')).toBeVisible();
    expect(main().getByText('MirhalGo support')).toBeVisible();
    // opening it cleared the badge for the list
    const list = await companyFetch<SupportTicketSummary[]>('/support/tickets');
    expect(list.find((t) => t.id === older)).toMatchObject({ hasNewReply: false });
  });

  it('a message needs 10 characters; it reopens a resolved ticket and can carry a file', async () => {
    const user = userEvent.setup();
    const id = support().helpers.seedTicket({
      subject: 'Old issue',
      category: 'technical',
      status: 'resolved',
    });
    renderCompany(`/company/support/tickets/${id}`);
    expect(await main().findByText('Resolved')).toBeVisible();
    const send = main().getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await user.type(main().getByLabelText('Your message'), 'Too short');
    expect(send).toBeDisabled();
    await user.type(main().getByLabelText('Your message'), ', it happened again.');
    await user.upload(main().getByLabelText(/Attachment/), pdf('again.pdf'));
    await user.click(send);

    expect(await main().findByText('Too short, it happened again.')).toBeVisible();
    expect(await main().findByText('Open')).toBeVisible();
    expect(main().getByLabelText('Your message')).toHaveValue('');
    expect(main().getAllByText(/Owner Demo/).length).toBeGreaterThan(0);
    expect(main().getByRole('button', { name: 'again.pdf' })).toBeVisible();
    expect(support().state.uploads.map((u) => u.name)).toEqual(['again.pdf']);
  });

  it('an attachment opens through a short-lived signed link', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      renderCompany('/company/support');
      await user.click(await main().findByRole('button', { name: 'New ticket' }));
      const dialog = within(screen.getByRole('dialog', { name: 'New ticket' }));
      await user.selectOptions(dialog.getByRole('combobox', { name: /Category/ }), 'technical');
      await user.type(dialog.getByRole('textbox', { name: /Subject/ }), 'With a file');
      await user.type(dialog.getByRole('textbox', { name: /Message/ }), 'See the attached file.');
      await user.upload(dialog.getByLabelText(/Attachment/), pdf('proof.pdf'));
      await user.click(dialog.getByRole('button', { name: 'Send' }));
      await user.click(await main().findByRole('button', { name: 'proof.pdf' }));
      await waitFor(() =>
        expect(open).toHaveBeenCalledWith(
          'https://files.test/proof.pdf',
          '_blank',
          'noopener,noreferrer',
        ),
      );
    } finally {
      open.mockRestore();
    }
  });

  it('every role can use support; an unknown ticket shows an error', async () => {
    fakeApi().helpers.setRole('agent');
    expect(await companyStatus('/support/tickets')).toBe(200);
    expect(await companyStatus('/support/tickets/TK-999999')).toBe(404);
    renderCompany('/company/support/tickets/TK-999999');
    expect(await main().findByRole('alert')).toBeInTheDocument();
    expect(main().getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
