import { passwordSchema, phoneSchema } from '@mirhalgo/shared';
import demo from '../seed/demoCompany.json' with { type: 'json' };
import { maskEmail } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import { grantInitialBalance } from './balance.js';
import { SeedError } from './demoCompany.js';
import { ORDER_BUCKET } from './orderUploads.js';
import { removeFiles } from './storage.js';
import {
  confirmEmail,
  createCustomer,
  deleteUser,
  findProfileByEmail,
  findProfileByPhone,
  setPassword,
} from './users.js';

/*
 * The demo client account (MW_005 spec §9): a verified customer with the usual 5 requests,
 * created with the same code as a real sign-up (createCustomer → confirmEmail → initial
 * grant). The password comes from DEMO_CUSTOMER_PASSWORD and is never printed.
 */

export const DEMO_CUSTOMER_DEFAULTS = {
  email: 'demo.customer@mirhalgo.com',
  phone: '+201000000010',
} as const;

export type CustomerSeedInput = {
  action: 'seed' | 'remove';
  write: boolean;
  resetPassword: boolean;
  email: string;
  phone: string;
  password: string | null;
};

export function parseCustomerSeedInput(
  argv: readonly string[],
  env: Record<string, string | undefined>,
): CustomerSeedInput {
  const action = argv.includes('--remove') ? 'remove' : 'seed';
  const password = env.DEMO_CUSTOMER_PASSWORD?.length ? env.DEMO_CUSTOMER_PASSWORD : null;
  if (action === 'seed') {
    if (password && !passwordSchema.safeParse(password).success) {
      throw new SeedError('DEMO_CUSTOMER_PASSWORD does not meet the sign-up password policy.');
    }
  }
  const phone = env.DEMO_CUSTOMER_PHONE || DEMO_CUSTOMER_DEFAULTS.phone;
  if (!phoneSchema.safeParse(phone).success)
    throw new SeedError('DEMO_CUSTOMER_PHONE is not valid.');
  return {
    action,
    write: argv.includes('--yes'),
    resetPassword: argv.includes('--reset-password'),
    email: (env.DEMO_CUSTOMER_EMAIL || DEMO_CUSTOMER_DEFAULTS.email).toLowerCase(),
    phone,
    password,
  };
}

async function existingDemoCustomer(email: string) {
  const profile = await findProfileByEmail(email);
  if (profile && profile.role !== 'customer') {
    throw new SeedError(
      `${maskEmail(email)} belongs to a ${profile.role} account: nothing changed.`,
    );
  }
  return profile;
}

/** Seeds (or re-checks) the demo client. Without `write` nothing is read or written. */
export async function runCustomerSeed(input: CustomerSeedInput): Promise<string[]> {
  const who = maskEmail(input.email);
  // optional (an MW_004 setup has only the company password): the companies still seed
  if (input.action === 'seed' && !input.password) {
    return ['DEMO_CUSTOMER_PASSWORD is not set (backend/.env): the demo client was skipped.'];
  }
  if (!input.write) {
    return [
      `dry run: would ${input.action === 'remove' ? 'remove' : 'seed'} the demo client ${who}.`,
    ];
  }
  if (input.action === 'remove') return removeDemoCustomer(input.email);

  const password = input.password ?? '';
  const existing = await existingDemoCustomer(input.email);
  if (existing) {
    const lines = [`${who} already exists (the demo client).`];
    if (!existing.email_verified_at) {
      await confirmEmail(existing.id);
      lines.push('email verified.');
    }
    await grantInitialBalance(existing.id);
    if (input.resetPassword) {
      await setPassword(existing.id, password);
      lines.push('password reset from DEMO_CUSTOMER_PASSWORD.');
    }
    return lines;
  }

  if (await findProfileByPhone(input.phone)) {
    throw new SeedError('the phone is used by another account: set DEMO_CUSTOMER_PHONE.');
  }
  const created = await createCustomer({
    firstName: demo.customer.firstName,
    lastName: demo.customer.lastName,
    gender: 'female',
    email: input.email,
    phone: input.phone,
    password,
  });
  if (!created.ok)
    throw new SeedError('the phone is used by another account: set DEMO_CUSTOMER_PHONE.');
  try {
    await confirmEmail(created.userId);
    await grantInitialBalance(created.userId);
  } catch (error) {
    await deleteUser(created.userId).catch(() => undefined);
    throw error;
  }
  return [`created the demo client ${who}: email verified, 5 requests.`];
}

/** Deletes the demo client with its orders (rows cascade) and its attachment files. */
async function removeDemoCustomer(email: string): Promise<string[]> {
  const profile = await existingDemoCustomer(email);
  if (!profile) return [`${maskEmail(email)} does not exist: nothing to remove.`];
  const { data: uploads, error } = await db
    .from('order_uploads')
    .select('storage_path')
    .eq('customer_id', profile.id);
  if (error) throw error;
  const files = (uploads ?? []).map((u) => ({ bucket: ORDER_BUCKET, path: u.storage_path }));
  if (files.length && !(await removeFiles(files))) {
    throw new SeedError('the order files could not be removed (account kept): run --remove again.');
  }
  await deleteUser(profile.id);
  return [`removed the demo client ${maskEmail(email)} with its orders and files.`];
}
