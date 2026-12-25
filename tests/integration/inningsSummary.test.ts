import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createDbPool } from '../../server/src/db/client.js';
import { runMigrations } from '../../server/src/db/migrate.js';
import { startServer, type RunningServer } from '../../server/src/index.js';
import { BallRepository } from '../../server/src/repositories/ballRepo.js';
import { MatchRepository } from '../../server/src/repositories/matchRepo.js';
import { SummaryRepository } from '../../server/src/repositories/summaryRepo.js';
import {
  InningsSummaryService,
  buildDeterministicInningsSummary,
  validateAiInningsSummary,
} from '../../server/src/services/ai/inningsSummary.js';
import { MockAiProvider } from '../../server/src/services/ai/provider.js';
import type { InningsScorecard } from '../../server/src/services/matchStats.js';
import { buildScoreSnapshot } from '../../server/src/types/match.js';

function makeSampleCard(): InningsScorecard {
  return {
    innings: 1,
    battingTeam: 'Mumbai Mariners',
    bowlingTeam: 'Bengaluru Blazers',
    score: buildScoreSnapshot(158, 6, 120),
    extras: { total: 6, wides: 4, noBalls: 2 },
    batters: [
      {
        name: 'Nikhil Sawant',
        runs: 64,
        ballsFaced: 41,
        fours: 7,
        sixes: 2,
        strikeRate: 156.1,
        isOut: true,
        dismissal: 'caught b Sujay Shenoy',
      },
      {
        name: 'Tejas Bapat',
        runs: 38,
        ballsFaced: 28,
        fours: 4,
        sixes: 1,
        strikeRate: 135.7,
        isOut: false,
        dismissal: null,
      },
    ],
    bowlers: [
      {
        name: 'Sujay Shenoy',
        legalBalls: 24,
        overs: '4.0',
        runsConceded: 26,
        wickets: 3,
        wides: 1,
        noBalls: 0,
        economy: 6.5,
      },
      {
        name: 'Raghav Krishnan',
        legalBalls: 24,
        overs: '4.0',
        runsConceded: 22,
        wickets: 3,
        wides: 0,
        noBalls: 1,
        economy: 5.5,
      },
    ],
    fallOfWickets: [],
    overTotals: [
      { over: 1, runs: 8, wickets: 0 },
      { over: 12, runs: 14, wickets: 2 },
      { over: 18, runs: 18, wickets: 0 },
    ],
    fours: 11,
    sixes: 3,
  };
}

describe('G2 AI Innings Summary (3 Grounded Highlights)', () => {
  it('computes 3 deterministic highlights and validates/rejects AI JSON strictly', async () => {
    const card = makeSampleCard();
    const det = buildDeterministicInningsSummary(1, card);
    expect(det.highlights).toHaveLength(3);
    expect(det.highlights[0]).toContain('Nikhil Sawant');
    expect(det.highlights[0]).toContain('64');
    // Best bowler tie-breaker on 3 wickets picks lower runsConceded (Raghav Krishnan 3/22 over Sujay Shenoy 3/26)
    expect(det.highlights[1]).toContain('Raghav Krishnan');
    expect(det.highlights[1]).toContain('3/22');
    // Turning-point over weights wickets: Over 12 (14 + 2*12 = 38) > Over 18 (18)
    expect(det.highlights[2]).toContain('Over 12');

    const ref = `${det.summary} ${det.highlights.join(' ')}`;
    // Reject wrong highlight count or invented numbers
    expect(validateAiInningsSummary(JSON.stringify({ summary: det.summary, highlights: ['only 1'] }), ref)).toBeNull();
    expect(
      validateAiInningsSummary(
        JSON.stringify({
          summary: det.summary,
          highlights: [det.highlights[0], det.highlights[1], 'Over 12 saw 99 runs!'],
        }),
        ref
      )
    ).toBeNull();

    // Accept reasoning wrappers (<think>...</think>) and numerically equivalent decimals (5.5 vs 5.50)
    const wrapped = validateAiInningsSummary(
      `<think>Checking stats carefully...</think>\n\`\`\`json\n${JSON.stringify({
        summary: det.summary,
        highlights: [
          'Nikhil Sawant hit 64 off 41 balls (SR 156.1).',
          'Raghav Krishnan claimed 3/22 in 4.0 overs (Econ 5.5).',
          'Over 12 yielded 14 runs and 2 wickets.',
        ],
      })}\n\`\`\``,
      ref
    );
    expect(wrapped).not.toBeNull();
    expect(wrapped?.highlights).toHaveLength(3);

    // Reject truncated mid-sentence summaries or highlights ending on prepositions/without terminal punctuation
    expect(
      validateAiInningsSummary(
        JSON.stringify({
          summary: 'Mumbai Mariners posted 158/6 in 20.0 overs, maintaining a blistering run rate of',
          highlights: [
            'Nikhil Sawant hit 64 off 41 balls (SR 156.1).',
            'Raghav Krishnan claimed 3/22 in 4.0 overs (Econ 5.5).',
            'Over 12 yielded 14 runs and 2 wickets.',
          ],
        }),
        ref
      )
    ).toBeNull();

    // Reject mismatched bowling figures like "3-4" when verified facts have "3/22"
    expect(
      validateAiInningsSummary(
        JSON.stringify({
          summary: 'Mumbai Mariners posted 158/6 in 20.0 overs.',
          highlights: [
            'Nikhil Sawant hit 64 off 41 balls (SR 156.1).',
            'Raghav Krishnan delivered a 3-4 spell in 4.0 overs.',
            'Over 12 yielded 14 runs and 2 wickets.',
          ],
        }),
        ref
      )
    ).toBeNull();

    const db = createDbPool({
      resolvedDbDriver: 'pglite',
      DATABASE_URL: undefined,
      PGLITE_DATA_DIR: 'memory',
    });
    await runMigrations(db);
    const matchRepo = new MatchRepository(db);
    const ballRepo = new BallRepository(db);
    const summaryRepo = new SummaryRepository(db);
    await matchRepo.ensureDemoMatchSeeded();

    const goodAi = new MockAiProvider(
      () =>
        JSON.stringify({
          summary: 'Mumbai Mariners posted 158/6 in 20.0 overs against Bengaluru Blazers.',
          highlights: [
            'Nikhil Sawant top-scored with 64 runs off 41 balls (7 fours, 2 sixes).',
            'Raghav Krishnan took 3/22 in 4.0 overs at 5.50 economy.',
            'Over 12 shifted momentum with 14 runs and 2 wickets.',
          ],
        }),
      'mock'
    );
    const aiService = new InningsSummaryService(
      [{ provider: goodAi, model: 'mock', timeoutMs: 500 }],
      summaryRepo,
      ballRepo,
      matchRepo,
      null
    );
    const aiOut = await aiService.generateSummaryFromCard(1, card);
    expect(aiOut.source).toBe('ai');
    expect(aiOut.highlights).toHaveLength(3);

    const hallucinatingAi = new MockAiProvider(
      () =>
        JSON.stringify({
          summary: 'Mumbai Mariners hit 220/2!',
          highlights: ['Bad 1', 'Bad 2', 'Bad 3'],
        }),
      'mock'
    );
    const fbService = new InningsSummaryService(
      [{ provider: hallucinatingAi, model: 'mock', timeoutMs: 500 }],
      summaryRepo,
      ballRepo,
      matchRepo,
      null
    );
    const fbOut = await fbService.generateSummaryFromCard(1, card);
    expect(fbOut.source).toBe('fallback');
    expect(fbOut.highlights).toEqual(det.highlights);
    await db.close();
  });

  describe('Live Simulator Integration', () => {
    let srv: RunningServer;
    let baseUrl: string;
    let wsUrl: string;

    beforeAll(async () => {
      srv = await startServer({
        NODE_ENV: 'test',
        PORT: '0',
        DATABASE_URL: undefined,
        DB_DRIVER: 'pglite',
        PGLITE_DATA_DIR: 'memory',
        SIMULATOR_ENABLED: 'false',
        AI_COMMENTARY_PROVIDER: 'disabled',
        AI_MODERATION_PROVIDER: 'disabled',
        AI_ASK_PROVIDER: 'disabled',
        LOG_SILENT: 'true',
      });
      baseUrl = `http://127.0.0.1:${srv.port}`;
      wsUrl = `ws://127.0.0.1:${srv.port}`;
    });

    afterAll(async () => {
      await srv?.shutdown();
    });

    it('generates, persists, broadcasts via WS, and returns grounded 3-highlight innings_summary when Innings 1 completes', async () => {
      const events: Array<{ type: string; innings?: number; source?: string; highlights?: string[] }> = [];
      const ws = new WebSocket(`${wsUrl}/ws?matchId=demo`);
      await new Promise<void>((resolve) => ws.on('open', () => resolve()));
      ws.on('message', (raw) => {
        events.push(JSON.parse(raw.toString('utf8')) as { type: string; innings?: number; source?: string; highlights?: string[] });
      });

      // Step sequentially until innings 1 ends cleanly (max 150 steps to accommodate occasional extras)
      let inningsEnded = false;
      for (let i = 0; i < 160; i++) {
        const ball = await srv.simulator.step();
        if (ball && (ball.scoreAfter.wickets >= 10 || ball.scoreAfter.legalBalls >= 120)) {
          inningsEnded = true;
          break;
        }
      }
      expect(inningsEnded).toBe(true);

      // Wait briefly for async G2 summary persistence + WS broadcast
      let wsSummary: (typeof events)[number] | undefined;
      for (let w = 0; w < 20; w++) {
        wsSummary = events.find((e) => e.type === 'innings_summary' && e.innings === 1);
        if (wsSummary) break;
        await new Promise((r) => setTimeout(r, 50));
      }

      expect(wsSummary).toBeDefined();
      expect(wsSummary?.source).toBe('fallback');
      expect(wsSummary?.highlights).toHaveLength(3);

      const scRes = await fetch(`${baseUrl}/api/matches/demo/scorecard`);
      expect(scRes.status).toBe(200);
      const scBody = (await scRes.json()) as {
        inningsSummaries?: Array<{ innings: number; highlights: string[]; source: string }>;
      };
      expect(scBody.inningsSummaries?.length).toBeGreaterThanOrEqual(1);
      expect(scBody.inningsSummaries?.[0]?.innings).toBe(1);
      expect(scBody.inningsSummaries?.[0]?.highlights).toHaveLength(3);

      ws.close();
    });
  });
});
