import { NextFunction, Request, Response } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import { UserModel, UserRole } from './schemas';
import { HttpError } from './http';

declare global {
  namespace Express {
    interface Request {
      user?: { sub: string; email: string; role: UserRole };
    }
  }
}

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be configured with at least 32 characters');
  }
  return secret;
}

export async function authenticate(request: Request, _response: Response, next: NextFunction): Promise<void> {
  try {
    const token = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) throw new HttpError(401, 'Login required');
    let payload: JwtPayload;
    try {
      const verified = jwt.verify(token, getJwtSecret());
      if (typeof verified === 'string') throw new Error('Invalid token payload');
      payload = verified;
    } catch {
      throw new HttpError(401, 'Invalid or expired access token');
    }
    if (payload.tokenType !== 'access' || typeof payload.sub !== 'string') {
      throw new HttpError(401, 'Access token required');
    }
    const user = await UserModel.findById(payload.sub).select('email role').lean();
    if (!user) throw new HttpError(401, 'User no longer exists');
    request.user = { sub: user._id.toString(), email: user.email, role: user.role };
    next();
  } catch (error) {
    next(error);
  }
}

export function requireAdmin(request: Request): void {
  if (!request.user) throw new HttpError(401, 'Login required');
  if (request.user.role !== 'ADMIN') throw new HttpError(403, 'ADMIN role required');
}

export function currentUserId(request: Request): string {
  if (!request.user) throw new HttpError(401, 'Login required');
  return request.user.sub;
}
