import { createApp } from './app.js';
import { config } from './config.js';
import { startCleanupSchedule } from './services/cleanup.js';
import { startJobs } from './services/jobs.js';
import { verifyMailTransport } from './services/mail/index.js';

createApp().listen(config.PORT, () => {
  console.log(`MirhalGo API listening on http://localhost:${config.PORT}`);
  verifyMailTransport();
  startCleanupSchedule(); // orphan uploads, old drafts, unverified companies (hourly)
  if (config.JOBS_ENABLED) startJobs(); // MW_006: offers expiry, outbox, documents, summaries
});
