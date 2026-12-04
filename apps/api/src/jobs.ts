import cron, { ScheduledTask } from 'node-cron';
import { jobOperations, runJob } from './domain';

const schedules: Array<[string, string]> = [
  ['price-updates', '0 */15 * * * *'],
  ['valuation-snapshots', '0 30 23 * * *'],
  ['monthly-sip', '0 5 0 1 * *'],
  ['price-alerts', '0 */5 * * * *'],
  ['pending-orders', '0 */10 * * * *'],
  ['reconciliation', '0 0 2 * * *'],
];

export function startJobs(): ScheduledTask[] {
  return schedules.map(([name, expression]) => cron.schedule(expression, () => {
    const operation = jobOperations[name];
    if (!operation) {
      console.error(`Scheduled job ${name} has no operation`);
      return;
    }
    void runJob(name, operation).catch((error: unknown) => {
      console.error(`Scheduled job ${name} failed:`, error);
    });
  }));
}
