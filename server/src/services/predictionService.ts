import type { PredictionRepository } from '../repositories/predictionRepo.js';
import type { MatchWsHub } from '../ws/hub.js';
import { createLogger } from '../utils/logger.js';

const log = createLogger('service:prediction');

export class PredictionService {
  constructor(
    private readonly predictionRepo: PredictionRepository,
    private readonly wsHub: MatchWsHub | null
  ) {}

  private async broadcastLeaderboardSafe(matchId: string): Promise<void> {
    if (!this.wsHub) return;
    try {
      const leaderboard = await this.predictionRepo.getLeaderboard(matchId, 20);
      this.wsHub.broadcast(matchId, {
        type: 'leaderboard',
        matchId,
        leaderboard,
      });
    } catch (err) {
      log.error('Failed to refresh/broadcast leaderboard', { matchId, err });
    }
  }

  async handleOverCompleted(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    over: number;
  }): Promise<void> {
    const scored = await this.predictionRepo.scoreOverAtomic(input);

    // Always broadcast committed prediction_result independently before leaderboard query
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
    }

    await this.broadcastLeaderboardSafe(input.matchId);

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
      await this.broadcastLeaderboardSafe(input.matchId);
    }
  }

  async reconcilePendingSettlements(matchId: string): Promise<number> {
    const pendingOvers = await this.predictionRepo.findPendingSettlementOvers(matchId);
    let reconciled = 0;

    for (const target of pendingOvers) {
      const ballCount = await this.predictionRepo.countBallsInOver(
        matchId,
        target.cycle,
        target.innings,
        target.over
      );

      if (ballCount > 0) {
        const scored = await this.predictionRepo.scoreOverAtomic({
          matchId,
          ...target,
        });
        reconciled += scored.results.length;
        if (this.wsHub && scored.results.length > 0) {
          this.wsHub.broadcast(matchId, {
            type: 'prediction_result',
            matchId,
            cycle: target.cycle,
            innings: target.innings,
            over: target.over,
            actualRuns: scored.actualRuns,
            bucket: scored.actualBucket,
            results: scored.results,
          });
        }
      } else {
        reconciled += await this.predictionRepo.voidSingleOverPredictions({
          matchId,
          ...target,
        });
      }
    }

    if (reconciled > 0) {
      log.info('Reconciled pending prediction settlements', { matchId, reconciled });
      await this.broadcastLeaderboardSafe(matchId);
    }
    return reconciled;
  }
}
