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
    let inserted: Row[] | null = null;
    let removing = false;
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
      if (inserted) return { data: inserted.map((r) => ({ ...r })), error: null };
      if (removing) {
        const keep = (tables[table] ??= []).filter((row) => !filters.every((f) => f(row)));
        const gone = tables[table]!.length - keep.length;
        tables[table] = keep;
        return { data: null, error: null, count: gone };
      }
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
      // MW_006: insert / upsert (by the given conflict columns, default "id") / delete
      insert: (values: Row | Row[]) => {
        const list = (Array.isArray(values) ? values : [values]).map((v) => ({
          id: v.id ?? `${table}-${(tables[table] ??= []).length + 1}`,
          ...v,
        }));
        (tables[table] ??= []).push(...list);
        inserted = list;
        return builder;
      },
      upsert: (values: Row | Row[], options?: { onConflict?: string }) => {
        const keys = (options?.onConflict ?? 'id').split(',');
        const list = Array.isArray(values) ? values : [values];
        for (const v of list) {
          const found = (tables[table] ??= []).find((row) => keys.every((k) => row[k] === v[k]));
          if (found) Object.assign(found, v);
          else tables[table]!.push({ ...v });
        }
        inserted = list;
        return builder;
      },
      delete: () => ((removing = true), builder),
      neq: (column: string, value: unknown) => (filters.push((r) => r[column] !== value), builder),
      lt: (column: string, value: unknown) => (
        filters.push((r) => String(r[column]) < String(value)),
        builder
      ),
      gt: (column: string, value: unknown) => (
        filters.push((r) => String(r[column]) > String(value)),
        builder
      ),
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
      const handler = rpcs[name] ?? builtins[name];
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

  /**
   * MW_006 defaults: the membership read every company endpoint makes. A company user without
   * a company_members row is the owner of its own company (like the migration's backfill).
   */
  const builtins: Record<string, RpcHandler> = {
    member_context: ({ p_user }) => {
      const member = (tables.company_members ?? []).find((m) => m.user_id === p_user);
      const companyId = member?.company_id ?? p_user;
      const company = (tables.companies ?? []).find((c) => c.id === companyId);
      if (!company) return [];
      const app = (tables.company_applications ?? []).find((a) => a.company_id === companyId);
      return [
        {
          company_id: companyId,
          role: member?.role ?? 'owner',
          member_status: member?.status ?? 'active',
          company_status: app?.status ?? null,
          deactivated: Boolean(company.deactivated_at),
          offer_submission: company.offer_submission ?? 'allowed',
          suspension_reason: company.suspension_reason ?? null,
        },
      ];
    },
  };

  const db = {
    from,
    rpc,
    auth: {
      // MW_006: the Admin API calls the services make (invitations, members)
      admin: {
        createUser: async (attrs: { email: string }) => {
          const id = `00000000-0000-4000-8000-${String(Object.keys(users).length + 100).padStart(12, '0')}`;
          calls.push({ name: 'auth.createUser', args: attrs as unknown as Row });
          return { data: { user: { id, email: attrs.email } }, error: null };
        },
        updateUserById: async (id: string, attrs: Row) => {
          calls.push({ name: 'auth.updateUserById', args: { id, ...attrs } });
          return { data: { user: { id } }, error: null };
        },
        deleteUser: async (id: string) => {
          calls.push({ name: 'auth.deleteUser', args: { id } });
          return { data: null, error: null };
        },
      },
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
