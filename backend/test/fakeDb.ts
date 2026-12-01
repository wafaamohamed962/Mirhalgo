/*
 * A tiny in-memory stand-in for the supabase-js service client (MW_005 API tests): tables are
 * arrays of rows; select / eq / in / is / order / limit / maybeSingle / update and count work
 * the way the services use them. Marketplace functions are plain handlers (`fake.rpcs`): their
 * SQL is covered by the PGlite checks, these tests cover the API around them.
 */

type Row = Record<string, unknown>;
type RpcHandler = (args: Row) => unknown;

export class RpcFailure extends Error {
  constructor(
    message: string,
    public code = 'P0001',
  ) {
    super(message);
  }
}

export function createFakeDb() {
  const tables: Record<string, Row[]> = {};
  const rpcs: Record<string, RpcHandler> = {};
  const calls: Array<{ name: string; args: Row }> = [];
  const users: Record<string, { id: string; email: string; role: string; verified?: boolean }> = {};

  function from(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    let orderBy: Array<{ column: string; ascending: boolean }> = [];
    let max = Infinity;
    let patch: Row | null = null;
    let head = false;
    let counting = false;

    const matching = () => (tables[table] ??= []).filter((row) => filters.every((f) => f(row)));
    const sorted = () =>
      [...matching()].sort((a, b) => {
        for (const { column, ascending } of orderBy) {
          const x = String(a[column] ?? '');
          const y = String(b[column] ?? '');
          if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
    const run = () => {
      if (patch) {
        const rows = matching();
        rows.forEach((row) => Object.assign(row, patch));
        return { data: rows, error: null };
      }
      const rows = sorted().slice(0, max);
      return head
        ? { data: null, error: null, count: rows.length }
        : {
            data: rows.map((r) => ({ ...r })),
            error: null,
            ...(counting && { count: rows.length }),
          };
    };

    const builder = {
      select: (_columns?: string, options?: { count?: string; head?: boolean }) => {
        head = Boolean(options?.head);
        counting = Boolean(options?.count);
        return builder;
      },
      update: (values: Row) => ((patch = values), builder),
      eq: (column: string, value: unknown) => (filters.push((r) => r[column] === value), builder),
      in: (column: string, values: unknown[]) => (
        filters.push((r) => values.includes(r[column])),
        builder
      ),
      is: (column: string, value: unknown) => (
        filters.push((r) => (r[column] ?? null) === value),
        builder
      ),
      order: (column: string, options?: { ascending?: boolean }) => (
        orderBy.push({ column, ascending: options?.ascending ?? true }),
        builder
      ),
      limit: (n: number) => ((max = n), builder),
      maybeSingle: async () => {
        const { data } = run();
        return { data: (data as Row[] | null)?.[0] ?? null, error: null };
      },
      single: async () => {
        const { data } = run();
        return { data: (data as Row[] | null)?.[0] ?? null, error: null };
      },
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve().then(run).then(resolve, reject),
    };
    orderBy = [];
    return builder;
  }

  function rpc(name: string, args: Row) {
    calls.push({ name, args });
    const exec = async () => {
      const handler = rpcs[name];
      if (!handler) return { data: null, error: { message: `no fake for ${name}` } };
      try {
        return { data: await handler(args), error: null };
      } catch (e) {
        if (e instanceof RpcFailure)
          return { data: null, error: { message: e.message, code: e.code } };
        throw e;
      }
    };
    return {
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        exec().then(resolve, reject),
      single: async () => {
        const r = await exec();
        return { ...r, data: Array.isArray(r.data) ? r.data[0] : r.data };
      },
    };
  }

  const db = {
    from,
    rpc,
    auth: {
      getUser: async (token: string) => {
        const user = users[token];
        return user
          ? {
              data: {
                user: {
                  id: user.id,
                  email: user.email,
                  app_metadata: { role: user.role },
                  email_confirmed_at: user.verified === false ? null : '2026-12-01T00:00:00Z',
                },
              },
              error: null,
            }
          : { data: { user: null }, error: new Error('invalid') };
      },
    },
  };

  return {
    db,
    tables,
    rpcs,
    calls,
    /** Registers a bearer token for a user. */
    user(token: string, user: { id: string; email: string; role: string }) {
      users[token] = user;
    },
    reset() {
      for (const key of Object.keys(tables)) delete tables[key];
      for (const key of Object.keys(rpcs)) delete rpcs[key];
      calls.length = 0;
    },
  };
}
