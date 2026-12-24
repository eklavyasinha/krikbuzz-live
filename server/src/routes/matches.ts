import { Router } from 'express';
import type { BallRepository } from '../repositories/ballRepo.js';
import type { MatchRepository } from '../repositories/matchRepo.js';
import { AppError } from '../middleware/errorHandler.js';

export function createMatchesRouter(
  matchRepo: MatchRepository,
  ballRepo: BallRepository
): Router {
  const router = Router();

  router.get('/matches', async (_req, res, next) => {
    try {
      const matches = await matchRepo.listMatches();
      res.status(200).json({ matches });
    } catch (err) {
      next(err);
    }
  });

  router.get('/matches/:id/balls', async (req, res, next) => {
    try {
      const matchId = req.params.id;
      const sinceRaw = req.query.since;

      let sinceSeq = 0;
      if (sinceRaw !== undefined) {
        if (typeof sinceRaw !== 'string' || !/^\d+$/.test(sinceRaw)) {
          throw new AppError(
            400,
            'INVALID_SINCE',
            'Query parameter since must be a non-negative integer'
          );
        }
        sinceSeq = Number(sinceRaw);
        if (!Number.isSafeInteger(sinceSeq) || sinceSeq < 0) {
          throw new AppError(400, 'INVALID_SINCE', 'Query parameter since is out of range');
        }
      }

      const exists = await matchRepo.exists(matchId);
      if (!exists) {
        throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
      }

      const result = await ballRepo.getBallsSince(matchId, sinceSeq);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
