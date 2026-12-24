import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import { requireRole } from '../middleware/auth.js';
import type { MatchRepository } from '../repositories/matchRepo.js';
import type { MatchSimulatorRunner } from '../simulator/runner.js';

const simulateBodySchema = z
  .object({
    action: z.enum(['start', 'pause', 'resume', 'step']).default('step'),
  })
  .default({ action: 'step' });

export function createSimulateRouter(deps: {
  matchRepo: MatchRepository;
  simulator: MatchSimulatorRunner;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();

  router.post(
    '/matches/:id/simulate',
    deps.requireAuth,
    requireRole('admin'),
    async (req, res, next) => {
      try {
        const rawId = req.params.id;
        const matchId = Array.isArray(rawId) ? rawId[0]! : rawId!;
        const exists = await deps.matchRepo.exists(matchId);
        if (!exists) {
          throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
        }

        if (matchId !== deps.simulator.matchId) {
          throw new AppError(400, 'SIMULATOR_UNAVAILABLE', `No simulator attached to '${matchId}'`);
        }

        const rawBody =
          req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0
            ? req.body
            : {};
        const parsed = simulateBodySchema.safeParse(rawBody);
        if (!parsed.success) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'action must be one of start, pause, resume, or step'
          );
        }

        const action = parsed.data.action;
        if (action === 'start' || action === 'resume') {
          await deps.simulator.start();
        } else if (action === 'pause') {
          deps.simulator.pause();
        } else {
          const stepped = await deps.simulator.step();
          if (!stepped) {
            throw new AppError(
              409,
              'SIMULATE_STEP_SKIPPED',
              'Simulation step did not execute because another tick or lock is active'
            );
          }
        }

        res.status(200).json({
          status: deps.simulator.getStatus(),
          lastSeq: deps.simulator.getLatestSeq(),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
