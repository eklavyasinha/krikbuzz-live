import type { PredictionRepository } from '../repositories/predictionRepo.js';
import type { MatchWsHub } from '../ws/hub.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('service:prediction');

export class PredictionService {
  constructor(
    private readonly predictionRepo: PredictionRepository,
    private readonly wsHub: MatchWsHub | null
  ) {}

  async handleOverCompleted(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
  }): Promise<void> {
    const scored = await this.predictionRepo.scoreOverAtomic(input);
    const leaderboard = await this.predictionRepo.getLeaderboard(input.matchId, 20);

    if (this.wsHub) {
      this.wsHub.broadcast(input.matchId, {
        type: 'prediction_result',
        matchId: input.matchId,
        cycle: input.cycle,
        innings: input.innings,
        over: input.over,
        actualRuns: scored.actualRuns,
        bucket: scored.actualBucket,
        results: scored.results,
      });

      this.wsHub.broadcast(input.matchId, {
        type: 'leaderboard',
        matchId: input.matchId,
        leaderboard,
      });
    }

    log.info('Scored over predictions', {
      matchId: input.matchId,
      cycle: input.cycle,
      innings: input.innings,
      over: input.over,
      actualRuns: scored.actualRuns,
      actualBucket: scored.actualBucket,
      scoredCount: scored.results.length,
    });
  }

  async handleInningsEnded(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    lastStartedOver: number;
  }): Promise<void> {
    const voided = await this.predictionRepo.voidUnstartedPredictionsForInnings(input);
    if (voided > 0) {
      log.info('Voided unstarted predictions at innings end', { ...input, voided });
    }
  }
}
