import { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, ZodType } from 'zod';

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}

export function asyncRoute(
  handler: (request: Request, response: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (request, response, next) => {
    void handler(request, response, next).catch(next);
  };
}

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  return schema.parse(body);
}

export function errorHandler(error: unknown, _request: Request, response: Response, _next: NextFunction): void {
  if (error instanceof ZodError) {
    response.status(400).json({ message: 'Invalid request', errors: error.issues });
    return;
  }
  if (error instanceof HttpError) {
    response.status(error.status).json({ message: error.message });
    return;
  }
  if (isMongoError(error, 11000)) {
    response.status(409).json({ message: 'A record with the same unique value already exists' });
    return;
  }
  if (isMongoCastError(error)) {
    response.status(400).json({ message: 'Invalid identifier or value' });
    return;
  }
  if (isMalformedJson(error)) {
    response.status(400).json({ message: 'Request body contains invalid JSON' });
    return;
  }
  console.error('Unhandled API error:', error);
  response.status(500).json({ message: 'Internal server error' });
}

function isMongoError(error: unknown, code: number): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function isMongoCastError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'CastError';
}

function isMalformedJson(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'type' in error
    && error.type === 'entity.parse.failed';
}
