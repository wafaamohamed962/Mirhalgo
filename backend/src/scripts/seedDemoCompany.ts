import { config } from '../config.js';
import { DEMO_COMPANIES, parseSeedInput, runSeed, SeedError } from '../services/demoCompany.js';
import { parseCustomerSeedInput, runCustomerSeed } from '../services/demoCustomer.js';

/**
 * `npm run seed:demo-company -w backend [-- --yes] [--reset-password] [--remove]`
 * Development / staging only. Seeds the demo accounts (MW_004 + MW_005 spec §9): the three
 * approved demo companies and the demo client. Without --yes: a dry run that touches nothing.
 * Passwords come from DEMO_COMPANY_PASSWORD / DEMO_CUSTOMER_PASSWORD and are never printed.
 * --remove removes the client first (its orders and the offers on them), then the companies.
 */
const projectRef = new URL(config.SUPABASE_URL).hostname.split('.')[0] ?? 'unknown';
const argv = process.argv.slice(2);
const print = (lines: string[]) =>
  lines.forEach((line) => console.log(`seed:demo-company: ${line}`));

try {
  const companies = DEMO_COMPANIES.map((spec) =>
    parseSeedInput(argv, process.env, config.NODE_ENV, spec),
  );
  const customer = parseCustomerSeedInput(argv, process.env);
  if (customer.action === 'remove') print(await runCustomerSeed(customer));
  for (const input of companies) print(await runSeed(input, projectRef));
  if (customer.action === 'seed') print(await runCustomerSeed(customer));
} catch (error) {
  if (!(error instanceof SeedError)) throw error;
  console.error(`seed:demo-company: ${error.message}`);
  process.exitCode = 1;
}
