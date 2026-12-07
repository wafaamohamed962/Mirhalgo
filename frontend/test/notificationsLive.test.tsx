import type { ReactNode } from 'react';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

/*
 * MW_006 §9.1 + pre-push review S1: a Realtime notification refreshes the notification queries,
 * the company portal and the client's orders at once (the order timeline must not wait for the
 * 30-second poll).
 */

const realtime = vi.hoisted(() => ({
  onInsert: null as null | (() => void),
  filter: '',
  removed: false,
}));

vi.mock('../src/lib/supabase', () => {
  const channel = {
    on: (_event: string, opts: { filter: string }, callback: () => void) => {
      realtime.filter = opts.filter;
      realtime.onInsert = callback;
      return channel;
    },
    subscribe: () => channel,
  };
  return {
    supabase: {
      channel: () => channel,
      removeChannel: () => {
        realtime.removed = true;
      },
    },
  };
});

const { AuthContext } = await import('../src/features/auth/authContext');
const { useNotificationsLive } = await import('../src/features/notifications/useNotifications');

function Live() {
  useNotificationsLive();
  return null;
}

describe('useNotificationsLive', () => {
  it('a new notification invalidates notifications, company and client orders', async () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const auth = { session: { user: { id: 'client-1' } } } as unknown as Parameters<
      typeof AuthContext.Provider
    >[0]['value'];
    const wrap = (children: ReactNode) => (
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
      </QueryClientProvider>
    );
    const { unmount } = render(wrap(<Live />));

    await waitFor(() => expect(realtime.onInsert).not.toBeNull());
    expect(realtime.filter).toBe('recipient_id=eq.client-1');
    realtime.onInsert!();

    const roots = spy.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
    expect(roots).toEqual(expect.arrayContaining(['notifications', 'company', 'orders']));

    unmount();
    expect(realtime.removed).toBe(true);
  });
});
