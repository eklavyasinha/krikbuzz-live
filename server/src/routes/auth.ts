import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import type { UserRepository } from '../repositories/userRepo.js';
import {
  hashPassword,
  signAuthToken,
  verifyDummyPassword,
  verifyPassword,
} from '../utils/auth.js';
import type { SlidingWindowRateLimiter } from '../utils/rateLimiter.js';

const signupSchema = z.object({
  email: z.string().trim().email('Invalid email format').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(1, 'Name is required').max(80, 'Name must be at most 80 characters'),
});

const loginSchema = z.object({
  email: z.string().trim().email('Invalid email format').max(254),
  password: z.string().min(1, 'Password is required').max(128),
});

export interface AuthRouterDeps {
  userRepo: UserRepository;
  jwtSecret: string;
  jwtExpiresIn: string;
  requireAuth: RequestHandler;
  authIpLimiter: SlidingWindowRateLimiter;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();

  const enforceIpRateLimit: RequestHandler = (req, res, next) => {
    const key = req.ip || 'unknown';
    const decision = deps.authIpLimiter.checkAndConsume(key);
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      next(new AppError(429, 'RATE_LIMITED', 'Too many authentication attempts. Try again shortly.'));
      return;
    }
    next();
  };

  router.post('/auth/signup', enforceIpRateLimit, async (req, res, next) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? 'Invalid signup input';
        throw new AppError(400, 'VALIDATION_ERROR', message);
      }

      const passwordHash = await hashPassword(parsed.data.password);
      // Role is always forced to 'fan' inside UserRepository.createUser regardless of request payload
      const user = await deps.userRepo.createUser({
        email: parsed.data.email,
        name: parsed.data.name,
        passwordHash,
      });

      const token = signAuthToken(user, deps.jwtSecret, deps.jwtExpiresIn);
      res.status(201).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/login', enforceIpRateLimit, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? 'Invalid login input';
        throw new AppError(400, 'VALIDATION_ERROR', message);
      }

      const userRecord = await deps.userRepo.findByEmailWithHash(parsed.data.email);
      if (!userRecord) {
        await verifyDummyPassword(parsed.data.password);
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const valid = await verifyPassword(parsed.data.password, userRecord.passwordHash);
      if (!valid) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const user = {
        id: userRecord.id,
        email: userRecord.email,
        name: userRecord.name,
        role: userRecord.role,
      };
      const token = signAuthToken(user, deps.jwtSecret, deps.jwtExpiresIn);
      res.status(200).json({ token, user });
    } catch (err) {
      next(err);
    }
  });

  // Extension endpoint allowing client to verify stored Bearer token on reload
  router.get('/auth/me', deps.requireAuth, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  return router;
}
