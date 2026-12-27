import type { BallRepository } from '../../repositories/ballRepo.js';
import type { BallEvent } from '../../types/match.js';
import type { MatchWsHub } from '../../ws/hub.js';
import { createLogger } from '../../utils/logger.js';
import type { AiProvider } from './provider.js';
import { QuotaAwareAiQueue } from './queue.js';
import { classifyBallPriority, type QuotaBudgetTracker } from './quotaBudget.js';

const log = createLogger('ai:commentary');

export function buildFallbackCommentary(ball: BallEvent): string {
  const scoreLabel = `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs})`;
  if (ball.wicket.isWicket) {
    const how = ball.wicket.type ? ` (${ball.wicket.type})` : '';
    return `WICKET! ${ball.bowler} dismisses ${ball.wicket.playerOut ?? ball.batter}${how}. ${scoreLabel}.`;
  }
  if (ball.extras.type === 'wide') {
    return `Wide called against ${ball.bowler}, +${ball.totalRuns} extra to ${ball.battingTeam}. ${scoreLabel}.`;
  }
  if (ball.extras.type === 'no_ball') {
    return `No-ball from ${ball.bowler}, ${ball.totalRuns} run(s) added. ${scoreLabel}.`;
  }
  if (ball.runsOffBat === 6) {
    return `SIX! ${ball.batter} launches ${ball.bowler} over the rope! ${scoreLabel}.`;
  }
  if (ball.runsOffBat === 4) {
    return `FOUR! ${ball.batter} pierces the field off ${ball.bowler}. ${scoreLabel}.`;
  }
  if (ball.totalRuns === 0) {
    return `Dot ball — ${ball.bowler} keeps ${ball.batter} quiet. ${scoreLabel}.`;
  }
  const plural = ball.totalRuns === 1 ? 'run' : 'runs';
  return `${ball.batter} collects ${ball.totalRuns} ${plural} off ${ball.bowler}. ${scoreLabel}.`;
}

export function validateCommentaryOutput(raw: string, ball: BallEvent): string | null {
  const singleLine = raw.replace(/\s+/g, ' ').trim();
  if (!singleLine || singleLine.length < 20 || singleLine.length > 200) {
    return null;
  }
  if (singleLine.split(/\s+/).length < 4) {
    return null;
  }

  // Spot-check that any explicit run/score pattern does not contradict the authoritative ball facts
  const scoreMatch = singleLine.match(/\b(\d{1,3})\/(\d{1,2})\b/);
  if (scoreMatch) {
    const mentionedRuns = Number(scoreMatch[1]);
    const mentionedWickets = Number(scoreMatch[2]);
    if (mentionedRuns !== ball.scoreAfter.runs || mentionedWickets !== ball.scoreAfter.wickets) {
      return null;
    }
  }

  if (ball.wicket.isWicket) {
    if (/\b(six|sixer|four|boundary|maximum)\b/i.test(singleLine)) {
      return null;
    }
  } else {
    if (
      /\b(wicket|bowled|caught|lbw|stumped|run[- ]?out|dismissed|out!|strikes|falls\s+(?:for|to)|clean(?:s|ed)?\s+up|walks\s+back|departs|perishes)\b/i.test(
        singleLine
      )
    ) {
      return null;
    }

    if (ball.runsOffBat === 6) {
      // A six must not be downgraded to a four or mere generic "boundary" without calling it a six/maximum
      if (/\bfour\b/i.test(singleLine)) {
        return null;
      }
      if (
        /\bboundary\b/i.test(singleLine) &&
        !/\b(six|sixer|maximum|over the (?:rope|ropes|fence))\b/i.test(singleLine)
      ) {
        return null;
      }
    } else if (ball.runsOffBat === 4) {
      if (/\b(six|sixer|maximum|over the (?:rope|ropes|fence))\b/i.test(singleLine)) {
        return null;
      }
    } else {
      // Dots, 1s, 2s, 3s, and wides/no-balls without bat boundaries must never be called boundaries/maximums
      if (/\b(six|sixer|maximum|four|boundary|over the (?:rope|ropes|fence))\b/i.test(singleLine)) {
        return null;
      }
    }

    if (ball.totalRuns === 0) {
      if (/\b(single|double|couple|two runs|three runs|1 run|2 runs|3 runs)\b/i.test(singleLine)) {
        return null;
      }
    } else if (/\b(dot ball|no run)\b/i.test(singleLine)) {
      return null;
    }
  }

  // Reject hallucinated "ends/finishes innings" or "all out" on ANY delivery while innings is still live
  if (
    ball.scoreAfter.wickets < 10 &&
    ball.scoreAfter.legalBalls < 120 &&
    /\b(ends?[^.]{0,35}innings|ending[^.]{0,35}innings|finish(?:es|ed|ing)?[^.]{0,35}(?:innings|on\s+\d)|innings\s+(?:ends|over|concludes)|all\s+out|wraps?\s+up[^.]{0,25}innings)\b/i.test(
      singleLine
    )
  ) {
    return null;
  }

  // Require complete, idiomatic sentences without ellipsis, trailing prepositions/cutoffs, dangling clauses, or broken over phrasing
  if (/(?:\.\.\.|…)/.test(singleLine)) {
    return null;
  }
  if (!/[.!?]["')\]]*$/.test(singleLine)) {
    return null;
  }
  if (
    /(?:^|\s)(?:of|at|to|for|with|by|in|on|from|the|a|an|and|or|but|as|that|which|who|where|while|after|before|until|since|because|into|onto|toward|towards|around|across|through|under|between|against|is|are|was|were|be|being|will|would|could|should|move|moves|moving|progress|progresses|progressing|reach|reaches|reaching|leave|leaves|leaving|take|takes|taking|send|sends|sending|bring|brings|bringing|push|pushes|pushing|keep|keeps|keeping|put|puts|putting|add|adds|adding|make|makes|making|go|goes|going)\s*[.!?]["')\]]*$/i.test(
      singleLine
    )
  ) {
    return null;
  }
  if (/\bthe\s+\d+\.\d+\s+over\b/i.test(singleLine)) {
    return null;
  }

  // Enforce true cricket strike rotation based on ball position & runs off bat
  const endsOver = ball.legalBall && ball.ballInOver === 6;
  const crossedEnds = ball.runsOffBat % 2 === 1;
  const batterKeepsStrike = !ball.wicket.isWicket && (endsOver ? crossedEnds : !crossedEnds);
  if (
    !batterKeepsStrike &&
    /\b(keeps?\s+(?:the\s+)?strike|retains?\s+(?:the\s+)?strike|stays?\s+on\s+strike)\b/i.test(
      singleLine
    )
  ) {
    return null;
  }
  if (
    batterKeepsStrike &&
    /\b(rotates?\s+(?:the\s+)?strike|switches?\s+ends|gives?\s+(?:up|away)\s+(?:the\s+)?strike|off\s+strike)\b/i.test(
      singleLine
    )
  ) {
    return null;
  }

  // Prevent panic/collapse framing when batting side has lost <= 2 wickets (e.g. 48/1)
  if (
    ball.scoreAfter.wickets <= 2 &&
    /\b(reeling|collaps(?:e|ing)|tatters|tottering|in deep trouble|crisis)\b/i.test(singleLine)
  ) {
    return null;
  }

  return singleLine;
}

export function buildCommentaryPrompt(ball: BallEvent): string {
  const outcomeTag = ball.wicket.isWicket
    ? `WICKET(${ball.wicket.type ?? 'out'})`
    : ball.extras.type
      ? `${ball.extras.type === 'wide' ? 'WIDE' : 'NO-BALL'}(+${ball.totalRuns}r)`
      : ball.runsOffBat === 6
        ? 'SIX(6r)'
        : ball.runsOffBat === 4
          ? 'FOUR(4r)'
          : ball.totalRuns === 0
            ? 'DOT(0r)'
            : `${ball.runsOffBat}r`;
  const inningsStatus =
    ball.scoreAfter.wickets < 10 && ball.scoreAfter.legalBalls < 120
      ? ball.scoreAfter.wickets <= 2
        ? 'innings LIVE, steady position'
        : `innings LIVE, ${ball.scoreAfter.wickets} down`
      : 'innings complete';
  const endsOver = ball.legalBall && ball.ballInOver === 6;
  const crossedEnds = ball.runsOffBat % 2 === 1;
  const strikeHint = ball.wicket.isWicket
    ? 'batter dismissed'
    : endsOver
      ? crossedEnds
        ? 'over ends, striker keeps strike'
        : 'over ends, ends swap'
      : crossedEnds
        ? 'strike rotated'
        : 'keeps strike';
  return `Inn${ball.innings} (${ball.scoreAfter.overs} ov${ball.legalBall ? '' : '*'}) | Bat: ${ball.batter} | Bowl: ${ball.bowler} | Outcome: ${outcomeTag} (${strikeHint}) | ${ball.battingTeam} ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} [${inningsStatus}]`;
}

const COMMENTARY_SYSTEM_INSTRUCTION =
  'Write 1 complete, idiomatic cricket commentary sentence (max 140 chars, ending with . or !) from these facts. Match Outcome & strike note strictly (never say keeps strike after a mid-over single; never write "the 9.3 over"; never call 1r a boundary or 6r a four; never claim wicket/falls/strikes unless WICKET; never say innings ends unless wickets=10 or overs=20.0).';

export interface CommentaryProviderEntry {
  provider: AiProvider;
  models: string[];
  maxRpm: number;
  timeoutMs: number;
  spreadLoadEvenly?: boolean;
}

export interface CommentaryServiceOptions {
  models?: string[];
  maxRpm?: number;
  timeoutMs?: number;
  concurrency: number;
  retryBackoffMs?: number;
  transientCooldownsMs?: number[];
  unpacedTransientStepsMs?: number[];
  circuitOpenThreshold?: number;
  circuitBackoffsMs?: number[];
  providers?: CommentaryProviderEntry[];
  budgetTracker?: QuotaBudgetTracker;
  getLatestSeq?: (matchId: string) => number;
}

export class CommentaryService {
  readonly queue: QuotaAwareAiQueue;
  private readonly providersByName = new Map<string, CommentaryProviderEntry>();
  private readonly recentOutcomes: Array<{
    seq: number;
    source: 'ai' | 'fallback';
    priority: 'high' | 'normal';
    provider: string | null;
    latencyMs: number | null;
  }> = [];

  constructor(
    provider: AiProvider | null,
    private readonly ballRepo: BallRepository,
    private readonly wsHub: MatchWsHub | null,
    private readonly options: CommentaryServiceOptions
  ) {
    const entries: CommentaryProviderEntry[] =
      options.providers && options.providers.length > 0
        ? options.providers
        : provider
          ? [
              {
                provider,
                models:
                  options.models && options.models.length > 0
                    ? options.models
                    : ['gemma-4-26b-a4b-it'],
                maxRpm: options.maxRpm ?? 28,
                timeoutMs: options.timeoutMs ?? 10_000,
              },
            ]
          : [];

    for (const entry of entries) {
      this.providersByName.set(entry.provider.name, entry);
    }

    this.queue = new QuotaAwareAiQueue({
      providerPools: entries.map((e) => ({
        providerName: e.provider.name,
        models: e.models,
        maxRpm: e.maxRpm,
        spreadLoadEvenly: e.spreadLoadEvenly,
      })),
      concurrency: options.concurrency,
      retryBackoffMs: options.retryBackoffMs,
      transientCooldownsMs: options.transientCooldownsMs,
      unpacedTransientStepsMs: options.unpacedTransientStepsMs,
      circuitOpenThreshold: options.circuitOpenThreshold,
      circuitBackoffsMs: options.circuitBackoffsMs,
      budgetTracker: options.budgetTracker,
    });
  }

  hasProviders(): boolean {
    return this.providersByName.size > 0;
  }

  enqueueForBall(ball: BallEvent): void {
    const priority = classifyBallPriority(ball);
    if (this.providersByName.size === 0) {
      // No AI provider configured: persist grounded deterministic template immediately
      void this.persistAndBroadcast(ball, buildFallbackCommentary(ball), 'fallback', 'fallback', null, priority, null);
      return;
    }

    this.queue.enqueue({
      id: `${ball.matchId}:${ball.seq}`,
      priority,
      isStale: () => {
        if (!this.options.getLatestSeq) return false;
        // Drop AI generation if ball is > 12 balls (> 2 overs) behind live edge
        return this.options.getLatestSeq(ball.matchId) - ball.seq > 12;
      },
      run: async (model, providerName, signal) => {
        const entry = this.providersByName.get(providerName);
        if (!entry) {
          throw new Error(`Unknown commentary provider: ${providerName}`);
        }
        const res = await entry.provider.generateText({
          model,
          systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
          prompt: buildCommentaryPrompt(ball),
          maxOutputTokens: 120,
          temperature: 0.4,
          timeoutMs: entry.timeoutMs,
          signal,
        });

        const validated = validateCommentaryOutput(res.text, ball);
        if (!validated) {
          throw new Error('Generated commentary failed factual validation');
        }

        return {
          payload: { text: validated, model: res.model },
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          latencyMs: res.latencyMs,
          externalRemainingDaily: res.externalRemainingDaily,
        };
      },
      onWin: async ({ providerName, result }) => {
        const payload = result.payload as { text: string; model: string };
        await this.persistAndBroadcast(
          ball,
          payload.text,
          'ai',
          providerName,
          payload.model,
          priority,
          result.latencyMs
        );
      },
      onFallback: async (reason) => {
        log.debug('Using deterministic fallback commentary', {
          matchId: ball.matchId,
          seq: ball.seq,
          reason,
        });
        await this.persistAndBroadcast(
          ball,
          buildFallbackCommentary(ball),
          'fallback',
          'fallback',
          null,
          priority,
          null
        );
      },
    });
  }

  private async persistAndBroadcast(
    ball: BallEvent,
    commentary: string,
    source: 'ai' | 'fallback',
    provider: string | null,
    model: string | null,
    priority: 'high' | 'normal',
    latencyMs: number | null
  ): Promise<void> {
    try {
      this.recentOutcomes.push({ seq: ball.seq, source, priority, provider, latencyMs });
      if (this.recentOutcomes.length > 200) {
        this.recentOutcomes.shift();
      }
      const updated = await this.ballRepo.updateCommentary(
        ball.matchId,
        ball.seq,
        commentary,
        source,
        provider,
        model
      );
      if (updated && this.wsHub) {
        this.wsHub.broadcast(ball.matchId, {
          type: 'commentary',
          matchId: ball.matchId,
          seq: ball.seq,
          commentary,
          commentarySource: source,
          commentaryProvider: provider,
          commentaryModel: model,
        });
      }
    } catch (err) {
      log.error('Failed to persist/broadcast commentary', {
        matchId: ball.matchId,
        seq: ball.seq,
        err,
      });
    }
  }

  getHealthSnapshot() {
    const total = this.recentOutcomes.length;
    const aiRows = this.recentOutcomes.filter((o) => o.source === 'ai');
    const ai = aiRows.length;
    const fallback = total - ai;
    const keyRows = this.recentOutcomes.filter((o) => o.priority === 'high');
    const keyAi = keyRows.filter((o) => o.source === 'ai').length;
    const latVals = aiRows.map((o) => o.latencyMs).filter((v): v is number => v !== null);
    const avgAiLatencyMs =
      latVals.length > 0 ? Math.round(latVals.reduce((a, b) => a + b, 0) / latVals.length) : null;
    const routerSnapshot = this.queue.router.getSnapshot();
    const s = this.queue.stats;

    return {
      recentWindow: {
        total,
        ai,
        fallback,
        aiPct: total > 0 ? Number(((ai / total) * 100).toFixed(1)) : 0,
        keyTotal: keyRows.length,
        keyAi,
        keyAiPct: keyRows.length > 0 ? Number(((keyAi / keyRows.length) * 100).toFixed(1)) : 0,
        avgAiLatencyMs,
      },
      racing: {
        racedBalls: s.racedBalls,
        parallelCallsDispatched: s.parallelCallsDispatched,
        avgWinnerLatencyMs: s.completedAi > 0 ? Math.round(s.totalLatencyMs / s.completedAi) : null,
        avgWallLatencyMs: s.completedAi > 0 ? Math.round(s.totalWallLatencyMs / s.completedAi) : null,
      },
      budget: routerSnapshot,
    };
  }

  async stop(): Promise<void> {
    await this.queue.drainAndStop();
  }
}
