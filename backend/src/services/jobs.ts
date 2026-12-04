import { logEvent } from '../lib/logger.js';
import { db } from '../lib/supabase.js';
import { runScheduledCleanup } from './cleanup.js';
import { runOutbox } from './outbox.js';

/*
 * MW_006 §13.2: scheduled jobs. Every job is idempotent and safe to run twice (the SQL uses
 * status checks, row locks with SKIP LOCKED and dedupe keys), and a DB lease keeps two API
 * instances from running the same job at once. They run inside the API (JOBS_ENABLED) and on
 * demand with `npm run jobs -w backend -- <job>` (e.g. a Render Cron Job while the free
 * instance sleeps).
 *
 * expire-offers        every 15 minutes
 * complete-orders      hourly (existing cleanup: 7-day auto completion, orphans, drafts)
 * documents            daily (expiry reminders + auto-suspension)
 * outbox               every minute
 * daily-summary        daily at 9:00 Cairo
 * invitations          daily (expired invitations; orphan uploads run with the cleanup)
 */

const MINUTE = 60_000;

export const JOBS = {
  'expire-offers': async () => ({ expired: await rpcCount('expire_offers') }),
  'complete-orders': async () => {
    await runScheduledCleanup();
    return { ok: true };
  },
  documents: async () => {
    const { data, error } = await db.rpc('document_expiry_job', {});
    if (error) throw error;
    return data;
  },
  outbox: async () => runOutbox(),
  'daily-summary': async () => ({ queued: await rpcCount('queue_daily_summaries') }),
  invitations: async () => ({ expired: await rpcCount('expire_invitations') }),
} as const;
export type JobName = keyof typeof JOBS;

async function rpcCount(name: 'expire_offers' | 'queue_daily_summaries' | 'expire_invitations') {
  const { data, error } = await db.rpc(name, {});
  if (error) throw error;
  return data as number;
}

/** Runs one job under its lease (skipped when another instance holds it). Never throws. */
export async function runJob(name: JobName, leaseSeconds = 55): Promise<unknown> {
  try {
    const { data: claimed, error } = await db.rpc('claim_job_lease', {
      p_name: `mw006:${name}`,
      p_seconds: leaseSeconds,
    });
    if (error) throw error;
    if (!claimed) return null;
    const result = await JOBS[name]();
    logEvent('job_run', undefined, { reason: `${name} ${JSON.stringify(result)}` });
    return result;
  } catch (error) {
    console.error(`job ${name}: ${(error as Error).message}`);
    return null;
  }
}

/** The hour and minute in Cairo, for the daily jobs. */
function cairoClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { hour: get('hour'), minute: get('minute') };
}

/** Starts every timer. Timers never keep the process alive. */
export function startJobs() {
  const every = (ms: number, job: JobName, lease: number) =>
    setInterval(() => void runJob(job, lease), ms).unref();
  every(MINUTE, 'outbox', 55);
  every(15 * MINUTE, 'expire-offers', 14 * 60);
  // the daily jobs: checked every minute, run once a day by their lease (23 hours)
  setInterval(() => {
    const { hour, minute } = cairoClock();
    if (hour === 9 && minute < 5) void runJob('daily-summary', 23 * 3600);
    if (hour === 3 && minute < 5) {
      void runJob('documents', 23 * 3600);
      void runJob('invitations', 23 * 3600);
    }
  }, MINUTE).unref();
  setTimeout(() => void runJob('expire-offers', 14 * 60), 30_000).unref();
}
