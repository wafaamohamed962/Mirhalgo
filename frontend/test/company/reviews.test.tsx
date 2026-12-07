import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  companyStatus,
  fakeApi,
  fakeAreas,
  renderCompany,
  resetCompanyMocks,
  server,
} from './renderCompany';

/*
 * Reviews (MW_006 §6.2) over the fake real API (fakeReviews.ts). Fixtures, newest first:
 * rv-4 Karim H. 5★ (new, no reply) · rv-3 Ahmed Y. 3★ (replied an hour ago: editable) ·
 * rv-2 Mona A. 4★ (replied 5 days ago: edit closed) · rv-1 Sara M. 5★ (no reply).
 */

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  resetCompanyMocks();
  localStorage.clear();
});

const reviews = () => fakeAreas().reviews;
const main = () => within(screen.getByRole('main'));
/** The card of a review, found by the client name. */
const card = async (clientName: string) =>
  within((await main().findByText(clientName)).closest('li')!);
/** The status of a direct API call: the server rules, whatever the UI shows. */
const send = (path: string, method: string, body: object) =>
  companyStatus(path, { method, body: JSON.stringify(body) });
const clientNames = () =>
  ['Karim H.', 'Ahmed Y.', 'Mona A.', 'Sara M.'].filter((name) => main().queryByText(name));

describe('reviews summary and list (§6.2)', { timeout: 20_000 }, () => {
  it('average, count, distribution and sub-rating averages (from the server)', async () => {
    renderCompany('/company/reviews');
    expect(await main().findByText('4 reviews')).toBeInTheDocument();
    // the big number above the count: (5 + 3 + 4 + 5) / 4 = 4.25 (the stars also read 4.3)
    expect(main().getByText('4 reviews').parentElement!.firstElementChild).toHaveTextContent(
      /^4\.3$/,
    );

    const rows = within(main().getByRole('list', { name: 'Ratings by stars' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(rows).toEqual(['5★2', '4★1', '3★1', '2★0', '1★0']);

    const sub = (label: string) => main().getByText(label, { selector: 'dt' }).nextSibling;
    expect(sub('Communication')).toHaveTextContent('4.3'); // 5, 3, 5
    expect(sub('Punctuality')).toHaveTextContent('3.7'); // 4, 2, 5
    expect(sub('Value for money')).toHaveTextContent('4.5'); // 4, 5 (two left it empty)
  });

  it('newest first; the new review is tagged and the order links to its shipment', async () => {
    renderCompany('/company/reviews');
    const karim = await card('Karim H.');
    expect(clientNames()).toEqual(['Karim H.', 'Ahmed Y.', 'Mona A.', 'Sara M.']);
    expect(karim.getByText('New')).toBeInTheDocument();
    expect(karim.getByText('Fast and clear updates at every step.')).toBeInTheDocument();
    expect(karim.getByText('Communication: 5★')).toBeInTheDocument();
    expect(karim.queryByText(/Value for money/)).not.toBeInTheDocument(); // not rated
    expect(karim.getByRole('link', { name: 'MG1009' })).toHaveAttribute(
      'href',
      '/company/shipments/MG1009',
    );
    expect((await card('Sara M.')).queryByText('New')).not.toBeInTheDocument();
    // opening the list marks them seen on the server
    expect(reviews().helpers.find('rv-4')!.seen).toBe(true);
  });

  it('the star filter is in the URL; the summary still covers every review', async () => {
    const user = userEvent.setup();
    const router = renderCompany('/company/reviews');
    await card('Karim H.');
    await user.click(main().getByRole('tab', { name: '5★' }));
    await waitFor(() => expect(router.state.location.search).toBe('?stars=5'));
    await waitFor(() => expect(clientNames()).toEqual(['Karim H.', 'Sara M.']));
    expect(main().getByText('4 reviews')).toBeInTheDocument();

    await user.click(main().getByRole('tab', { name: '2★' }));
    expect(await main().findByText('No reviews yet.')).toBeInTheDocument();
  });

  it('no reviews yet: the empty state', async () => {
    reviews().helpers.clear();
    renderCompany('/company/reviews');
    expect(await main().findByText('No reviews yet.')).toBeInTheDocument();
    expect(main().getByText('0 reviews')).toBeInTheDocument();
    expect(main().getByText('—', { selector: 'span' })).toBeInTheDocument();
  });
});

describe('replies and reports (§6.2)', { timeout: 20_000 }, () => {
  it('replies once; the reply is public and the server refuses a second one', async () => {
    const user = userEvent.setup();
    renderCompany('/company/reviews');
    const karim = await card('Karim H.');
    await user.click(karim.getByRole('button', { name: 'Reply' }));
    const sendReply = karim.getByRole('button', { name: 'Send reply' });
    expect(sendReply).toBeDisabled(); // nothing typed
    await user.type(karim.getByLabelText('Your reply'), '   ');
    expect(sendReply).toBeDisabled(); // spaces only
    await user.type(karim.getByLabelText('Your reply'), 'Thank you, Karim!');
    await user.click(sendReply);

    expect(await screen.findByText('Reply saved.')).toBeInTheDocument();
    expect(await karim.findByText('Thank you, Karim!')).toBeInTheDocument();
    expect(karim.getByText('Our reply · Omar Adel')).toBeInTheDocument();
    expect(karim.getByRole('button', { name: 'Edit reply' })).toBeInTheDocument();
    expect(reviews().helpers.find('rv-4')!.reply?.text).toBe('Thank you, Karim!');

    const again = await send('/reviews/rv-4/reply', 'POST', { text: 'Second reply' });
    expect(again).toBe(409);
  });

  it('edits a reply within 24 hours; an older reply cannot be edited', async () => {
    const user = userEvent.setup();
    renderCompany('/company/reviews');
    const ahmed = await card('Ahmed Y.');
    expect(ahmed.getByText('Sorry for the delay.')).toBeInTheDocument();
    await user.click(ahmed.getByRole('button', { name: 'Edit reply' }));
    const field = ahmed.getByLabelText('Your reply');
    expect(field).toHaveValue('Sorry for the delay.');
    await user.clear(field);
    await user.type(field, 'Sorry for the delay, it will not happen again.');
    await user.click(ahmed.getByRole('button', { name: 'Send reply' }));
    expect(
      await ahmed.findByText('Sorry for the delay, it will not happen again.'),
    ).toBeInTheDocument();
    expect(reviews().helpers.find('rv-3')!.reply?.editedAt).not.toBeNull();

    const mona = await card('Mona A.');
    expect(mona.getByText('Thank you!')).toBeInTheDocument();
    expect(mona.queryByRole('button', { name: 'Edit reply' })).not.toBeInTheDocument();
    expect(mona.queryByRole('button', { name: 'Reply' })).not.toBeInTheDocument();
    expect(await send('/reviews/rv-2/reply', 'PATCH', { text: 'Edited later' })).toBe(409);
  });

  it('Cancel closes the reply form without sending', async () => {
    const user = userEvent.setup();
    renderCompany('/company/reviews');
    const sara = await card('Sara M.');
    await user.click(sara.getByRole('button', { name: 'Reply' }));
    await user.type(sara.getByLabelText('Your reply'), 'Draft');
    await user.click(sara.getByRole('button', { name: 'Cancel' }));
    expect(sara.queryByLabelText('Your reply')).not.toBeInTheDocument();
    expect(reviews().helpers.find('rv-1')!.reply).toBeNull();
  });

  it('reports a review after a confirmation', async () => {
    const user = userEvent.setup();
    renderCompany('/company/reviews');
    const sara = await card('Sara M.');
    await user.click(sara.getByRole('button', { name: 'Report' }));
    const dialog = screen.getByRole('dialog', { name: 'Report this review?' });
    await user.click(within(dialog).getByRole('button', { name: 'Report' }));

    expect(await screen.findByText('Review reported.')).toBeInTheDocument();
    expect(await sara.findByText('Reported')).toBeInTheDocument();
    expect(sara.queryByRole('button', { name: 'Report' })).not.toBeInTheDocument();
    expect(reviews().helpers.find('rv-1')!.reported).toBe(true);
  });

  it('an agent reads the reviews but cannot reply or report (UI and server)', async () => {
    fakeApi().helpers.setRole('agent');
    renderCompany('/company/reviews');
    const karim = await card('Karim H.');
    expect(karim.queryByRole('button', { name: 'Reply' })).not.toBeInTheDocument();
    expect(karim.queryByRole('button', { name: 'Report' })).not.toBeInTheDocument();
    expect(await send('/reviews/rv-4/reply', 'POST', { text: 'From an agent' })).toBe(403);
    expect(await send('/reviews/rv-4/report', 'POST', {})).toBe(403);
    expect(reviews().helpers.find('rv-4')!.reply).toBeNull();
  });
});
