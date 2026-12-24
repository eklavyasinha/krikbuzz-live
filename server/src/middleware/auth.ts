import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { UserRepository } from '../repositories/userRepo.js';
import { verifyAuthToken, type AuthUser, type UserRole } from '../utils/auth.js';
import { AppError } from './errorHandler.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function createAuthMiddleware(jwtSecret: string, userRepo: UserRepository): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader) {
        throw new AppError(401, 'UNAUTHORIZED', 'Authorization Bearer token is required');
      }

      const parts = authHeader.trim().split(/\s+/);
      if (parts.length !== 2 || parts[0]!.toLowerCase() !== 'bearer' || !parts[1]) {
        throw new AppError(401, 'UNAUTHORIZED', 'Invalid Authorization header format');
      }

      const tokenPayload = verifyAuthToken(parts[1], jwtSecret);
      if (!tokenPayload) {
        throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired authentication token');
      }

      // Always verify user exists and enforce authoritative DB role
      const dbUser = await userRepo.findById(tokenPayload.id);
      if (!dbUser) {
        throw new AppError(401, 'INVALID_TOKEN', 'Account no longer exists');
      }

      req.user = dbUser;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(role: UserRole): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }
    if (req.user.role !== role) {
      next(new AppError(403, 'FORBIDDEN', `This action requires ${role} role`));
      return;
    }
    next();
  };
}
