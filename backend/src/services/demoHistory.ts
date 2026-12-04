import { cairoDatePlus, orderSchema, type UserRole, type Order } from '@mirhalgo/shared';
import { maskEmail } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import { DEMO_COMPANIES, DEMO_DEFAULTS, SeedError } from './demoCompany.js';
import { DEMO_CUSTOMER_DEFAULTS } from './demoCustomer.js';
import { mapRpcError } from './marketplace.js';
import { submitOrder } from './orders.js';
import { findProfileByEmail } from './users.js';

/*
 * `npm run seed:demo-history -w backend -- --yes` (MW_006 §15, development / staging only),
 * after `seed:demo-company`. Adds to the demo accounts:
 * - a Manager and an Agent in the demo company (password: DEMO_MEMBER_PASSWORD);
 * - order history through the real database functions: a completed order with a review and
 *   the company's reply, an active shipment with milestones, an open order with a withdrawn
 *   and an expired offer;
 * - a commercial register expiring in 10 days (reminders + banner);
 * - two support tickets (one answered and resolved).
 * Safe to run twice: orders use fixed idempotency keys and each step checks the state first.
 */

export type HistoryInput = { write: boolean; memberPassword: string | null };

export function parseHistoryInput(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  nodeEnv: string,
): HistoryInput {
  const unknown = argv.filter((a) => !['--yes', '--allow-production'].includes(a));
  if (unknown.length) throw new SeedError(`unknown option(s): ${unknown.join(' ')}`);
  if (nodeEnv === 'production' && !argv.includes('--allow-production')) {
    throw new SeedError('refusing to run with NODE_ENV=production without --allow-production.');
  }
  return {
    write: argv.includes('--yes'),
    memberPassword: env.DEMO_MEMBER_PASSWORD?.trim() || null,
  };
}

const MEMBERS = [
  {
    key: 'manager',
    email: 'demo.manager@mirhalgo.com',
    phone: '+201000000011',
    first: 'Mona',
    last: 'Hassan',
    role: 'manager',
  },
  {
    key: 'agent',
    email: 'demo.agent@mirhalgo.com',
    phone: '+201000000012',
    first: 'Karim',
    last: 'Saeed',
    role: 'agent',
  },
] as const;

const KEYS = {
  completed: '6d6f0001-0000-4000-8000-000000000001',
  active: '6d6f0001-0000-4000-8000-000000000002',
  open: '6d6f0001-0000-4000-8000-000000000003',
};

/** A sea FCL import with customs: matched to demo companies 1 and 2. */
function demoOrder(note: string): Order {
  return orderSchema.parse({
    service: 'international',
    formVersion: 'international@1',
    contact: {
      fullName: 'Demo Customer',
      phone: DEMO_CUSTOMER_DEFAULTS.phone,
      whatsappSameAsPhone: true,
      clientType: 'individual',
    },
    operation: { operationType: 'import', serviceScope: 'shipping_customs' },
    shipment: {
      mode: 'sea',
      seaType: 'fcl',
      origin: { country: 'CN', port: { id: 'CN-SHANGHAI' } },
      destination: { country: 'EG', port: { id: 'EG-ALEXANDRIA' } },
      clearanceLocation: 'destination',
      cargo: {
        kind: 'containers',
        groups: [{ containerType: '40_high_cube', count: 1, description: note }],
        hazardous: false,
      },
    },
    services: { availableDocuments: ['tax_card'], executionDocuments: 'client', incoterm: 'FOB' },
    readyDate: cairoDatePlus(5),
    confirmAccuracy: true,
  });
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name as never, args as never);
  if (error) throw mapRpcError(error);
  return data as T;
}

async function ensureMember(companyId: string, m: (typeof MEMBERS)[number], password: string) {
  const existing = await findProfileByEmail(m.email);
  if (existing) return existing.id;
  const created = await db.auth.admin.createUser({
    email: m.email,
    password,
    email_confirm: true,
    app_metadata: { role: 'company' satisfies UserRole },
  });
  if (created.error) throw created.error;
  const id = created.data.user.id;
  const profile = await db.from('profiles').insert({
    id,
    email: m.email,
    role: 'company',
    first_name: m.first,
    last_name: m.last,
    gender: m.key === 'manager' ? 'female' : 'male',
    phone: m.phone,
    email_verified_at: new Date().toISOString(),
  });
  if (profile.error) throw profile.error;
  const member = await db
    .from('company_members')
    .insert({ user_id: id, company_id: companyId, role: m.role, invited_by: companyId });
  if (member.error) throw member.error;
  return id;
}

const offerArgs = (
  company: string,
  member: string,
  reference: string,
  egp: number,
  validDays = 7,
) => ({
  p_company: company,
  p_member: member,
  p_reference: reference,
  p_template: 'sea',
  p_details: { transitDays: 30, freeDays: 14 },
  p_foreign_minor: null,
  p_foreign_currency: null,
  p_egp_minor: egp * 100,
  p_valid_until: cairoDatePlus(validDays),
  p_terms: { included: ['port_charges'], excluded: ['customs_duties'] },
});

export async function runHistorySeed(input: HistoryInput, projectRef: string): Promise<string[]> {
  const lines = [`target Supabase project: ${projectRef}`];
  if (!input.memberPassword) {
    throw new SeedError(
      'set DEMO_MEMBER_PASSWORD (the Manager and Agent password) in backend/.env.',
    );
  }
  if (!input.write) return [...lines, 'dry run: nothing read or written; add --yes.'];

  const email1 = process.env.DEMO_COMPANY_EMAIL?.trim() || DEMO_DEFAULTS.email;
  const email2 = DEMO_COMPANIES[1]!.defaults.email;
  const customerEmail = process.env.DEMO_CUSTOMER_EMAIL?.trim() || DEMO_CUSTOMER_DEFAULTS.email;
  const [c1, c2, customer] = await Promise.all([
    findProfileByEmail(email1),
    findProfileByEmail(email2),
    findProfileByEmail(customerEmail),
  ]);
  if (!c1 || !c2 || !customer) {
    throw new SeedError(
      'run `npm run seed:demo-company -w backend -- --yes` first (companies + client).',
    );
  }

  const manager = await ensureMember(c1.id, MEMBERS[0], input.memberPassword);
  const agent = await ensureMember(c1.id, MEMBERS[1], input.memberPassword);
  lines.push(
    `members: ${maskEmail(MEMBERS[0].email)} (manager), ${maskEmail(MEMBERS[1].email)} (agent)`,
  );

  await call('grant_balance', {
    p_customer_id: customer.id,
    p_amount: 3,
    p_reason: 'demo_seed',
    p_unique_key: 'demo-history-v1',
  });
  const user = {
    id: customer.id,
    email: customerEmail,
    role: 'customer' as const,
    emailVerified: true,
  };
  const submit = async (key: string, note: string) =>
    (await submitOrder(user, demoOrder(note), key)).result.reference;
  const statusOf = async (reference: string) =>
    (await db.from('orders').select('status').eq('reference', reference).single()).data?.status;

  // 1. completed + reviewed
  const done = await submit(KEYS.completed, 'Ceramic tiles');
  if ((await statusOf(done)) !== 'completed') {
    const win = await call<string>('submit_offer', offerArgs(c1.id, manager, done, 42_000));
    await call('submit_offer', offerArgs(c2.id, c2.id, done, 45_500));
    await call('accept_offer', { p_customer: customer.id, p_reference: done, p_offer: win });
    for (const milestone of ['booking_confirmed', 'cargo_received', 'departed_origin']) {
      await call('add_shipment_update', {
        p_company: c1.id,
        p_member: agent,
        p_reference: done,
        p_milestone: milestone,
        p_note: null,
        p_visible: true,
        p_tracking: 'MSKU1234567',
        p_file: null,
      });
    }
    await call('mark_delivered', { p_company: c1.id, p_member: manager, p_offer: win });
    await call('confirm_receipt', { p_customer: customer.id, p_reference: done });
    const review = await call<string>('submit_review', {
      p_customer: customer.id,
      p_reference: done,
      p_overall: 5,
      p_communication: 5,
      p_punctuality: 4,
      p_value: 5,
      p_comment: 'Fast and clear communication.',
    });
    await call('reply_review', {
      p_company: c1.id,
      p_member: manager,
      p_review: review,
      p_text: 'Thank you for your trust.',
    });
  }
  lines.push(`completed order with a review: ${done}`);

  // 2. active shipment with milestones (one internal)
  const active = await submit(KEYS.active, 'Furniture');
  if ((await statusOf(active)) !== 'in_progress') {
    const win = await call<string>('submit_offer', offerArgs(c1.id, agent, active, 38_000));
    await call('accept_offer', { p_customer: customer.id, p_reference: active, p_offer: win });
    await call('add_shipment_update', {
      p_company: c1.id,
      p_member: agent,
      p_reference: active,
      p_milestone: 'booking_confirmed',
      p_note: 'Space confirmed on the next vessel.',
      p_visible: true,
      p_tracking: null,
      p_file: null,
    });
    await call('add_shipment_update', {
      p_company: c1.id,
      p_member: agent,
      p_reference: active,
      p_milestone: 'cargo_received',
      p_note: 'Internal: waiting for the packing list.',
      p_visible: false,
      p_tracking: null,
      p_file: null,
    });
  }
  lines.push(`active shipment: ${active}`);

  // 3. open order: a withdrawn offer (company 1) and an expired one (company 2)
  const open = await submit(KEYS.open, 'Machine parts');
  const offers =
    (
      await db
        .from('offers')
        .select('id, status')
        .eq(
          'order_id',
          (await db.from('orders').select('id').eq('reference', open).single()).data!.id,
        )
    ).data ?? [];
  if (!offers.length) {
    const withdrawn = await call<string>('submit_offer', offerArgs(c1.id, manager, open, 30_000));
    await call('withdraw_offer', {
      p_company: c1.id,
      p_member: manager,
      p_offer: withdrawn,
      p_reason: 'Rates changed.',
    });
    const old = await call<string>('submit_offer', offerArgs(c2.id, c2.id, open, 31_000, 0));
    // seed only: move the validity into the past so the 15-minute job expires it
    await db
      .from('offers')
      .update({ valid_until: cairoDatePlus(-1) } as never)
      .eq('id', old);
    await call('expire_offers', {});
  }
  lines.push(`open order with a withdrawn and an expired offer: ${open}`);

  // a commercial register expiring in 10 days
  await db
    .from('company_documents')
    .update({ expires_at: cairoDatePlus(10), reminders_sent: [] })
    .eq('company_id', c1.id)
    .eq('type', 'commercial_register')
    .eq('status', 'approved');
  lines.push('commercial register of the demo company: expires in 10 days');

  // support tickets
  const { count } = await db
    .from('support_tickets')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', c1.id);
  if (!count) {
    await call('create_support_ticket', {
      p_company: c1.id,
      p_member: manager,
      p_category: 'technical',
      p_subject: 'Cannot upload a B/L',
      p_order: active,
      p_body: 'The upload stops at 90% for a 9 MB PDF.',
      p_file: null,
    });
    const answered = await call<string>('create_support_ticket', {
      p_company: c1.id,
      p_member: c1.id,
      p_category: 'billing',
      p_subject: 'Invoices',
      p_order: null,
      p_body: 'When will invoices be available?',
      p_file: null,
    });
    await call('add_support_message', {
      p_ticket: answered,
      p_author_type: 'support',
      p_author: null,
      p_body: 'Invoices will appear in Settings → Billing once payments start.',
      p_file: null,
      p_status: 'resolved',
    });
  }
  lines.push('support tickets: one open, one answered and resolved');
  return lines;
}
