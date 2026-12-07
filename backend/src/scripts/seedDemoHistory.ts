import { config } from '../config.js';
import { SeedError } from '../services/demoCompany.js';
import { parseHistoryInput, runHistorySeed } from '../services/demoHistory.js';

/**
 * `npm run seed:demo-history -w backend -- --yes` (MW_006 §15). Development / staging only,
 * after seed:demo-company. DEMO_MEMBER_PASSWORD is never printed.
 */
const projectRef = new URL(config.SUPABASE_URL).hostname.split('.')[0] ?? 'unknown';

try {
  const input = parseHistoryInput(process.argv.slice(2), process.env, config.NODE_ENV);
  for (const line of await runHistorySeed(input, projectRef))
    console.log(`seed:demo-history: ${line}`);
} catch (error) {
  if (!(error instanceof SeedError)) throw error;
  console.error(`seed:demo-history: ${error.message}`);
  process.exitCode = 1;
}
