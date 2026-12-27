import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { createLogger } from '../../utils/logger.js';
import type { ModelQuotaSpec } from './quotaBudget.js';

const log = createLogger('ai:provider');

export interface AiGenerationRequest {
  model: string;
  systemInstruction: string;
  prompt: string;
  maxOutputTokens: number;
  temperature?: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface AiGenerationResult {
  text: string;
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  externalRemainingDaily?: number;
}

export interface AiProvider {
  readonly name: string;
  generateText(req: AiGenerationRequest): Promise<AiGenerationResult>;
}

export class GeminiAiProvider implements AiProvider {
  readonly name = 'gemini';
  private readonly apiKey: string;
  private readonly clientsByKey = new Map<string, GoogleGenAI>();

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private getClient(serverTimeoutMs: number, useBetaApi = false): GoogleGenAI {
    const cacheKey = `${serverTimeoutMs}:${useBetaApi ? 'v1beta' : 'v1'}`;
    let client = this.clientsByKey.get(cacheKey);
    if (!client) {
      client = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: useBetaApi
          ? { timeout: serverTimeoutMs, apiVersion: 'v1beta' }
          : { timeout: serverTimeoutMs },
      });
      this.clientsByKey.set(cacheKey, client);
    }
    return client;
  }

  async generateText(req: AiGenerationRequest): Promise<AiGenerationResult> {
    const started = Date.now();
    // Gemini API enforces a minimum 10,000ms X-Server-Timeout header; keep httpOptions.timeout >= 10s
    const serverTimeoutMs = Math.max(10_000, req.timeoutMs);
    const useBetaApi = /-(?:latest|preview)$/i.test(req.model);
    const client = this.getClient(serverTimeoutMs, useBetaApi);

    const runWithClientTimeout = async <T>(promise: Promise<T>): Promise<T> => {
      if (req.signal?.aborted) {
        throw new Error(`Aborted call for ${req.model}`);
      }
      return Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`Gemini client timeout after ${req.timeoutMs}ms`)),
            req.timeoutMs
          );
          const onAbort = () => {
            clearTimeout(timer);
            reject(new Error(`Gemini call aborted for ${req.model}`));
          };
          if (req.signal) {
            req.signal.addEventListener('abort', onAbort, { once: true });
          }
        }),
      ]);
    };

    try {
      // Gemma models and Flash commentary failover models run fastest (~700-1400ms) on generateContent + MINIMAL thinking.
      const useFastGenerateContent =
        req.model.startsWith('gemma-') ||
        req.model === 'gemini-3.5-flash-lite' ||
        useBetaApi;
      if (useFastGenerateContent) {
        const res = await runWithClientTimeout(
          client.models.generateContent({
            model: req.model,
            contents: req.prompt,
            config: {
              systemInstruction: req.systemInstruction,
              maxOutputTokens: Math.max(96, req.maxOutputTokens),
              temperature: req.temperature ?? 0.3,
              thinkingConfig: {
                thinkingLevel: ThinkingLevel.MINIMAL,
              },
            },
          })
        );

        const text = (res.text ?? '').trim();
        if (!text) {
          throw new Error(`Empty response from model ${req.model}`);
        }

        const usage = res.usageMetadata;
        return {
          text,
          model: req.model,
          latencyMs: Date.now() - started,
          inputTokens: usage?.promptTokenCount ?? 0,
          outputTokens: usage?.candidatesTokenCount ?? 0,
          totalTokens: usage?.totalTokenCount ?? 0,
        };
      }

      const interaction = await runWithClientTimeout(
        client.interactions.create({
          model: req.model,
          input: req.prompt,
          system_instruction: req.systemInstruction,
          store: false,
          generation_config: {
            max_output_tokens: Math.max(100, req.maxOutputTokens),
            temperature: req.temperature ?? 0.3,
            thinking_level: 'minimal',
          },
        })
      );

      const text = (interaction.output_text ?? '').trim();
      if (!text) {
        throw new Error(`Empty response from model ${req.model}`);
      }

      const usage = interaction.usage;
      return {
        text,
        model: req.model,
        latencyMs: Date.now() - started,
        inputTokens: usage?.total_input_tokens ?? 0,
        outputTokens: usage?.total_output_tokens ?? 0,
        totalTokens: usage?.total_tokens ?? 0,
      };
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (err && typeof err === 'object' && 'status' in err && Number((err as { status?: number }).status) === 429) {
        const isPerDay = /PerDay|requests per day|tokens per day/i.test(rawMsg);
        const delayMatch = rawMsg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
        const retryMs = delayMatch ? Number(delayMatch[1]) * 1000 : undefined;
        const enriched = `${isPerDay ? '429 RPD_EXHAUSTED' : '429'} ${retryMs ? `RETRY_AFTER_MS=${retryMs} ` : ''}${rawMsg}`;
        log.warn('Gemini generation rate-limited', {
          model: req.model,
          isPerDay,
          retryMs,
          latencyMs: Date.now() - started,
        });
        throw new Error(enriched);
      }
      log.warn('Gemini generation call failed', {
        model: req.model,
        latencyMs: Date.now() - started,
        err,
      });
      throw err;
    }
  }
}

export class MockAiProvider implements AiProvider {
  readonly name: string;

  constructor(
    private readonly handler?: (req: AiGenerationRequest) => Promise<string> | string,
    name = 'mock'
  ) {
    this.name = name;
  }

  async generateText(req: AiGenerationRequest): Promise<AiGenerationResult> {
    const started = Date.now();
    const text = this.handler
      ? await Promise.race([
          Promise.resolve(this.handler(req)),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Mock AI timed out after ${req.timeoutMs}ms`)), req.timeoutMs)
          ),
        ])
      : 'Crisp stroke into the gap as the fielding side tightens the ring.';
    return {
      text,
      model: req.model,
      latencyMs: Date.now() - started,
      inputTokens: Math.ceil(req.prompt.length / 4),
      outputTokens: Math.ceil(text.length / 4),
      totalTokens: Math.ceil((req.prompt.length + text.length) / 4),
    };
  }
}

export class GroqAiProvider implements AiProvider {
  readonly name = 'groq';

  constructor(
    private readonly apiKey: string,
    private readonly endpoint = 'https://api.groq.com/openai/v1/chat/completions'
  ) {}

  async generateText(req: AiGenerationRequest): Promise<AiGenerationResult> {
    const started = Date.now();
    try {
      const isGptOss = req.model.startsWith('openai/gpt-oss-');
      const payload: Record<string, unknown> = {
        model: req.model,
        messages: [
          { role: 'system', content: req.systemInstruction },
          { role: 'user', content: req.prompt },
        ],
        max_tokens: isGptOss ? Math.max(320, req.maxOutputTokens) : Math.max(110, req.maxOutputTokens),
        temperature: req.temperature ?? 0.35,
      };
      if (isGptOss) {
        payload.reasoning_effort = 'low';
        payload.include_reasoning = false;
      }

      const timeoutSig = AbortSignal.timeout(req.timeoutMs);
      const signal = req.signal ? AbortSignal.any([timeoutSig, req.signal]) : timeoutSig;
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal,
      });

      if (!res.ok) {
        const rawErr = await res.text().catch(() => '');
        const detail = rawErr.replace(/\s+/g, ' ').slice(0, 240);
        if (res.status === 429) {
          const rpdRem = res.headers.get('x-ratelimit-remaining-requests');
          const resetReq = res.headers.get('x-ratelimit-reset-requests');
          const retrySec = Number(res.headers.get('retry-after'));
          const retryTag =
            Number.isFinite(retrySec) && retrySec > 0
              ? ` RETRY_AFTER_MS=${Math.ceil(retrySec * 1000)}`
              : '';
          const isDaily =
            rpdRem === '0' || /requests per day|\bRPD\b|tokens per day|\bTPD\b/i.test(detail);
          throw new Error(
            `429 ${isDaily ? 'RPD_EXHAUSTED ' : ''}${retryTag} Groq quota/rate limit on ${req.model}${resetReq ? ` (reset=${resetReq})` : ''}: ${detail}`
          );
        }
        if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 500) {
          throw new Error(`${res.status} UNAVAILABLE Groq upstream on ${req.model}: ${detail}`);
        }
        throw new Error(`Groq HTTP ${res.status} on ${req.model}: ${detail}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const text = (data.choices?.[0]?.message?.content ?? '').trim();
      if (!text) {
        throw new Error(`Empty response from Groq model ${req.model}`);
      }

      const inputTokens = data.usage?.prompt_tokens ?? 0;
      const outputTokens = data.usage?.completion_tokens ?? 0;
      const totalTokens = data.usage?.total_tokens ?? inputTokens + outputTokens;

      return {
        text,
        model: req.model,
        latencyMs: Date.now() - started,
        inputTokens,
        outputTokens,
        totalTokens,
      };
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new Error(`504 DEADLINE_EXCEEDED Groq timeout/abort after ${req.timeoutMs}ms on ${req.model}`);
      }
      log.warn('Groq call failed', { model: req.model, err });
      throw err;
    }
  }
}

export class OpenRouterAiProvider implements AiProvider {
  readonly name = 'openrouter';

  constructor(
    private readonly apiKey: string,
    private readonly appBaseUrl = 'https://krikbuzz-live-0dki.onrender.com',
    private readonly endpoint = 'https://openrouter.ai/api/v1/chat/completions'
  ) {}

  async generateText(req: AiGenerationRequest): Promise<AiGenerationResult> {
    const started = Date.now();
    try {
      const payload: Record<string, unknown> = {
        model: req.model,
        messages: [
          { role: 'system', content: req.systemInstruction },
          { role: 'user', content: req.prompt },
        ],
        max_tokens: Math.max(180, req.maxOutputTokens),
        temperature: req.temperature ?? 0.35,
        // Disable hidden chain-of-thought so free Nemotron/reasoning models emit commentary cleanly in message.content
        reasoning: { enabled: false },
      };

      const timeoutSig = AbortSignal.timeout(req.timeoutMs);
      const signal = req.signal ? AbortSignal.any([timeoutSig, req.signal]) : timeoutSig;
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          'HTTP-Referer': this.appBaseUrl,
          'X-Title': 'Krikbuzz Live',
        },
        body: JSON.stringify(payload),
        signal,
      });

      const remHeader = res.headers.get('x-ratelimit-remaining');
      const resetHeader = res.headers.get('x-ratelimit-reset');

      if (!res.ok) {
        const rawErr = await res.text().catch(() => '');
        const detail = rawErr.replace(/\s+/g, ' ').slice(0, 260);
        if (res.status === 429 || res.status === 402) {
          const isDaily =
            remHeader === '0' ||
            /free-models-per-day|per day|\bRPD\b|daily limit/i.test(detail);
          let retryMsTag = '';
          if (resetHeader && Number.isFinite(Number(resetHeader))) {
            const deltaMs = Number(resetHeader) > 1e12
              ? Number(resetHeader) - Date.now()
              : Number(resetHeader) * 1000 - Date.now();
            if (deltaMs > 1000 && deltaMs < 180_000) {
              retryMsTag = ` RETRY_AFTER_MS=${Math.ceil(deltaMs)}`;
            }
          }
          throw new Error(
            `429 ${isDaily ? 'RPD_EXHAUSTED ' : ''}OpenRouter quota/rate limit on ${req.model}${retryMsTag}: ${detail}`
          );
        }
        if (res.status === 502 || res.status === 503 || res.status === 504 || res.status === 500) {
          throw new Error(`${res.status} UNAVAILABLE OpenRouter upstream on ${req.model}: ${detail}`);
        }
        throw new Error(`OpenRouter HTTP ${res.status} on ${req.model}: ${detail}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const rawText = (data.choices?.[0]?.message?.content ?? '').trim();
      const text = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      if (!text) {
        throw new Error(`Empty response from OpenRouter model ${req.model}`);
      }

      const inputTokens = data.usage?.prompt_tokens ?? 0;
      const outputTokens = data.usage?.completion_tokens ?? 0;
      const totalTokens = data.usage?.total_tokens ?? inputTokens + outputTokens;

      return {
        text,
        model: req.model,
        latencyMs: Date.now() - started,
        inputTokens,
        outputTokens,
        totalTokens,
      };
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new Error(`504 DEADLINE_EXCEEDED OpenRouter timeout/abort after ${req.timeoutMs}ms on ${req.model}`);
      }
      log.warn('OpenRouter call failed', { model: req.model, err });
      throw err;
    }
  }
}

export async function fetchOpenRouterKeyQuota(
  apiKey: string
): Promise<{ limit: number; used: number; remaining: number; isFreeTier: boolean } | null> {
  try {
    const res = await fetch('https://openrouter.ai/api/v1/auth/key', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      data?: {
        is_free_tier?: boolean;
        free_model_daily_requests?: { limit?: number; used?: number; remaining?: number };
      };
    };
    const daily = json.data?.free_model_daily_requests;
    if (!daily || typeof daily.limit !== 'number') return null;
    return {
      limit: daily.limit,
      used: daily.used ?? 0,
      remaining: daily.remaining ?? Math.max(0, daily.limit - (daily.used ?? 0)),
      isFreeTier: Boolean(json.data?.is_free_tier ?? true),
    };
  } catch {
    return null;
  }
}

export function createAiProvider(
  mode: 'gemini' | 'groq' | 'openrouter' | 'mock' | 'disabled',
  apiKeyOrKeys?: string | { geminiApiKey?: string; groqApiKey?: string; openRouterApiKey?: string }
): AiProvider | null {
  if (mode === 'disabled') return null;
  if (mode === 'mock') return new MockAiProvider();
  const geminiKey = typeof apiKeyOrKeys === 'string' ? apiKeyOrKeys : apiKeyOrKeys?.geminiApiKey;
  const groqKey = typeof apiKeyOrKeys === 'string' ? undefined : apiKeyOrKeys?.groqApiKey;
  const openRouterKey = typeof apiKeyOrKeys === 'string' ? undefined : apiKeyOrKeys?.openRouterApiKey;

  if (mode === 'groq') {
    if (!groqKey) {
      log.info('GROQ_API_KEY not set; Groq failover provider inactive');
      return null;
    }
    return new GroqAiProvider(groqKey);
  }

  if (mode === 'openrouter') {
    if (!openRouterKey) {
      log.info('OPENROUTER_API_KEY not set; OpenRouter failover provider inactive');
      return null;
    }
    return new OpenRouterAiProvider(openRouterKey);
  }

  if (!geminiKey) {
    log.warn('GEMINI_API_KEY not set; Gemini AI provider disabled and deterministic fallback active');
    return null;
  }
  return new GeminiAiProvider(geminiKey);
}

export interface CommentaryChainEnv {
  AI_COMMENTARY_PROVIDER: 'gemini' | 'groq' | 'openrouter' | 'mock' | 'disabled';
  commentaryModelList: string[];
  AI_COMMENTARY_RPM: number;
  AI_COMMENTARY_TIMEOUT_MS: number;
  groqModelList: string[];
  AI_GROQ_RPM: number;
  AI_GROQ_TIMEOUT_MS: number;
  openRouterModelList?: string[];
  AI_OPENROUTER_RPM?: number;
  AI_OPENROUTER_TIMEOUT_MS?: number;
  AI_OPENROUTER_DAILY_LIMIT?: number;
  APP_BASE_URL?: string;
  flashCommentaryModelList?: string[];
  AI_FLASH_COMMENTARY_RPM?: number;
  AI_FLASH_COMMENTARY_TIMEOUT_MS?: number;
  AI_GROQ_COMMENTARY_DAILY_PER_MODEL?: number;
  AI_FLASH_LITE_DAILY?: number;
  AI_FLASH_PREVIEW_DAILY?: number;
  AI_MODERATION_MODEL?: string;
  AI_ASK_MODEL?: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
}

export function buildDefaultQuotaSpecs(env: CommentaryChainEnv): ModelQuotaSpec[] {
  if (env.AI_COMMENTARY_PROVIDER === 'mock' || env.AI_COMMENTARY_PROVIDER === 'disabled') {
    return [];
  }

  const specs: ModelQuotaSpec[] = [];
  if (env.GEMINI_API_KEY) {
    const safeGemma = env.commentaryModelList.filter((m) => m !== 'gemma-4-31b-it');
    for (const model of safeGemma.length > 0 ? safeGemma : ['gemma-4-26b-a4b-it']) {
      specs.push({
        provider: 'gemini',
        model,
        dailyLimit: 14_000,
        pacingMode: 'unpaced',
        resetWindow: 'utc',
        allowedPriorities: 'all',
      });
    }
  }

  if (env.GROQ_API_KEY) {
    const groqDailyCap = env.AI_GROQ_COMMENTARY_DAILY_PER_MODEL ?? 80;
    for (const model of env.groqModelList) {
      specs.push({
        provider: 'groq',
        model,
        dailyLimit: groqDailyCap,
        pacingMode: 'ist_weighted',
        resetWindow: 'rolling',
        keepShrinkProtected: true,
        disableFailoverBurst: true,
        hourlyCap: 5,
        minDailyBuffer: Math.min(4, groqDailyCap),
        allowedPriorities: 'high_only',
      });
    }
  }

  if (env.OPENROUTER_API_KEY) {
    // OpenRouter free accounts share 50 RPD across all :free models -> spread remaining across 20:00-22:00 IST + walkthrough
    const orDailyCap = env.AI_OPENROUTER_DAILY_LIMIT ?? 40;
    const orHourCap = 6;
    for (const model of env.openRouterModelList ?? []) {
      specs.push({
        provider: 'openrouter',
        model,
        dailyLimit: orDailyCap,
        sharedProviderDailyCap: orDailyCap,
        sharedProviderHourlyCap: orHourCap,
        pacingMode: 'ist_weighted',
        resetWindow: 'utc',
        keepShrinkProtected: true,
        disableFailoverBurst: true,
        preSubmitReserveFraction: 0.45,
        postSubmitReserveFraction: 0.15,
        hourlyCap: orHourCap,
        minDailyBuffer: Math.min(4, orDailyCap),
        allowedPriorities: 'high_only',
        allowRoutineSurplus: false,
      });
    }
  }

  if (env.GEMINI_API_KEY) {
    const reservedAskMod = new Set([env.AI_MODERATION_MODEL, env.AI_ASK_MODEL].filter(Boolean));
    for (const model of env.flashCommentaryModelList ?? []) {
      // Hard safeguard: never allow commentary to consume dedicated Moderation/Ask reserve or duplicate alias
      if (reservedAskMod.has(model) || model === 'gemini-flash-lite-latest') continue;
      // Reserve Flash pool strictly for High-Impact Key Moments on Google's Pacific-day (08:00 UTC) clock
      const isPreview = model.includes('preview');
      const flashDailyCap = isPreview
        ? env.AI_FLASH_PREVIEW_DAILY ?? 16
        : env.AI_FLASH_LITE_DAILY ?? 400;
      specs.push({
        provider: 'gemini-flash',
        model,
        dailyLimit: flashDailyCap,
        pacingMode: isPreview ? 'ist_weighted' : 'pst_ist_weighted',
        resetWindow: 'pst',
        keepShrinkProtected: true,
        disableFailoverBurst: isPreview,
        preSubmitReserveFraction: isPreview ? 0.375 : undefined,
        postSubmitReserveFraction: isPreview ? 0.125 : undefined,
        hourlyCap: isPreview ? 2 : Math.max(25, Math.ceil(flashDailyCap / 4)),
        minDailyBuffer: isPreview ? 1 : Math.min(10, flashDailyCap),
        allowedPriorities: 'high_only',
        allowRoutineSurplus: false,
      });
    }
  }

  return specs;
}

export function buildCommentaryProviderEntries(
  env: CommentaryChainEnv,
  opts?: { useMock?: boolean }
): Array<{
  provider: AiProvider;
  models: string[];
  maxRpm: number;
  timeoutMs: number;
  spreadLoadEvenly?: boolean;
}> {
  if (opts?.useMock || env.AI_COMMENTARY_PROVIDER === 'mock') {
    return [
      {
        provider: new MockAiProvider(),
        models: env.commentaryModelList,
        maxRpm: env.AI_COMMENTARY_RPM,
        timeoutMs: env.AI_COMMENTARY_TIMEOUT_MS,
      },
    ];
  }

  if (env.AI_COMMENTARY_PROVIDER === 'disabled') {
    return [];
  }

  const reservedModels = new Set([env.AI_MODERATION_MODEL, env.AI_ASK_MODEL].filter(Boolean));
  const safeFlashModels = (env.flashCommentaryModelList ?? []).filter(
    (m) => !reservedModels.has(m) && m !== 'gemini-flash-lite-latest'
  );
  const safeGemmaModels = env.commentaryModelList.filter((m) => m !== 'gemma-4-31b-it');
  const resolvedGemmaModels = safeGemmaModels.length > 0 ? safeGemmaModels : ['gemma-4-26b-a4b-it'];

  const geminiEntry = env.GEMINI_API_KEY
    ? {
        provider: new GeminiAiProvider(env.GEMINI_API_KEY),
        models: resolvedGemmaModels,
        maxRpm: env.AI_COMMENTARY_RPM,
        timeoutMs: env.AI_COMMENTARY_TIMEOUT_MS,
        spreadLoadEvenly: false,
      }
    : null;

  const groqEntry = env.GROQ_API_KEY
    ? {
        provider: new GroqAiProvider(env.GROQ_API_KEY),
        models: env.groqModelList,
        maxRpm: env.AI_GROQ_RPM,
        timeoutMs: env.AI_GROQ_TIMEOUT_MS,
        spreadLoadEvenly: true,
      }
    : null;

  const openRouterEntry =
    env.OPENROUTER_API_KEY && (env.openRouterModelList?.length ?? 0) > 0
      ? {
          provider: new OpenRouterAiProvider(env.OPENROUTER_API_KEY, env.APP_BASE_URL),
          models: env.openRouterModelList!,
          maxRpm: env.AI_OPENROUTER_RPM ?? 18,
          timeoutMs: env.AI_OPENROUTER_TIMEOUT_MS ?? 8000,
          spreadLoadEvenly: true,
        }
      : null;

  const flashOverflowEntry =
    env.GEMINI_API_KEY && safeFlashModels.length > 0
      ? {
          provider: new GeminiAiProvider(env.GEMINI_API_KEY),
          providerNameOverride: 'gemini-flash',
          models: safeFlashModels,
          maxRpm: env.AI_FLASH_COMMENTARY_RPM ?? 14,
          timeoutMs: env.AI_FLASH_COMMENTARY_TIMEOUT_MS ?? 9000,
          spreadLoadEvenly: true,
        }
      : null;

  // Tag flash overflow provider name distinctly so its quota pool tracks independently from Gemma
  const normalizedFlashEntry = flashOverflowEntry
    ? {
        provider: {
          name: 'gemini-flash',
          generateText: (req: AiGenerationRequest) =>
            flashOverflowEntry.provider.generateText(req),
        },
        models: flashOverflowEntry.models,
        maxRpm: flashOverflowEntry.maxRpm,
        timeoutMs: flashOverflowEntry.timeoutMs,
        spreadLoadEvenly: true,
      }
    : null;

  if (!groqEntry) {
    log.info('GROQ_API_KEY not set; commentary running without Groq pool');
  }
  if (!openRouterEntry) {
    log.info('OPENROUTER_API_KEY not set; commentary running without OpenRouter pool');
  }

  // Pool order: Gemma 26B -> Flash pool -> Groq pool -> OpenRouter :free pool (or explicit override)
  const ordered =
    env.AI_COMMENTARY_PROVIDER === 'groq'
      ? [groqEntry, openRouterEntry, geminiEntry, normalizedFlashEntry]
      : env.AI_COMMENTARY_PROVIDER === 'openrouter'
        ? [openRouterEntry, geminiEntry, normalizedFlashEntry, groqEntry]
        : [geminiEntry, normalizedFlashEntry, groqEntry, openRouterEntry];

  return ordered.filter(
    (entry): entry is NonNullable<typeof entry> => entry !== null
  );
}
