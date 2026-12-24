import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import type { BallRepository } from '../repositories/ballRepo.js';
import type { MatchRepository } from '../repositories/matchRepo.js';
import type { AskMatchService } from '../services/ai/ask.js';
import { computeMatchScorecardFacts } from '../services/matchStats.js';
import type { SlidingWindowRateLimiter } from '../utils/rateLimiter.js';

const askBodySchema = z.object({
  question: z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v.length >= 1 && v.length <= 500, {
      message: 'question must be between 1 and 500 characters',
    }),
});

function getParamId(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw[0]! : raw!;
}

export function createAskRouter(deps: {
  matchRepo: MatchRepository;
  ballRepo: BallRepository;
  askService: AskMatchService;
  askLimiter: SlidingWindowRateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();

  router.post('/matches/:id/ask', deps.requireAuth, async (req, res, next) => {
    try {
      const matchId = getParamId(req.params.id);
      const match = await deps.matchRepo.findById(matchId);
      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
      }

      const parsed = askBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? 'Invalid question';
        throw new AppError(400, 'VALIDATION_ERROR', message);
      }

      const decision = deps.askLimiter.checkAndConsume(req.user!.id);
      if (!decision.allowed) {
        res.setHeader('Retry-After', String(decision.retryAfterSeconds));
        throw new AppError(429, 'ASK_RATE_LIMITED', 'Rate limit exceeded: max 10 questions/minute');
      }

      const cycleBalls = await deps.ballRepo.getBallsForCycle(matchId, match.cycle, match.lastSeq);
      const facts = computeMatchScorecardFacts(match, cycleBalls);
      const answer = await deps.askService.answerQuestion(parsed.data.question, facts);

      res.status(200).json({ answer });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
