import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { flags } from '../../src/lib/env';
import { fakeClientReview, seedDemoOrders } from './fakeOrders';
import {
  db,
  notificationsState,
  orderRecords,
  profileRow,
  renderPortal,
  resetPortalDb,
  server,
  apiState,
} from './renderPortal';
import { companySelection } from '../../src/features/portal/requests/shared';

/*
 * Customer portal (MW_002 Part B) against the MSW mocks (the same handlers as the preview).
 * My Orders is the real API since MW_005: a test fake of it (fakeOrders.ts) with 12 orders.
 */

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  resetPortalDb();
  seedDemoOrders(orderRecords);
  localStorage.clear();
  window.scrollTo = () => {};
});
afterAll(() => server.close());

const main = () => within(screen.getByRole('main'));

describe('portal shell (B1)', () => {
  it('shows the sidebar, page title, bell with unread count and the new-offers badge', async () => {
    renderPortal('/app');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'New Request' }),
    ).toBeInTheDocument();
    const sidebar = screen.getAllByRole('navigation', { name: 'Customer portal' })[0]!;
    for (const name of ['New Request', 'My Orders', 'Companies', 'Account']) {
      expect(within(sidebar).getByRole('link', { name: new RegExp(name) })).toBeInTheDocument();
    }
    expect(
      await screen.findByRole('button', { name: 'Notifications, 3 unread' }),
    ).toBeInTheDocument();
    // MG1012 and MG1011 have offers the client has not opened (MW_005 spec §6.1)
    await waitFor(() =>
      expect(within(sidebar).getByRole('link', { name: /My Orders/ })).toHaveTextContent('2'),
    );
  });

  it('bell: latest notifications, mark all as read', async () => {
    const user = userEvent.setup();
    renderPortal('/app');
    await user.click(await screen.findByRole('button', { name: 'Notifications, 3 unread' }));
    expect(await screen.findAllByText(/New offer on your order MG101[12]/)).toHaveLength(2);
    expect(screen.getByText('New update on the shipment of MG1010.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    expect(notificationsState.rows.every((n) => n.readAt)).toBe(true);
  });

  it('collapses the sidebar to icons and remembers it', async () => {
    const user = userEvent.setup();
    renderPortal('/app');
    await user.click(await screen.findByRole('button', { name: 'Collapse the sidebar' }));
    expect(screen.getByRole('button', { name: 'Expand the sidebar' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(localStorage.getItem('mirhalgo.sidebarCollapsed')).toBe('true');
  });

  it('top-bar search opens My Orders filtered by reference', async () => {
    const user = userEvent.setup();
    const router = renderPortal('/app');
    await user.type(
      await screen.findByRole('searchbox', { name: /Search orders/ }),
      'MG1011{Enter}',
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/orders'));
    expect(await main().findByText('MG1011')).toBeInTheDocument();
    expect(main().queryByText('MG1012')).not.toBeInTheDocument();
  });
});

describe('own identity = the real profiles row, not the mocks (MW_002 assumption)', () => {
  it("welcome banner shows the logged-in user's first name", async () => {
    renderPortal('/app/new-request');
    expect(await main().findByRole('heading', { name: 'Welcome, Wafaa' })).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(db.me.firstName))).not.toBeInTheDocument();
  });

  it('top-bar avatar menu shows the real name and email', async () => {
    const user = userEvent.setup();
    renderPortal('/app/new-request');
    await user.click(await screen.findByRole('button', { name: /Wafaa Mohamed/ }));
    expect(screen.getByText('Wafaa Mohamed')).toBeInTheDocument();
    expect(screen.getByText('customer@example.com')).toBeInTheDocument();
  });

  it('a profile read error shows the error state, never the mock identity', async () => {
    server.use(
      http.get(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/profiles`, () =>
        HttpResponse.json({ message: 'boom' }, { status: 500 }),
      ),
    );
    renderPortal('/app/account/profile');
    expect(await main().findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByDisplayValue(db.me.firstName)).not.toBeInTheDocument();
  });
});

describe('new request (B3)', () => {
  it('welcome, attempts, landing-page service cards, draft banner (discard)', async () => {
    const user = userEvent.setup();
    renderPortal('/app/new-request?companies=co_nile');
    expect(await main().findByRole('heading', { name: 'Welcome, Wafaa' })).toBeInTheDocument();
    expect(await main().findByText('Remaining requests: 3 of 5')).toBeInTheDocument();
    // company selection is off (plan item 9): no "Sending to" bar, plain links
    expect(main().queryByText('Sending to:')).not.toBeInTheDocument();
    expect(main().getByText('Most requested')).toBeInTheDocument();
    expect(main().getByText('SHEIN — Alibaba — 1688 — Taobao')).toBeInTheDocument();
    expect(main().getByRole('link', { name: /Domestic Land Shipping/ })).toHaveAttribute(
      'href',
      '/app/new-request/domestic',
    );

    await user.click(main().getByRole('button', { name: 'Discard' }));
    expect(await screen.findByText('The draft was discarded.')).toBeInTheDocument();
    expect(main().queryByText('You have an unfinished request')).not.toBeInTheDocument();
  });

  it('the summary is the real API: one draft row per service, discard calls DELETE /orders/drafts/:service', async () => {
    const user = userEvent.setup();
    apiState.drafts = [
      { service: 'china', updatedAt: new Date().toISOString() },
      { service: 'domestic', updatedAt: new Date().toISOString() },
    ];
    renderPortal('/app/new-request');
    expect(await main().findAllByText('You have an unfinished request')).toHaveLength(2);
    const [china] = main().getAllByRole('button', { name: 'Discard' });
    await user.click(china!);
    expect(await screen.findByText('The draft was discarded.')).toBeInTheDocument();
    await waitFor(() =>
      expect(main().getAllByText('You have an unfinished request')).toHaveLength(1),
    );
    expect(apiState.drafts.map((d) => d.service)).toEqual(['domestic']);
    expect(main().getByRole('link', { name: 'Continue' })).toHaveAttribute(
      'href',
      '/app/new-request/domestic',
    );
  });

  it('no requests left: red state, the cards stay open (the form blocks the submit)', async () => {
    apiState.balance.remaining = 0;
    renderPortal('/app/new-request');
    expect(await main().findByRole('alert')).toHaveTextContent(/no requests left/);
    for (const link of main().getAllByRole('link', { name: /Start request/ })) {
      expect(link).not.toHaveAttribute('aria-disabled');
    }
  });

  it('company selection on (kept code): "Sending to" bar with remove', async () => {
    companySelection.enabled = true;
    try {
      const user = userEvent.setup();
      renderPortal('/app/new-request?companies=co_nile,co_delta');
      expect(await main().findByText('Sending to:')).toBeInTheDocument();
      await user.click(await main().findByRole('button', { name: 'Remove Nile Bridge Logistics' }));
      expect(main().queryByText('Nile Bridge Logistics')).not.toBeInTheDocument();
    } finally {
      companySelection.enabled = false;
    }
  });
});

describe('my orders (MW_005: real API)', () => {
  it('status tabs with counts, pages of 10 + load more, search, "New offer"', async () => {
    const user = userEvent.setup();
    renderPortal('/app/orders');
    expect(await main().findByText('Orders: 12')).toBeInTheDocument();
    expect(main().getByRole('tab', { name: /All/ })).toHaveTextContent('12');
    expect(main().getAllByRole('article')).toHaveLength(10);
    // newest first: MG1012 has two unseen offers
    const first = main().getAllByRole('article')[0]!;
    expect(first).toHaveTextContent('MG1012');
    expect(first).toHaveTextContent('New offers: 2');
    await user.click(main().getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(main().getAllByRole('article')).toHaveLength(12));

    await user.click(main().getByRole('tab', { name: /Delivered/ }));
    expect(await main().findByText('Orders: 2')).toBeInTheDocument();
    await user.click(main().getByRole('tab', { name: /Cancelled/ }));
    expect(await main().findByText('Orders: 1')).toBeInTheDocument();
  });

  it('offers: anonymous cards, compare, accept is final → winner contact, others not selected', async () => {
    const user = userEvent.setup();
    renderPortal('/app/orders/MG1012?tab=offers');
    expect(await main().findByText('MirhalGo Partner #001')).toBeInTheDocument();
    expect(main().getByText('MirhalGo Partner #002')).toBeInTheDocument();
    expect(main().getAllByText('New')).toHaveLength(2);
    expect(main().queryByText('Nile Shipping Co.')).not.toBeInTheDocument();

    await user.click(main().getByRole('button', { name: 'Compare offers' }));
    const table = main().getByRole('table', { name: 'Compare offers' });
    expect(within(table).getByRole('rowheader', { name: 'Total cost' })).toBeInTheDocument();
    await user.click(main().getByRole('button', { name: 'Show cards' }));

    await user.click(main().getAllByRole('button', { name: 'Accept' })[0]!);
    const dialog = screen.getByRole('dialog', {
      name: /Accept the offer from MirhalGo Partner #001/,
    });
    expect(dialog).toHaveTextContent('Accepting this offer is final. Other offers will be closed.');
    await user.click(within(dialog).getByRole('button', { name: 'Accept' }));
    expect(await main().findByText('Your shipment is in progress.')).toBeInTheDocument();
    expect(main().getByText('The company handling your shipment')).toBeInTheDocument();
    expect(main().getAllByText('Nile Shipping Co.').length).toBeGreaterThan(0);
    expect(main().getByText('Not selected')).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    expect(orderRecords.MG1012!.status).toBe('in_progress');
    expect(main().queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
  });

  it('"New" stays for the whole visit, even after a refresh (the server marked them seen)', async () => {
    const user = userEvent.setup();
    renderPortal('/app/orders/MG1012?tab=offers');
    expect(await main().findAllByText('New')).toHaveLength(2);
    expect(orderRecords.MG1012!.offers.every((o) => o.seen)).toBe(true);
    // an action refreshes the order: the new response says isNew:false for both
    await user.click(main().getAllByRole('button', { name: 'Ask a question' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Ask a question' });
    await user.type(within(dialog).getByLabelText(/Your question/), 'Is insurance included?');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await main().findByText('Is insurance included?')).toBeInTheDocument();
    expect(main().getAllByText('New')).toHaveLength(2);
  });

  it('reject with an optional reason (max 300); ask a question → it shows under the offer', async () => {
    const user = userEvent.setup();
    renderPortal('/app/orders/MG1011?tab=offers');
    await user.click((await main().findAllByRole('button', { name: 'Reject' }))[0]!);
    let dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Reason/), 'Too expensive');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(await screen.findByText('Offer rejected.')).toBeInTheDocument();
    expect(await main().findByText('Too expensive')).toBeInTheDocument();
    expect(orderRecords.MG1011!.offers[0]!.status).toBe('rejected');

    await user.click(main().getAllByRole('button', { name: 'Ask a question' })[0]!);
    dialog = screen.getByRole('dialog', { name: 'Ask a question' });
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(within(dialog).getByText('This field is required')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Your question/), 'Hi');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(within(dialog).getByText('Must be 5–1000 characters')).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText(/Your question/));
    await user.type(within(dialog).getByLabelText(/Your question/), 'Is insurance included?');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Your question was sent.')).toBeInTheDocument();
    expect(await main().findByText('Is insurance included?')).toBeInTheDocument();
    expect(main().getByText('Waiting for the company reply')).toBeInTheDocument();
  });

  it('cancel needs a reason, only while open; the timeline shows it', async () => {
    const user = userEvent.setup();
    renderPortal('/app/orders/MG1007');
    await user.click(await main().findByRole('button', { name: 'Cancel request' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('not returned to your balance');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    expect(within(dialog).getByText('This field is required')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Reason for cancelling/), 'Plans changed');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    expect(
      await main().findByText(/This request was cancelled\. Reason: Plans changed/),
    ).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
    await user.click(main().getByRole('tab', { name: 'Timeline' }));
    expect(main().getByText('Request cancelled')).toBeInTheDocument();
  });

  it('delivered: confirm receipt completes the order', async () => {
    const user = userEvent.setup();
    renderPortal('/app/orders/MG1010');
    expect(await main().findByText(/marked the shipment as delivered/)).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument();
    await user.click(main().getByRole('button', { name: 'Confirm receipt' }));
    const dialog = screen.getByRole('dialog', { name: 'Confirm you received the shipment?' });
    expect(dialog).toHaveTextContent('goes back to 5');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm receipt' }));
    expect(
      await screen.findByText('Receipt confirmed. The order is completed.'),
    ).toBeInTheDocument();
    expect(await main().findByText('This order is completed.')).toBeInTheDocument();
    expect(orderRecords.MG1010!.status).toBe('completed');
  });

  it('shows an error state with retry when the API fails', async () => {
    server.use(
      http.get('*/api/orders/:id', () =>
        HttpResponse.json(
          { ok: false, error: { code: 'INTERNAL', message: 'x' } },
          { status: 500 },
        ),
      ),
    );
    renderPortal('/app/orders/MG1012');
    expect(await main().findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(main().getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('review of the winning company (MW_006 §6.1)', { timeout: 20_000 }, () => {
  const reviewSection = async () =>
    within(
      (await main().findByRole('heading', { name: /How did the company do?|Your rating/ })).closest(
        'section',
      )!,
    );

  it('a completed order: rate once (overall required, sub-ratings + comment optional)', async () => {
    const user = userEvent.setup();
    renderPortal('/app/orders/MG1002'); // completed, not rated
    const form = await reviewSection();
    const send = form.getByRole('button', { name: 'Send rating' });
    expect(send).toBeDisabled(); // the overall rating is required
    await user.click(form.getByRole('radio', { name: 'Very good' }));
    await user.selectOptions(form.getByLabelText('Communication'), '5');
    await user.type(form.getByLabelText('Comment (optional)'), 'Fast and clear.');
    await user.click(send);

    // Sonner keeps toasts in a global store, so an earlier test's toast can still be listed
    expect((await screen.findAllByText('Thank you for your rating.')).length).toBeGreaterThan(0);
    const saved = await reviewSection();
    expect(saved.getByRole('heading', { name: 'Your rating' })).toBeInTheDocument();
    expect(saved.getByText('Rated 4 out of 5')).toBeInTheDocument();
    expect(saved.getByText('Fast and clear.')).toBeInTheDocument();
    expect(orderRecords.MG1002!.review).toMatchObject({
      overall: 4,
      communication: 5,
      punctuality: null,
      value: null,
      comment: 'Fast and clear.',
    });
    // once only: the form does not come back, the rating can only be edited
    expect(saved.queryByRole('button', { name: 'Send rating' })).not.toBeInTheDocument();
    expect(saved.getByRole('button', { name: 'Edit rating' })).toBeInTheDocument();
  });

  it('no prompt before completion', async () => {
    renderPortal('/app/orders/MG1009'); // in progress
    expect(await main().findByRole('tab', { name: 'Timeline' })).toBeInTheDocument();
    expect(
      main().queryByRole('heading', { name: 'How did the company do?' }),
    ).not.toBeInTheDocument();
  });

  it('edit within 14 days: the saved values are pre-filled and updated', async () => {
    const user = userEvent.setup();
    orderRecords.MG1002!.review = fakeClientReview(13, { overall: 3, punctuality: 2 });
    renderPortal('/app/orders/MG1002');
    const view = await reviewSection();
    expect(view.getByText('Rated 3 out of 5')).toBeInTheDocument();
    await user.click(view.getByRole('button', { name: 'Edit rating' }));

    const form = await reviewSection();
    expect(form.getByRole('radio', { name: 'Good' })).toBeChecked();
    expect(form.getByLabelText('Punctuality')).toHaveValue('2');
    expect(form.getByLabelText('Comment (optional)')).toHaveValue('Good service.');
    await user.click(form.getByRole('radio', { name: 'Excellent' }));
    await user.click(form.getByRole('button', { name: 'Send rating' }));

    // Sonner keeps toasts in a global store, so an earlier test's toast can still be listed
    expect((await screen.findAllByText('Thank you for your rating.')).length).toBeGreaterThan(0);
    expect(await (await reviewSection()).findByText('Rated 5 out of 5')).toBeInTheDocument();
    expect(orderRecords.MG1002!.review).toMatchObject({ overall: 5, punctuality: 2 });
    expect(orderRecords.MG1002!.review!.editedAt).not.toBeNull();
  });

  it('after 14 days the rating is read-only (with the company reply)', async () => {
    orderRecords.MG1002!.review = fakeClientReview(15, {
      reply: { text: 'Thank you for your trust.', at: new Date().toISOString(), editedAt: null },
    });
    renderPortal('/app/orders/MG1002');
    const view = await reviewSection();
    expect(view.getByText('Rated 4 out of 5')).toBeInTheDocument();
    expect(view.getByText("The company's reply")).toBeInTheDocument();
    expect(view.getByText('Thank you for your trust.')).toBeInTheDocument();
    expect(view.queryByRole('button', { name: 'Edit rating' })).not.toBeInTheDocument();
  });

  it('the window closing while the form is open: the server refuses, the error is shown', async () => {
    const user = userEvent.setup();
    orderRecords.MG1002!.review = fakeClientReview(13);
    renderPortal('/app/orders/MG1002');
    await user.click((await reviewSection()).getByRole('button', { name: 'Edit rating' }));
    // the 14 days run out on the server before the client sends
    orderRecords.MG1002!.review = fakeClientReview(15);
    const form = await reviewSection();
    await user.click(form.getByRole('radio', { name: 'Poor' }));
    await user.click(form.getByRole('button', { name: 'Send rating' }));
    expect(await screen.findByText('The 14-day edit period has ended.')).toBeInTheDocument();
    expect(orderRecords.MG1002!.review!.overall).toBe(4);
  });
});

describe('companies (B5)', () => {
  it('selection off: no checkboxes or "Send to all", Send request opens New Request', async () => {
    const user = userEvent.setup();
    renderPortal('/app/companies');
    expect(await main().findByText('Companies: 12')).toBeInTheDocument();
    await user.click(main().getByRole('radio', { name: 'SHEIN / China' }));
    expect(await main().findByText('Companies: 3')).toBeInTheDocument();
    expect(main().queryByRole('checkbox')).not.toBeInTheDocument();
    expect(main().queryByRole('button', { name: /Send to all/ })).not.toBeInTheDocument();
    for (const link of main().getAllByRole('link', { name: 'Send request' }))
      expect(link).toHaveAttribute('href', '/app/new-request');
  });

  it('selection on (kept code): filter, select, bulk bar → New Request with the companies', async () => {
    companySelection.enabled = true;
    onTestFinished(() => {
      companySelection.enabled = false;
    });
    const user = userEvent.setup();
    const router = renderPortal('/app/companies');
    expect(await main().findByText('Companies: 12')).toBeInTheDocument();
    await user.click(main().getByRole('radio', { name: 'SHEIN / China' }));
    expect(await main().findByText('Companies: 3')).toBeInTheDocument();
    expect(
      main().getByRole('button', { name: /Send to all SHEIN \/ China companies/ }),
    ).toBeInTheDocument();

    await user.click(main().getByRole('checkbox', { name: 'Select Red Dragon Sourcing' }));
    await user.click(main().getByRole('checkbox', { name: 'Select Yangtze Link' }));
    const bar = main().getByRole('region', { name: 'Selected companies' });
    expect(bar).toHaveTextContent('Selected: 2');
    await user.click(within(bar).getByRole('button', { name: 'Send request to selected' }));
    await waitFor(() =>
      expect(router.state.location.search).toBe('?companies=co_dragon,co_yangtze'),
    );
  });

  it('identity flag off: names are hidden behind "MirhalGo Partner #…"', async () => {
    flags.showCompanyIdentity = false;
    try {
      renderPortal('/app/companies');
      expect((await main().findAllByText(/^MirhalGo Partner #\d{3}$/)).length).toBe(12);
      expect(main().queryByText('Nile Bridge Logistics')).not.toBeInTheDocument();
    } finally {
      flags.showCompanyIdentity = true;
    }
  });

  // MW_006 §6.1: a rating comes only from a completed order (My Orders), never the profile.
  it('the profile has no rating form: it points to My Orders', async () => {
    renderPortal('/app/companies/co_nile');
    expect(
      await main().findByRole('heading', { name: 'Nile Bridge Logistics' }),
    ).toBeInTheDocument();
    expect(
      main().getByText(
        'You can rate a company from My Orders after it completes an order for you.',
      ),
    ).toBeInTheDocument();
    expect(main().queryByRole('button', { name: 'Submit rating' })).not.toBeInTheDocument();
    expect(main().queryByRole('radio')).not.toBeInTheDocument();
  });

  it('the profile lists the real reviews: newest first or highest rated, with the reply', async () => {
    const user = userEvent.setup();
    renderPortal('/app/companies/co_nile');
    const reviews = within(
      (await main().findByRole('heading', { name: 'Reviews' })).closest('section')!,
    );
    const authors = () =>
      reviews.getAllByRole('article').map((a) => a.querySelector('p')!.textContent);
    await reviews.findAllByRole('article');
    expect(authors()).toEqual(['أحمد م.', 'Sara K.', 'محمود ع.']);
    expect(reviews.getByText(/— Thank you, Sara\./)).toBeInTheDocument(); // the company's reply
    expect(main().queryByRole('button', { name: /Helpful/ })).not.toBeInTheDocument();

    await user.selectOptions(reviews.getByLabelText('Sort reviews'), 'highest');
    await waitFor(() => expect(authors()).toEqual(['Sara K.', 'أحمد م.', 'محمود ع.']));
  });
});

describe('account (B6)', () => {
  it('profile: real name/gender saved to the profiles row; email + phone read-only', async () => {
    const user = userEvent.setup();
    renderPortal('/app/account/profile');
    const first = await main().findByLabelText(/First name/);
    expect(first).toHaveValue('Wafaa');
    expect(main().getByLabelText(/Last name/)).toHaveValue('Mohamed');
    expect(main().getByLabelText(/Gender/)).toHaveValue('female');
    expect(main().getByDisplayValue('customer@example.com')).toHaveAttribute('readonly');
    expect(main().getByDisplayValue('+201098765432')).toHaveAttribute('readonly');
    expect(main().queryByRole('button', { name: /Change (email|phone)/ })).not.toBeInTheDocument();

    expect(main().getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.clear(first);
    await user.type(first, 'Wafa');
    await user.selectOptions(main().getByLabelText(/Gender/), 'male');
    await user.click(main().getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Your profile was saved.')).toBeInTheDocument();
    expect(profileRow).toMatchObject({ first_name: 'Wafa', last_name: 'Mohamed', gender: 'male' });
    expect(profileRow.email).toBe('customer@example.com'); // never sent
    expect(db.me.firstName).toBe('منى'); // the mock identity is not touched
    expect(main().getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('security: sessions, log out of other devices, wrong current password', async () => {
    const user = userEvent.setup();
    renderPortal('/app/account/security');
    expect(await main().findByText(/iPhone 15/)).toBeInTheDocument();
    await user.click(main().getByRole('button', { name: 'Log out of other devices' }));
    await waitFor(() => expect(main().queryByText(/iPhone 15/)).not.toBeInTheDocument());

    await user.type(main().getByLabelText(/Current password/, { selector: 'input' }), 'wrong');
    await user.type(main().getByLabelText(/^New password/, { selector: 'input' }), 'N3w!password');
    await user.type(
      main().getByLabelText(/^Confirm password/, { selector: 'input' }),
      'N3w!password',
    );
    await user.click(main().getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('Invalid email/phone or password')).toBeInTheDocument();
  });

  it('notifications: security alerts are always on', async () => {
    const user = userEvent.setup();
    renderPortal('/app/account/notifications');
    const security = await main().findAllByRole('switch', { name: /Account & security alerts/ });
    security.forEach((toggle) => expect(toggle).toBeDisabled());
    const news = main().getByRole('switch', { name: 'News & promotions · Email' });
    await user.click(news);
    await waitFor(() => expect(db.prefs.news.email).toBe(true));
  });

  it('addresses: add (validated) and delete', async () => {
    const user = userEvent.setup();
    renderPortal('/app/account/addresses');
    await main().findAllByText('المنزل');
    await user.click(main().getByRole('button', { name: 'Add address' }));
    const dialog = screen.getByRole('dialog', { name: 'Add address' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getAllByText('This field is required').length).toBeGreaterThan(2);
    await user.type(within(dialog).getByLabelText(/^Label/), 'Office');
    await user.selectOptions(within(dialog).getByLabelText(/Governorate/), 'alexandria');
    await user.type(within(dialog).getByLabelText(/City/), 'Smouha');
    await user.type(within(dialog).getByLabelText(/Street/), '10 Victor Emmanuel St');
    await user.type(within(dialog).getByLabelText(/Contact phone/), '1012345678');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect((await main().findAllByText('Office')).length).toBeGreaterThan(0);
    await user.click(main().getAllByRole('button', { name: /Delete Office/ })[0]!);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(main().queryAllByText('Office')).toHaveLength(0));
  });

  it('preferences: date format applies everywhere; delete account needs DELETE', async () => {
    const user = userEvent.setup();
    renderPortal('/app/account/preferences');
    await user.selectOptions(await main().findByLabelText(/Date format/), 'ymd');
    expect(main().getByText(/Example: \d{4}-\d{2}-\d{2}/)).toBeInTheDocument();
    expect(localStorage.getItem('mirhalgo.dateFormat')).toBe('ymd');

    document.body.innerHTML = '';
    renderPortal('/app/account/privacy');
    await user.click(await main().findByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete your account?' });
    await user.type(within(dialog).getByLabelText(/Type DELETE/), 'delete');
    await user.type(
      within(dialog).getByLabelText(/^Password/, { selector: 'input' }),
      'Str0ng!pass',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Delete my account' }));
    expect(within(dialog).getByText('Type DELETE in capital letters')).toBeInTheDocument();
  });
});

describe('notifications & support (B7, B8)', () => {
  it('notifications page: unread filter and links to the order', async () => {
    const user = userEvent.setup();
    notificationsState.rows[2]!.readAt = new Date().toISOString(); // MG1010 already read
    renderPortal('/app/notifications');
    expect(await main().findAllByRole('link')).toHaveLength(3);
    await user.click(main().getByRole('tab', { name: /Unread/ }));
    await waitFor(() => expect(main().getAllByRole('link')).toHaveLength(2));
    expect(main().getAllByRole('link')[0]).toHaveAttribute('href', '/app/orders/MG1012');
    expect(main().getAllByRole('link')[1]).toHaveAttribute('href', '/app/orders/MG1011');
  });

  it('FAQ search, new ticket (validated) → conversation, reply', async () => {
    const user = userEvent.setup();
    const router = renderPortal('/app/support');
    await user.type(
      await main().findByRole('searchbox', { name: 'Search the questions' }),
      'anonymous',
    );
    expect(main().getByText('Why are offers anonymous?')).toBeInTheDocument();
    expect(main().queryByText('How do I pay?')).not.toBeInTheDocument();

    await user.click(main().getByRole('button', { name: 'New ticket' }));
    const dialog = screen.getByRole('dialog', { name: 'New ticket' });
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(within(dialog).getAllByText('This field is required').length).toBeGreaterThan(1);
    await user.type(within(dialog).getByLabelText(/^Subject/), 'Late delivery');
    await user.selectOptions(within(dialog).getByLabelText(/^Category/), 'order');
    await user.type(within(dialog).getByLabelText(/^Message/), 'My shipment is two days late.');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(router.state.location.pathname).toMatch(/^\/app\/support\/tickets\/tk_/),
    );
    expect(await main().findByText('My shipment is two days late.')).toBeInTheDocument();

    await user.type(main().getByLabelText(/Your reply/), 'Any update please?');
    await user.click(main().getByRole('button', { name: 'Send' }));
    expect(await main().findByText('Any update please?')).toBeInTheDocument();
  });
});
