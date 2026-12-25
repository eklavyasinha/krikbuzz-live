import type { BallRepository } from '../../repositories/ballRepo.js';
import type { MatchRepository } from '../../repositories/matchRepo.js';
import type { InningsSummaryRecord, SummaryRepository } from '../../repositories/summaryRepo.js';
import { createLogger } from '../../utils/logger.js';
import type { MatchWsHub } from '../../ws/hub.js';
import { buildInningsScorecard, type InningsScorecard } from '../matchStats.js';
import { verifyPhrasedAnswerAgainstSummary } from './ask.js';
import type { AiProvider } from './provider.js';

const log = createLogger('ai:innings-summary');

export interface GeneratedInningsSummary {
  summary: string;
  highlights: [string, string, string];
  source: 'ai' | 'fallback';
}

export function buildDeterministicInningsSummary(
  innings: 1 | 2,
  card: InningsScorecard
): { summary: string; highlights: [string, string, string] } {
  const summary = `Innings ${innings}: ${card.battingTeam} finished on ${card.score.runs}/${card.score.wickets} in ${card.score.overs} overs (RR ${card.score.runRate.toFixed(2)}).`;

  const topBatter = [...card.batters].sort(
    (a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced
  )[0];
  const h1 = topBatter
    ? `Top scorer: ${topBatter.name} scored ${topBatter.runs} run${topBatter.runs === 1 ? '' : 's'} off ${topBatter.ballsFaced} ball${topBatter.ballsFaced === 1 ? '' : 's'} (${topBatter.fours} four${topBatter.fours === 1 ? '' : 's'}, ${topBatter.sixes} six${topBatter.sixes === 1 ? '' : 'es'}, SR ${topBatter.strikeRate.toFixed(1)}).`
    : `Batting unit combined for ${card.score.runs} runs across ${card.score.overs} overs.`;

  const bestBowler = [...card.bowlers].sort(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded || a.economy - b.economy
  )[0];
  const h2 = bestBowler
    ? `Best bowling: ${bestBowler.name} returned ${bestBowler.wickets}/${bestBowler.runsConceded} in ${bestBowler.overs} overs (Econ ${bestBowler.economy.toFixed(2)}).`
    : `Bowling unit conceded ${card.score.runs} runs with ${card.extras.total} extras.`;

  const turningOver = [...card.overTotals].sort(
    (a, b) =>
      b.runs + b.wickets * 12 - (a.runs + a.wickets * 12) ||
      b.wickets - a.wickets ||
      b.runs - a.runs ||
      a.over - b.over
  )[0];
  const h3 = turningOver
    ? `Turning-point over: Over ${turningOver.over} produced ${turningOver.runs} run${turningOver.runs === 1 ? '' : 's'} and ${turningOver.wickets} wicket${turningOver.wickets === 1 ? '' : 's'}.`
    : `Total boundaries hit: ${card.fours} four${card.fours === 1 ? '' : 's'} and ${card.sixes} six${card.sixes === 1 ? '' : 'es'}.`;

  return { summary, highlights: [h1, h2, h3] };
}

function isCompleteSentence(text: string): boolean {
  const trimmed = text.trim();
  if (!/[.!?]["')\]]*$/.test(trimmed)) {
    return false;
  }
  if (
    /(?:^|\s)(?:of|at|to|for|with|by|in|on|from|the|a|an|and|or|but|as|while|into|maintaining|scoring|claiming|taking)\s*[.!?]["')\]]*$/i.test(
      trimmed
    )
  ) {
    return false;
  }
  return true;
}

export function validateAiInningsSummary(
  rawText: string,
  factsReference: string
): { summary: string; highlights: [string, string, string] } | null {
  const withoutThinking = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = withoutThinking.indexOf('{');
  const lastBrace = withoutThinking.lastIndexOf('}');
  const cleaned =
    firstBrace !== -1 && lastBrace > firstBrace
      ? withoutThinking.slice(firstBrace, lastBrace + 1)
      : withoutThinking;

  let parsed: { summary?: unknown; highlights?: unknown };
  try {
    parsed = JSON.parse(cleaned) as { summary?: unknown; highlights?: unknown };
  } catch {
    return null;
  }

  if (typeof parsed.summary !== 'string' || !Array.isArray(parsed.highlights)) {
    return null;
  }

  const summary = parsed.summary.replace(/\s+/g, ' ').trim();
  if (summary.length < 15 || summary.length > 240 || !isCompleteSentence(summary)) {
    return null;
  }

  if (parsed.highlights.length !== 3) {
    return null;
  }

  const highlights: string[] = [];
  for (const h of parsed.highlights) {
    if (typeof h !== 'string') return null;
    const item = h.replace(/\s+/g, ' ').trim();
    if (item.length < 12 || item.length > 180 || !isCompleteSentence(item)) return null;
    highlights.push(item);
  }

  // Verify bowling figures W/R or W-R match exact W/R pair in verified facts (prevents e.g. 3-4 vs 3/44)
  const refBowlFigures = new Set(
    [...factsReference.matchAll(/\b(\d{1,2})\/(\d{1,3})\b/g)].map((m) => `${m[1]}/${m[2]}`)
  );
  const combined = `${summary} ${highlights.join(' ')}`;
  for (const pairMatch of combined.matchAll(/\b(\d)[-/‑](\d{1,3})\b/g)) {
    const asSlash = `${pairMatch[1]}/${pairMatch[2]}`;
    // Ignore over-range style numbers like 10-15 or wicket-score pairs already present as W-R
    const rawPair = pairMatch[0];
    if (factsReference.includes(asSlash) || factsReference.includes(rawPair)) continue;
    // Allow score notations like 191/6; reject short X-Y bowling figure mismatches when W/R doesn't exist
    if (Number(pairMatch[2]) < 100 && refBowlFigures.size > 0 && !refBowlFigures.has(asSlash)) {
      return null;
    }
  }

  if (!verifyPhrasedAnswerAgainstSummary(combined, factsReference)) {
    return null;
  }

  return {
    summary,
    highlights: [highlights[0]!, highlights[1]!, highlights[2]!],
  };
}

const INNINGS_SUMMARY_SYSTEM_PROMPT = `You are a live cricket broadcast producer summarizing a completed innings.
Rewrite the verified match recap into crisp broadcast copy.
Return ONLY valid JSON: {"summary": "<1 sentence <= 200 chars>", "highlights": ["<bullet 1>", "<bullet 2>", "<bullet 3>"]}.
STRICT RULES:
- Return EXACTLY 3 highlights covering top scorer, best bowler, and turning-point over.
- Use ONLY the numbers and exact player full names in the verified facts.
- Never invent new numbers, dates, venues, or other player names.`;

export interface SummaryProviderTarget {
  provider: AiProvider;
  model: string;
  timeoutMs?: number;
}

export class InningsSummaryService {
  constructor(
    private readonly targets: SummaryProviderTarget[],
    private readonly summaryRepo: SummaryRepository,
    private readonly ballRepo: BallRepository,
    private readonly matchRepo: MatchRepository,
    private readonly wsHub: MatchWsHub | null
  ) {}

  async generateSummaryFromCard(
    innings: 1 | 2,
    card: InningsScorecard
  ): Promise<GeneratedInningsSummary> {
    const base = buildDeterministicInningsSummary(innings, card);
    const factsReference = `${base.summary} ${base.highlights.join(' ')}`;

    for (const target of this.targets) {
      try {
        const res = await target.provider.generateText({
          model: target.model,
          systemInstruction: INNINGS_SUMMARY_SYSTEM_PROMPT,
          prompt: `Verified Innings Facts:\nSummary: ${base.summary}\n1. ${base.highlights[0]}\n2. ${base.highlights[1]}\n3. ${base.highlights[2]}`,
          maxOutputTokens: 512,
          temperature: 0.2,
          timeoutMs: target.timeoutMs ?? 4500,
        });

        const validated = validateAiInningsSummary(res.text, factsReference);
        if (validated) {
          return {
            summary: validated.summary,
            highlights: validated.highlights,
            source: 'ai',
          };
        }
        log.warn('AI innings summary failed strict factual validation; trying next/fallback', {
          provider: target.provider.name,
          model: target.model,
        });
      } catch (err) {
        log.warn('AI innings summary generation failed; trying next/fallback', {
          provider: target.provider.name,
          model: target.model,
          err,
        });
      }
    }

    return {
      summary: base.summary,
      highlights: base.highlights,
      source: 'fallback',
    };
  }

  async generateAndPublish(
    matchId: string,
    cycle: number,
    innings: 1 | 2
  ): Promise<InningsSummaryRecord | null> {
    const existing = await this.summaryRepo.findByCycleInnings(matchId, cycle, innings);
    if (existing) {
      return existing;
    }

    const match = await this.matchRepo.findById(matchId);
    if (!match) return null;

    const balls = await this.ballRepo.getBallsForCycleInnings(matchId, cycle, innings);
    const card = buildInningsScorecard(innings, balls, match.teams);
    if (!card) return null;

    const generated = await this.generateSummaryFromCard(innings, card);
    const { record, created } = await this.summaryRepo.saveIdempotent({
      matchId,
      cycle,
      innings,
      summary: generated.summary,
      highlights: generated.highlights,
      source: generated.source,
    });

    if (created && this.wsHub) {
      this.wsHub.broadcast(matchId, {
        type: 'innings_summary',
        matchId,
        cycle,
        innings,
        summary: record.summary,
        highlights: record.highlights,
        source: record.source,
      });
    }

    return record;
  }
}
