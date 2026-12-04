import cors from 'cors';
import express from 'express';
import { apiRouter, authRouter } from './routes';
import { errorHandler } from './http';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173' }));
  app.use(express.json({ limit: '100kb', strict: true }));
  app.use('/api/auth', authRouter);
  app.use('/api', apiRouter);
  app.use((_request, response) => response.status(404).json({ message: 'Route not found' }));
  app.use(errorHandler);
  return app;
}
