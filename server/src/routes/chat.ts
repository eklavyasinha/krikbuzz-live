import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import type { ChatRepository } from '../repositories/chatRepo.js';
import type { MatchRepository } from '../repositories/matchRepo.js';
import type { ChatModerationService } from '../services/ai/moderation.js';
import type { SlidingWindowRateLimiter } from '../utils/rateLimiter.js';
import type { MatchWsHub } from '../ws/hub.js';

const chatBodySchema = z.object({
  text: z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 500, {
      message: 'Message text must be between 1 and 500 characters',
    }),
});

function getParamId(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw[0]! : raw!;
}

export function createChatRouter(deps: {
  matchRepo: MatchRepository;
  chatRepo: ChatRepository;
  moderationService: ChatModerationService;
  chatLimiter: SlidingWindowRateLimiter;
  wsHub: MatchWsHub;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();

  router.post('/matches/:id/chat', deps.requireAuth, async (req, res, next) => {
    try {
      const matchId = getParamId(req.params.id);
      const exists = await deps.matchRepo.exists(matchId);
      if (!exists) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
      }

      const parsed = chatBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? 'Invalid chat message';
        throw new AppError(400, 'VALIDATION_ERROR', message);
      }

      // Check rate limit BEFORE AI moderation so abuse spam cannot exhaust LLM quota
      const decision = deps.chatLimiter.checkAndConsume(`${matchId}:${req.user!.id}`);
      if (!decision.allowed) {
        res.setHeader('Retry-After', String(decision.retryAfterSeconds));
        throw new AppError(
          429,
          'CHAT_RATE_LIMITED',
          'Rate limit exceeded: max 5 messages per 10 seconds'
        );
      }

      const verdict = await deps.moderationService.moderate(parsed.data.text);
      if (!verdict.allowed) {
        throw new AppError(
          422,
          'MODERATION_BLOCKED',
          verdict.reason ?? 'Message blocked by chat moderation'
        );
      }

      const message = await deps.chatRepo.createMessage({
        matchId,
        userId: req.user!.id,
        text: parsed.data.text,
        moderationSource: verdict.source,
      });

      deps.wsHub.broadcast(matchId, {
        type: 'chat',
        message,
      });

      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  });

  // Extension: persisted chat history for page refresh and scrolling
  router.get('/matches/:id/chat', async (req, res, next) => {
    try {
      const matchId = getParamId(req.params.id);
      const exists = await deps.matchRepo.exists(matchId);
      if (!exists) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
      }

      let limit = 50;
      if (req.query.limit !== undefined) {
        if (typeof req.query.limit !== 'string' || !/^\d+$/.test(req.query.limit)) {
          throw new AppError(400, 'INVALID_QUERY', 'limit must be an integer between 1 and 100');
        }
        limit = Number(req.query.limit);
        if (limit < 1 || limit > 100) {
          throw new AppError(400, 'INVALID_QUERY', 'limit must be between 1 and 100');
        }
      }

      const before = typeof req.query.before === 'string' ? req.query.before.trim() : undefined;
      const messages = await deps.chatRepo.listMessages({ matchId, limit, before });
      res.status(200).json({ messages });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
