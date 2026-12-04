import { resolve } from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: resolve(__dirname, '../../../.env') });

export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be configured`);
  return value;
}

export function mongoUri(): string {
  return process.env.MONGODB_URI ?? 'mongodb://localhost:27017/finsarthi?replicaSet=rs0';
}
