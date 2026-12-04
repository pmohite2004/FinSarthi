import './config';
import { createServer } from 'node:http';
import mongoose from 'mongoose';
import { createApp } from './app';
import { getJwtSecret } from './auth';
import { mongoUri } from './config';
import { startJobs } from './jobs';

async function start() {
  getJwtSecret();
  const uri = mongoUri();
  await mongoose.connect(uri);

  const app = createApp();
  const server = createServer(app);
  const tasks = startJobs();
  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, () => console.log(`FinSarthi API listening on http://localhost:${port}/api`));

  const shutdown = () => {
    for (const task of tasks) task.stop();
    server.close(() => {
      void mongoose.disconnect().finally(() => process.exit(0));
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

void start().catch((error: unknown) => {
  console.error('FinSarthi API failed to start:', error);
  process.exitCode = 1;
});
