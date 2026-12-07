import { JOBS, runJob, type JobName } from '../services/jobs.js';

/**
 * `npm run jobs -w backend -- <job | all>` (MW_006 §13.2): runs scheduled jobs once, e.g. from
 * a Render Cron Job while the free web instance sleeps. Jobs are idempotent and leased.
 */
const names = Object.keys(JOBS) as JobName[];
const wanted = process.argv[2] ?? 'all';
const list = wanted === 'all' ? names : names.filter((n) => n === wanted);
if (!list.length) {
  console.error(`jobs: unknown job "${wanted}". One of: all, ${names.join(', ')}`);
  process.exitCode = 1;
} else {
  for (const name of list) console.log(`jobs: ${name} → ${JSON.stringify(await runJob(name))}`);
}
