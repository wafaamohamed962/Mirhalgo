import { setupWorker } from 'msw/browser';
import { createMockDb } from './db';
import { createHandlers } from './handlers';

/**
 * Starts the MSW service worker (VITE_USE_MOCKS=true, decision 17) for the parts of the
 * customer portal without a real API yet (in memory). The company portal has no mocks since
 * MW_006. Requests without a mock (auth, GET /me, orders, companies, notifications, Supabase)
 * pass through to the real API.
 */
export function startMocks() {
  return setupWorker(...createHandlers(createMockDb())).start({
    onUnhandledFrame: 'bypass',
    quiet: true,
  });
}
