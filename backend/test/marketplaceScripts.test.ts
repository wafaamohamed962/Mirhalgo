import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeDb } from './fakeDb.js';

/* MW_005 A5: approve-company CLI, the demo client seed, the 7-day completion in the cleanup. */

const fake = createFakeDb();
vi.mock('../src/lib/supabase.js', () => ({ db: fake.db }));
vi.spyOn(console, 'log').mockImplementation(() => {});

type Profile = { id: string; email: string; role: string; email_verified_at: string | null };
const users = {
  byEmail: null as Profile | null,
  byPhone: null as Profile | null,
  create: vi.fn(async (_input: Record<string, unknown>) => ({
    ok: true as const,
    userId: 'new-client',
  })),
  confirm: vi.fn(async (_id: string) => undefined),
  setPassword: vi.fn(async (_id: string, _password: string) => undefined),
  delete: vi.fn(async (_id: string) => undefined),
  grant: vi.fn(async (_id: string) => 5),
  removeFiles: vi.fn(async (_files: unknown[]) => true),
};
vi.mock('../src/services/users.js', () => ({
  findProfileByEmail: async () => users.byEmail,
  findProfileByPhone: async () => users.byPhone,
  createCustomer: (input: Record<string, unknown>) => users.create(input),
  confirmEmail: (id: string) => users.confirm(id),
  setPassword: (id: string, password: string) => users.setPassword(id, password),
  deleteUser: (id: string) => users.delete(id),
}));
vi.mock('../src/services/balance.js', () => ({
  grantInitialBalance: (id: string) => users.grant(id),
}));
vi.mock('../src/services/storage.js', () => ({
  removeFiles: (files: unknown[]) => users.removeFiles(files),
}));

const { parseApproveInput, runApprove } = await import('../src/services/approveCompany.js');
const { parseCustomerSeedInput, runCustomerSeed } = await import('../src/services/demoCustomer.js');
const { completeOverdueOrders } = await import('../src/services/cleanup.js');

const PASSWORD = 'Demo!Client2026';

beforeEach(() => {
  fake.reset();
  users.byEmail = null;
  users.byPhone = null;
  vi.clearAllMocks();
});

describe('approve-company', () => {
  it('parses: one email, approve by default, --suspend / --allow, dry run unless --yes', () => {
    expect(parseApproveInput(['Co@Example.com'], 'development')).toEqual({
      email: 'co@example.com',
      action: 'approve',
      write: false,
    });
    expect(
      parseApproveInput(['co@example.com', '--suspend', '--yes'], 'development'),
    ).toMatchObject({
      action: 'suspend',
      write: true,
    });
    expect(() => parseApproveInput([], 'development')).toThrow(/usage/);
    expect(() => parseApproveInput(['nope'], 'development')).toThrow(/not valid/);
    expect(() => parseApproveInput(['a@b.co', '--suspend', '--allow'], 'development')).toThrow(
      /either/,
    );
    expect(() => parseApproveInput(['a@b.co', '--force'], 'development')).toThrow(/unknown option/);
    expect(() => parseApproveInput(['a@b.co', '--yes'], 'production')).toThrow(/production/);
    expect(parseApproveInput(['a@b.co', '--allow-production'], 'production').action).toBe(
      'approve',
    );
  });

  it('dry run never reads the database', async () => {
    const lines = await runApprove(
      { email: 'co@example.com', action: 'approve', write: false },
      'ref',
    );
    expect(lines.join('\n')).toMatch(/dry run/);
    expect(lines.join('\n')).not.toContain('co@example.com');
    expect(fake.calls).toEqual([]);
  });

  it('approves pending_review / changes_requested through the transition function (actor admin)', async () => {
    users.byEmail = { id: 'co', email: 'co@example.com', role: 'company', email_verified_at: 'x' };
    fake.tables.company_applications = [
      { id: 'app', company_id: 'co', status: 'changes_requested' },
    ];
    fake.rpcs.transition_application_status = (args) => args.p_to;
    const lines = await runApprove(
      { email: 'co@example.com', action: 'approve', write: true },
      'ref',
    );
    expect(fake.calls.map((c) => [c.args.p_to, c.args.p_actor_type])).toEqual([
      ['pending_review', 'admin'],
      ['approved', 'admin'],
    ]);
    expect(lines.at(-1)).toMatch(/approved \(was changes_requested\)/);
  });

  it('refuses a customer, an unverified or rejected application', async () => {
    users.byEmail = { id: 'c', email: 'c@example.com', role: 'customer', email_verified_at: 'x' };
    await expect(
      runApprove({ email: 'c@example.com', action: 'approve', write: true }, 'r'),
    ).rejects.toThrow(/not a company/);
    users.byEmail = { id: 'co', email: 'co@example.com', role: 'company', email_verified_at: null };
    for (const status of ['pending_verification', 'rejected']) {
      fake.tables.company_applications = [{ id: 'app', company_id: 'co', status }];
      await expect(
        runApprove({ email: 'co@example.com', action: 'approve', write: true }, 'r'),
      ).rejects.toThrow(/cannot be approved/);
    }
  });

  it('--suspend / --allow switch offer submission only', async () => {
    users.byEmail = { id: 'co', email: 'co@example.com', role: 'company', email_verified_at: 'x' };
    fake.tables.companies = [{ id: 'co', offer_submission: 'allowed' }];
    await runApprove({ email: 'co@example.com', action: 'suspend', write: true }, 'r');
    expect(fake.tables.companies[0]!.offer_submission).toBe('suspended');
    await runApprove({ email: 'co@example.com', action: 'allow', write: true }, 'r');
    expect(fake.tables.companies[0]!.offer_submission).toBe('allowed');
  });
});

describe('demo client seed', () => {
  const env = { DEMO_CUSTOMER_PASSWORD: PASSWORD };

  it('without DEMO_CUSTOMER_PASSWORD the client is skipped (the companies still seed)', async () => {
    const input = parseCustomerSeedInput(['--yes'], {});
    expect(await runCustomerSeed(input)).toEqual([
      'DEMO_CUSTOMER_PASSWORD is not set (backend/.env): the demo client was skipped.',
    ]);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('a DEMO_CUSTOMER_PASSWORD must meet the policy (not to remove); never prints it', () => {
    expect(() => parseCustomerSeedInput(['--yes'], { DEMO_CUSTOMER_PASSWORD: 'abc' })).toThrow(
      /policy/,
    );
    expect(() => parseCustomerSeedInput(['--yes'], { DEMO_CUSTOMER_PASSWORD: 'abc' })).not.toThrow(
      /abc/,
    );
    expect(parseCustomerSeedInput(['--remove'], {}).action).toBe('remove');
    expect(parseCustomerSeedInput([], env)).toMatchObject({
      email: 'demo.customer@mirhalgo.com',
      write: false,
    });
  });

  it('new: created like a sign-up, verified, 5 requests', async () => {
    const lines = await runCustomerSeed(parseCustomerSeedInput(['--yes'], env));
    expect(users.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'demo.customer@mirhalgo.com', password: PASSWORD }),
    );
    expect(users.confirm).toHaveBeenCalledWith('new-client');
    expect(users.grant).toHaveBeenCalledWith('new-client');
    expect(lines.join('\n')).not.toContain(PASSWORD);
    expect(lines.join('\n')).not.toContain('demo.customer@');
  });

  it('a failure after the account exists removes it', async () => {
    users.grant.mockRejectedValueOnce(new Error('db down'));
    await expect(runCustomerSeed(parseCustomerSeedInput(['--yes'], env))).rejects.toThrow(
      'db down',
    );
    expect(users.delete).toHaveBeenCalledWith('new-client');
  });

  it('never touches a company on that email; a taken phone stops before creating', async () => {
    users.byEmail = {
      id: 'co',
      email: 'demo.customer@mirhalgo.com',
      role: 'company',
      email_verified_at: 'x',
    };
    await expect(runCustomerSeed(parseCustomerSeedInput(['--yes'], env))).rejects.toThrow(
      /company account/,
    );
    users.byEmail = null;
    users.byPhone = { id: 'x', email: 'x@y.z', role: 'customer', email_verified_at: 'x' };
    await expect(runCustomerSeed(parseCustomerSeedInput(['--yes'], env))).rejects.toThrow(/phone/);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('--remove deletes the files first, then the account (orders cascade)', async () => {
    users.byEmail = {
      id: 'client',
      email: 'demo.customer@mirhalgo.com',
      role: 'customer',
      email_verified_at: 'x',
    };
    fake.tables.order_uploads = [{ customer_id: 'client', storage_path: 'client/a.pdf' }];
    await runCustomerSeed(parseCustomerSeedInput(['--remove', '--yes'], {}));
    expect(users.removeFiles).toHaveBeenCalledWith([
      { bucket: 'order-attachments', path: 'client/a.pdf' },
    ]);
    expect(users.delete).toHaveBeenCalledWith('client');
  });
});

describe('7-day completion (cleanup)', () => {
  it('calls complete_overdue_orders and returns the count', async () => {
    fake.rpcs.complete_overdue_orders = () => 2;
    expect(await completeOverdueOrders()).toBe(2);
    expect(fake.calls).toEqual([{ name: 'complete_overdue_orders', args: {} }]);
  });
});
