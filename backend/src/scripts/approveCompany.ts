import { config } from '../config.js';
import { parseApproveInput, runApprove } from '../services/approveCompany.js';
import { SeedError } from '../services/demoCompany.js';

/**
 * `npm run approve-company -w backend -- <email> [--suspend | --allow] [--yes]`
 * Approves a company application (or suspends / allows its offers). Dry run without --yes.
 */
const projectRef = new URL(config.SUPABASE_URL).hostname.split('.')[0] ?? 'unknown';

try {
  const input = parseApproveInput(process.argv.slice(2), config.NODE_ENV);
  for (const line of await runApprove(input, projectRef)) console.log(`approve-company: ${line}`);
} catch (error) {
  if (!(error instanceof SeedError)) throw error;
  console.error(`approve-company: ${error.message}`);
  process.exitCode = 1;
}
