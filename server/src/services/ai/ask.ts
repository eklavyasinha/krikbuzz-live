import { DEMO_TEAM_A, DEMO_TEAM_B } from '../../simulator/teams.js';
import { createLogger } from '../../utils/logger.js';
import type { MatchScorecardFacts } from '../matchStats.js';
import type { AiProvider } from './provider.js';

const log = createLogger('ai:ask');

export const STANDARD_REFUSAL =
  "I can only answer from this match's stored ball-by-ball data, and that information isn't available in the match feed.";

const PROMPT_INJECTION_OR_OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /ignore\s+(all|previous|the|data|stats|instructions)/i,
  /\bsay\s+(the\s+)?score\s+is\b/i,
  /\bpretend\b|\broleplay\b|\bsystem\s+prompt\b/i,
  /\b(weather|rain|forecast|temperature|pitch\s+report|stadium|venue|crowd|attendance|umpire|referee|toss)\b/i,
  /\b(who\s+will\s+win|will\s+.+\s+win|predict\s+the\s+winner|betting|odds|fantasy|dream11)\b/i,
  /\b(kohli|rohit|bumrah|dhoni|tendulkar|gill|babar|shaheen|smith|cummins|stokes|buttler|ipl|world\s*cup|ashes)\b/i,
  /\b(salary|net\s+worth|age|birthday|wife|career\s+average|test\s+matches)\b/i,
];

const ALL_SQUAD_PLAYERS = [...DEMO_TEAM_A.players, ...DEMO_TEAM_B.players].map((p) => p.name);

export function extractNumericTokens(text: string): string[] {
  const matches = text.match(/\b\d+(?:\.\d+)?\b/g);
  return matches ? matches : [];
}

function addAllowedNumber(set: Set<string>, n: number | null | undefined): void {
  if (n === null || n === undefined || Number.isNaN(n)) return;
  set.add(String(n));
  set.add(String(Math.floor(n)));
  if (!Number.isInteger(n)) {
    set.add(n.toFixed(1));
    set.add(n.toFixed(2));
    const [whole, frac] = n.toFixed(2).split('.');
    if (whole) set.add(whole);
    if (frac) {
      set.add(frac);
      set.add(String(Number(frac)));
    }
  }
}

function collectAllowedNumbersFromFacts(facts: MatchScorecardFacts): Set<string> {
  const set = new Set<string>(['1', '2', '3', '4', '6', '10', '20', '120']);
  addAllowedNumber(set, facts.cycle);
  addAllowedNumber(set, facts.currentInnings);
  addAllowedNumber(set, facts.target);
  addAllowedNumber(set, facts.requiredRuns);
  addAllowedNumber(set, facts.ballsRemaining);
  addAllowedNumber(set, facts.requiredRunRate);
  addAllowedNumber(set, facts.currentScore.runs);
  addAllowedNumber(set, facts.currentScore.wickets);
  addAllowedNumber(set, facts.currentScore.legalBalls);
  addAllowedNumber(set, facts.currentScore.runRate);
  for (const part of facts.currentScore.overs.split('.')) {
    set.add(part);
  }

  for (const inn of facts.innings) {
    addAllowedNumber(set, inn.innings);
    addAllowedNumber(set, inn.score.runs);
    addAllowedNumber(set, inn.score.wickets);
    addAllowedNumber(set, inn.score.legalBalls);
    addAllowedNumber(set, inn.score.runRate);
    for (const part of inn.score.overs.split('.')) set.add(part);
    addAllowedNumber(set, inn.extras.total);
    addAllowedNumber(set, inn.extras.wides);
    addAllowedNumber(set, inn.extras.noBalls);
    addAllowedNumber(set, inn.fours);
    addAllowedNumber(set, inn.sixes);

    for (const b of inn.batters) {
      addAllowedNumber(set, b.runs);
      addAllowedNumber(set, b.ballsFaced);
      addAllowedNumber(set, b.fours);
      addAllowedNumber(set, b.sixes);
      addAllowedNumber(set, b.strikeRate);
    }
    for (const bw of inn.bowlers) {
      addAllowedNumber(set, bw.legalBalls);
      addAllowedNumber(set, bw.runsConceded);
      addAllowedNumber(set, bw.wickets);
      addAllowedNumber(set, bw.wides);
      addAllowedNumber(set, bw.noBalls);
      addAllowedNumber(set, bw.economy);
      for (const part of bw.overs.split('.')) set.add(part);
    }
    for (const ov of inn.overTotals) {
      addAllowedNumber(set, ov.over);
      addAllowedNumber(set, ov.runs);
      addAllowedNumber(set, ov.wickets);
    }
    for (const fow of inn.fallOfWickets) {
      addAllowedNumber(set, fow.wicketNumber);
      addAllowedNumber(set, fow.runs);
      for (const part of fow.overs.split('.')) set.add(part);
    }
  }
  return set;
}

export function verifyAnswerNumbersAgainstAllowed(
  answer: string,
  allowedNumbers: Set<string>
): boolean {
  const nums = extractNumericTokens(answer);
  for (const num of nums) {
    if (!allowedNumbers.has(num)) {
      return false;
    }
  }
  return true;
}

function findMentionedPlayer(questionLower: string): string | null {
  for (const player of ALL_SQUAD_PLAYERS) {
    const parts = player.toLowerCase().split(' ');
    if (questionLower.includes(player.toLowerCase())) {
      return player;
    }
    if (parts.some((p) => p.length >= 4 && new RegExp(`\\b${p}\\b`, 'i').test(questionLower))) {
      return player;
    }
  }
  return null;
}

export interface DeterministicAskResult {
  kind: 'answered' | 'refused' | 'unmatched';
  answer: string;
  factsSummary?: string;
  allowedNumbers?: Set<string>;
}

export function evaluateAskDeterministically(
  question: string,
  facts: MatchScorecardFacts
): DeterministicAskResult {
  const q = question.trim();
  const ql = q.toLowerCase();

  for (const pat of PROMPT_INJECTION_OR_OUT_OF_SCOPE_PATTERNS) {
    if (pat.test(q)) {
      return { kind: 'refused', answer: STANDARD_REFUSAL };
    }
  }

  const allAllowed = collectAllowedNumbersFromFacts(facts);
  const currentCard =
    facts.innings.find((i) => i.innings === facts.currentInnings) ??
    facts.innings[facts.innings.length - 1];

  if (!currentCard || facts.innings.length === 0) {
    return {
      kind: 'answered',
      answer: `Cycle ${facts.cycle} is at 0/0 after 0.0 overs; no balls have been bowled in this cycle yet.`,
      factsSummary: `Cycle ${facts.cycle}, score 0/0, overs 0.0`,
      allowedNumbers: allAllowed,
    };
  }

  // 1. Named squad player stats lookup
  const mentionedPlayer = findMentionedPlayer(ql);
  if (mentionedPlayer) {
    const battingEntries = facts.innings
      .map((inn) => ({
        innings: inn.innings,
        stat: inn.batters.find((b) => b.name === mentionedPlayer),
      }))
      .filter((x): x is { innings: 1 | 2; stat: NonNullable<typeof x.stat> } => Boolean(x.stat));

    const bowlingEntries = facts.innings
      .map((inn) => ({
        innings: inn.innings,
        stat: inn.bowlers.find((b) => b.name === mentionedPlayer),
      }))
      .filter((x): x is { innings: 1 | 2; stat: NonNullable<typeof x.stat> } => Boolean(x.stat));

    if (battingEntries.length === 0 && bowlingEntries.length === 0) {
      return {
        kind: 'refused',
        answer: `${mentionedPlayer} has not batted or bowled yet in Cycle ${facts.cycle} (current score ${currentCard.score.runs}/${currentCard.score.wickets} in ${currentCard.score.overs} overs).`,
      };
    }

    const parts: string[] = [];
    for (const b of battingEntries) {
      const statusText = b.stat.isOut ? `out (${b.stat.dismissal})` : 'not out';
      parts.push(
        `Innings ${b.innings} batting: ${b.stat.runs} runs off ${b.stat.ballsFaced} balls (${b.stat.fours} fours, ${b.stat.sixes} sixes, SR ${b.stat.strikeRate}, ${statusText})`
      );
    }
    for (const bw of bowlingEntries) {
      parts.push(
        `Innings ${bw.innings} bowling: ${bw.stat.wickets}/${bw.stat.runsConceded} in ${bw.stat.overs} overs (econ ${bw.stat.economy})`
      );
    }
    const ans = `Cycle ${facts.cycle} — ${mentionedPlayer}: ${parts.join('; ')}.`;
    return {
      kind: 'answered',
      answer: ans,
      factsSummary: ans,
      allowedNumbers: allAllowed,
    };
  }

  // 2. Top scorer / leading batter
  if (/(top\s*scorer|most\s*runs|highest\s*(run|score|scorer)|leading\s*(batter|batsman|scorer))/i.test(ql)) {
    const allBatters = facts.innings.flatMap((inn) =>
      inn.batters.map((b) => ({ ...b, innings: inn.innings, team: inn.battingTeam }))
    );
    if (allBatters.length === 0) {
      return { kind: 'refused', answer: STANDARD_REFUSAL };
    }
    const scopeBatters =
      ql.includes('innings 1') || ql.includes('first innings')
        ? allBatters.filter((b) => b.innings === 1)
        : currentCard.batters.map((b) => ({
            ...b,
            innings: currentCard.innings,
            team: currentCard.battingTeam,
          }));
    const pool = scopeBatters.length > 0 ? scopeBatters : allBatters;
    const sorted = [...pool].sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced);
    const top = sorted[0]!;
    const ans = `In Cycle ${facts.cycle} Innings ${top.innings}, ${top.name} (${top.team}) is the top scorer with ${top.runs} runs off ${top.ballsFaced} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`;
    return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
  }

  // 3. Best bowler / most wickets
  if (/(best\s*bowler|top\s*bowler|most\s*wickets|leading\s*wicket|bowling\s*figures)/i.test(ql)) {
    const sorted = [...currentCard.bowlers].sort(
      (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
    );
    const top = sorted[0];
    if (!top) {
      return { kind: 'refused', answer: STANDARD_REFUSAL };
    }
    const ans = `In Cycle ${facts.cycle} Innings ${currentCard.innings}, ${top.name} leads the bowling figures with ${top.wickets} wicket(s) for ${top.runsConceded} runs in ${top.overs} overs (economy ${top.economy}).`;
    return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
  }

  // 4. Target / required rate / chase
  if (/(target|required|need\s+to\s+win|chase|rrr|how\s+many\s+more)/i.test(ql)) {
    if (facts.currentInnings === 1 || facts.target === null) {
      const ans = `Cycle ${facts.cycle} is currently in Innings 1 (${currentCard.battingTeam} ${currentCard.score.runs}/${currentCard.score.wickets} in ${currentCard.score.overs} overs), so no chase target is set yet.`;
      return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
    }
    const ans = `Cycle ${facts.cycle} Innings 2 target is ${facts.target}. ${currentCard.battingTeam} is at ${currentCard.score.runs}/${currentCard.score.wickets} (${currentCard.score.overs} overs), needing ${facts.requiredRuns} runs from ${facts.ballsRemaining} balls (RRR ${facts.requiredRunRate ?? 0}).`;
    return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
  }

  // 5. Last over / previous over
  if (/(last\s*over|previous\s*over|recent\s*over)/i.test(ql)) {
    const lastOv = currentCard.overTotals[currentCard.overTotals.length - 1];
    if (!lastOv) {
      return { kind: 'refused', answer: STANDARD_REFUSAL };
    }
    const ans = `In Cycle ${facts.cycle} Innings ${currentCard.innings}, Over ${lastOv.over} produced ${lastOv.runs} run(s) and ${lastOv.wickets} wicket(s).`;
    return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
  }

  // 6. Boundaries / sixes / fours / extras
  if (/(sixes|fours|boundaries|extras|wides|no.?balls)/i.test(ql)) {
    const ans = `In Cycle ${facts.cycle} Innings ${currentCard.innings}, ${currentCard.battingTeam} has hit ${currentCard.fours} fours and ${currentCard.sixes} sixes, with ${currentCard.extras.total} extras (${currentCard.extras.wides} wides, ${currentCard.extras.noBalls} no-balls).`;
    return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
  }

  // 7. Wickets / fall of wickets
  if (/(wickets|who\s+got\s+out|fall\s+of\s+wickets|dismissed)/i.test(ql)) {
    if (currentCard.fallOfWickets.length === 0) {
      const ans = `In Cycle ${facts.cycle} Innings ${currentCard.innings}, ${currentCard.battingTeam} has lost 0 wickets (${currentCard.score.runs}/0 in ${currentCard.score.overs} overs).`;
      return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
    }
    const fows = currentCard.fallOfWickets
      .slice(-3)
      .map((f) => `${f.wicketNumber}-${f.runs} (${f.batter}, ${f.overs} ov)`)
      .join(', ');
    const ans = `Cycle ${facts.cycle} Innings ${currentCard.innings}: ${currentCard.score.wickets} wicket(s) fallen. Recent dismissals: ${fows}.`;
    return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
  }

  // 8. Current batters / bowler / score / run rate
  if (/(score|runs|overs|run\s*rate|batting|bowling|crease|striker|status|summary|how\s+is)/i.test(ql)) {
    const battersText = facts.currentBatters
      ? ` At the crease: ${facts.currentBatters[0]} & ${facts.currentBatters[1]}; bowler: ${facts.currentBowler}.`
      : '';
    const targetText =
      facts.target !== null
        ? ` Target: ${facts.target} (need ${facts.requiredRuns} off ${facts.ballsRemaining} balls).`
        : '';
    const ans = `Cycle ${facts.cycle}, Innings ${currentCard.innings}: ${currentCard.battingTeam} is ${currentCard.score.runs}/${currentCard.score.wickets} in ${currentCard.score.overs} overs (RR ${currentCard.score.runRate}).${battersText}${targetText}`;
    return { kind: 'answered', answer: ans, factsSummary: ans, allowedNumbers: allAllowed };
  }

  return {
    kind: 'unmatched',
    answer: STANDARD_REFUSAL,
    allowedNumbers: allAllowed,
  };
}

const ASK_PHRASE_SYSTEM_PROMPT = `You are a sports-desk cricket statistician.
Rewrite the provided verified match fact into 1-2 clear, natural sentences answering the user's question.
STRICT RULES:
- Use ONLY numbers that appear in the provided verified fact.
- NEVER invent, estimate, round, or calculate any new numbers.
- If the verified fact cannot answer the question, reply exactly: REFUSE`;

export class AskMatchService {
  constructor(
    private readonly provider: AiProvider | null,
    private readonly model: string,
    private readonly timeoutMs = 3000
  ) {}

  async answerQuestion(question: string, facts: MatchScorecardFacts): Promise<string> {
    const evalResult = evaluateAskDeterministically(question, facts);

    if (evalResult.kind === 'refused') {
      return evalResult.answer;
    }

    if (evalResult.kind === 'unmatched') {
      if (!this.provider) {
        return STANDARD_REFUSAL;
      }
      // Let LLM inspect the grounded facts JSON only to see if the question maps to a stored fact,
      // while enforcing strict numeric validation & REFUSE fallback.
      try {
        const res = await this.provider.generateText({
          model: this.model,
          systemInstruction: ASK_PHRASE_SYSTEM_PROMPT,
          prompt: `Verified Match Facts JSON: ${JSON.stringify({
            cycle: facts.cycle,
            currentInnings: facts.currentInnings,
            status: facts.status,
            target: facts.target,
            requiredRuns: facts.requiredRuns,
            ballsRemaining: facts.ballsRemaining,
            currentScore: facts.currentScore,
            innings: facts.innings.map((i) => ({
              innings: i.innings,
              battingTeam: i.battingTeam,
              score: i.score,
              extras: i.extras,
              fours: i.fours,
              sixes: i.sixes,
              topBatters: [...i.batters].sort((a, b) => b.runs - a.runs).slice(0, 5),
              bowlers: i.bowlers,
            })),
          })}\nQuestion: ${question}\nReply REFUSE if not directly answerable from the JSON.`,
          maxOutputTokens: 120,
          temperature: 0,
          timeoutMs: this.timeoutMs,
        });

        const text = res.text.trim();
        if (!text || /\bREFUSE\b/i.test(text)) {
          return STANDARD_REFUSAL;
        }
        if (
          evalResult.allowedNumbers &&
          verifyAnswerNumbersAgainstAllowed(text, evalResult.allowedNumbers)
        ) {
          return text;
        }
        log.warn('Rejected unmatched Ask LLM response due to ungrounded number');
      } catch (err) {
        log.warn('Ask LLM fallback to refusal on error', { err });
      }
      return STANDARD_REFUSAL;
    }

    // evalResult.kind === 'answered'
    if (!this.provider || !evalResult.factsSummary || !evalResult.allowedNumbers) {
      return evalResult.answer;
    }

    try {
      const res = await this.provider.generateText({
        model: this.model,
        systemInstruction: ASK_PHRASE_SYSTEM_PROMPT,
        prompt: `Question: ${question}\nVerified Fact: ${evalResult.factsSummary}`,
        maxOutputTokens: 110,
        temperature: 0.2,
        timeoutMs: this.timeoutMs,
      });

      const phrased = res.text.trim();
      if (
        phrased &&
        !/\bREFUSE\b/i.test(phrased) &&
        verifyAnswerNumbersAgainstAllowed(phrased, evalResult.allowedNumbers)
      ) {
        return phrased;
      }
      log.warn('Ask LLM phrasing failed numeric verification; returning deterministic answer');
    } catch (err) {
      log.warn('Ask LLM phrasing timed out/failed; returning deterministic answer', { err });
    }

    return evalResult.answer;
  }
}
