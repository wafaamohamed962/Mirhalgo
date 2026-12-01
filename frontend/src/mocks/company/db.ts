import type { OfferSubmissionStatus } from '@mirhalgo/shared';
import { buildFixtures, SELF_DEFAULTS } from './fixtures';

/*
 * Company portal mock state (MW_004 B1), persisted in localStorage PER ACCOUNT. Since MW_005 it
 * only backs the out-of-scope parts (Competitor offers, the settings saves). A fixture change
 * bumps STATE_VERSION, which starts every account again.
 */

const STATE_VERSION = 2;
const KEY_PREFIX = `mirhalgo.companyDemo.v${STATE_VERSION}.`;

/** localStorage, or an in-memory stand-in in tests. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function createCompanyState(now = Date.now()) {
  const data = buildFixtures(now);
  return {
    version: STATE_VERSION,
    settings: {
      /** null → the login email (known only from the session). */
      contactEmail: null as string | null,
      contactPhone: SELF_DEFAULTS.contactPhone,
      hideOffers: SELF_DEFAULTS.hideOffers,
      offerSubmission: SELF_DEFAULTS.offerSubmission as OfferSubmissionStatus,
    },
    orders: data.orders,
    offers: data.offers,
    inquiries: data.inquiries,
    /** Counters: ids are never derived from list lengths (spec B5). */
    seq: { offer: data.offerSeq, inquiry: data.inquirySeq },
  };
}

export type CompanyState = ReturnType<typeof createCompanyState>;

/**
 * One state per account (the user id from the session), loaded on first use and saved after
 * every change.
 */
export function createCompanyStore(storage: KeyValueStorage = window.localStorage) {
  const cache = new Map<string, CompanyState>();
  const key = (accountId: string) => KEY_PREFIX + accountId;

  const load = (accountId: string): CompanyState => {
    const cached = cache.get(accountId);
    if (cached) return cached;
    let state: CompanyState | null = null;
    try {
      const raw = storage.getItem(key(accountId));
      const parsed = raw ? (JSON.parse(raw) as CompanyState) : null;
      state = parsed?.version === STATE_VERSION ? parsed : null;
    } catch {
      state = null; // unreadable → start again
    }
    state ??= createCompanyState();
    cache.set(accountId, state);
    storage.setItem(key(accountId), JSON.stringify(state));
    return state;
  };

  return {
    load,
    save(accountId: string) {
      const state = cache.get(accountId);
      if (state) storage.setItem(key(accountId), JSON.stringify(state));
    },
  };
}

export type CompanyStore = ReturnType<typeof createCompanyStore>;
