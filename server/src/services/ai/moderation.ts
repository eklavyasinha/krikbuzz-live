import { createLogger } from '../../utils/logger.js';
import type { AiProvider } from './provider.js';

const log = createLogger('ai:moderation');

const CLEAR_ABUSE_PATTERNS: RegExp[] = [
  /\b(kill\s+yourself|kys|go\s+die|murder\s+you|rape\s+you)\b/i,
  /\b(f+u+c+k\s+you|b+i+t+c+h|c+u+n+t|w+h+o+r+e|s+l+u+t|a+s+s+h+o+l+e|m+o+t+h+e+r+f+u+c+k+e+r)\b/i,
  /\b(n+i+g+g+[ae]r|f+a+g+g*o+t|k+i+k+e|p+a+k+i|c+h+i+n+k|r+e+t+a+r+d)\b/i,
  /\b(madarchod|behenchod|bhenchod|chutiya|gandu|randi|harami)\b/i,
  /(.)\1{14,}/i, // Extreme repeated-character spam
];

const SAFE_CRICKET_IDIOMS: RegExp[] = [
  /\bchink\s+in\s+(?:the|their|his|her|its)?\s*(?:batting\s+|bowling\s+)?armou?r\b/gi,
];

export function checkLocalAbuse(text: string): { abusive: boolean; reason?: string } {
  const normalized = text.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  const urlMatches = normalized.match(/https?:\/\/\S+/gi);
  if (urlMatches && urlMatches.length >= 3) {
    return { abusive: true, reason: 'Blocked by local spam filter' };
  }

  let sanitizedForIdioms = normalized;
  for (const idiom of SAFE_CRICKET_IDIOMS) {
    sanitizedForIdioms = sanitizedForIdioms.replace(idiom, ' ');
  }

  for (const pattern of CLEAR_ABUSE_PATTERNS) {
    if (pattern.test(sanitizedForIdioms)) {
      return { abusive: true, reason: 'Blocked by local abuse filter' };
    }
  }
  return { abusive: false };
}

export interface ModerationVerdict {
  allowed: boolean;
  source: 'local' | 'ai' | 'fallback';
  reason?: string;
}

const MODERATION_SYSTEM_PROMPT = `You are a chat safety moderator for a live cricket fan room.
Classify whether the fan message is abusive (profanity directed at people, slurs, hate speech, harassment, threats, sexual toxicity, or spam/scam links).
Friendly cricket banter like "great six!", "what a catch", "unlucky bowler", "team will bounce back" is ALLOWED.
Reply ONLY with valid JSON: {"abusive": true|false, "reason": "short reason"}.`;

export class ChatModerationService {
  constructor(
    private readonly provider: AiProvider | null,
    private readonly model: string,
    private readonly timeoutMs = 2500
  ) {}

  async moderate(text: string): Promise<ModerationVerdict> {
    const localResult = checkLocalAbuse(text);
    if (localResult.abusive) {
      return {
        allowed: false,
        source: 'local',
        reason: localResult.reason,
      };
    }

    if (!this.provider) {
      return { allowed: true, source: 'fallback' };
    }

    try {
      const result = await this.provider.generateText({
        model: this.model,
        systemInstruction: MODERATION_SYSTEM_PROMPT,
        prompt: `Message to moderate: ${JSON.stringify(text)}`,
        maxOutputTokens: 60,
        temperature: 0,
        timeoutMs: this.timeoutMs,
      });

      const parsed = parseModerationJson(result.text);
      if (parsed === null) {
        log.warn('Unparseable AI moderation response; falling back to local check', {
          raw: result.text.slice(0, 80),
        });
        return { allowed: true, source: 'fallback' };
      }

      return {
        allowed: !parsed.abusive,
        source: 'ai',
        reason: parsed.abusive ? parsed.reason || 'Blocked by AI moderation' : undefined,
      };
    } catch (err) {
      log.warn('AI moderation unavailable or timed out; falling back to local pre-filter', {
        err,
      });
      return { allowed: true, source: 'fallback' };
    }
  }
}

export function parseModerationJson(raw: string): { abusive: boolean; reason?: string } | null {
  const cleaned = raw
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  const candidate = match ? match[0] : cleaned;

  try {
    const obj = JSON.parse(candidate) as { abusive?: unknown; reason?: unknown };
    if (typeof obj.abusive === 'boolean') {
      return {
        abusive: obj.abusive,
        reason: typeof obj.reason === 'string' ? obj.reason : undefined,
      };
    }
  } catch {
    if (/\bBLOCK\b|\bABUSIVE\b/i.test(cleaned)) {
      return { abusive: true, reason: 'Flagged by AI moderation' };
    }
    if (/\bALLOW\b|\bSAFE\b/i.test(cleaned)) {
      return { abusive: false };
    }
  }
  return null;
}
