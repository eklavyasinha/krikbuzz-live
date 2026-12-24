import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import type { MatchRepository } from '../repositories/matchRepo.js';
import type { PredictionRepository } from '../repositories/predictionRepo.js';

const createPredictionSchema = z.object({
  innings: z.number().int().refine((v) => v === 1 || v === 2, {
    message: 'innings must be 1 or 2',
  }),
  over: z.number().int().min(1, 'over must be between 1 and 20').max(20, 'over must be between 1 and 20'),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

function getParamId(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? raw[0]! : raw!;
}

export function createPredictionsRouter(deps: {
  matchRepo: MatchRepository;
  predictionRepo: PredictionRepository;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();

  router.post('/matches/:id/predictions', deps.requireAuth, async (req, res, next) => {
    try {
      const matchId = getParamId(req.params.id);
      const parsed = createPredictionSchema.safeParse(req.body);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? 'Invalid prediction payload';
        throw new AppError(400, 'VALIDATION_ERROR', message);
      }

      const prediction = await deps.predictionRepo.createPredictionAtomic({
        userId: req.user!.id,
        matchId,
        innings: parsed.data.innings as 1 | 2,
        over: parsed.data.over,
        bucket: parsed.data.bucket,
      });

      res.status(201).json({
        prediction: {
          id: prediction.id,
          matchId: prediction.matchId,
          cycle: prediction.cycle,
          innings: prediction.innings,
          over: prediction.over,
          bucket: prediction.bucket,
          status: prediction.status,
          points: prediction.points,
          createdAt: prediction.createdAt,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // Extension: returns signed-in fan's current cycle predictions + open prediction window
  router.get('/matches/:id/predictions/me', deps.requireAuth, async (req, res, next) => {
    try {
      const matchId = getParamId(req.params.id);
      const openWindow = await deps.predictionRepo.getOpenWindow(matchId);
      if (!openWindow) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
      }

      const predictions = await deps.predictionRepo.listUserPredictionsForCycle(
        req.user!.id,
        matchId,
        openWindow.cycle
      );

      res.status(200).json({ openWindow, predictions });
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/leaderboard', async (req, res, next) => {
    try {
      const matchId = getParamId(req.params.id);
      const exists = await deps.matchRepo.exists(matchId);
      if (!exists) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
      }

      const leaderboard = await deps.predictionRepo.getLeaderboard(matchId, 100);
      res.status(200).json({ leaderboard });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
