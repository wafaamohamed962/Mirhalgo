import { config } from '../config.js';
import { parseCliInput, runCli, type CliCommand } from '../services/adminCli.js';
import { SeedError } from '../services/demoCompany.js';

/**
 * MW_006 protected scripts (see services/adminCli.ts):
 * `npm run approve-change | approve-document | ticket-reply | record-payment -w backend -- …`
 * The command name is the first argument (set by the npm script). Dry run without --yes.
 */
const projectRef = new URL(config.SUPABASE_URL).hostname.split('.')[0] ?? 'unknown';
const [kind, ...argv] = process.argv.slice(2);

try {
  const input = parseCliInput(kind as CliCommand['kind'], argv, config.NODE_ENV);
  for (const line of await runCli(input, projectRef)) console.log(`${kind}: ${line}`);
} catch (error) {
  if (!(error instanceof SeedError)) throw error;
  console.error(`${kind}: ${error.message}`);
  process.exitCode = 1;
}
