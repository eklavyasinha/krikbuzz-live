import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { createLogger } from '../../utils/logger.js';

const log = createLogger('ai:provider');

export interface AiGenerationRequest {
  model: string;
  systemInstruction: string;
  prompt: string;
  maxOutputTokens: number;
  temperature?: number;
  timeoutMs: number;
}

export interface AiGenerationResult {
  text: string;
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AiProvider {
  readonly name: string;
  generateText(req: AiGenerationRequest): Promise<AiGenerationResult>;
}

export class GeminiAiProvider implements AiProvider {
  readonly name = 'gemini';
  private readonly apiKey: string;
  private readonly clientsByTimeout = new Map<number, GoogleGenAI>();

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private getClient(serverTimeoutMs: number): GoogleGenAI {
    let client = this.clientsByTimeout.get(serverTimeoutMs);
    if (!client) {
      client = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: { timeout: serverTimeoutMs },
      });
      this.clientsByTimeout.set(serverTimeoutMs, client);
    }
    return client;
  }

  async generateText(req: AiGenerationRequest): Promise<AiGenerationResult> {
    const started = Date.now();
    // Gemini API enforces a minimum 10,000ms X-Server-Timeout header; keep httpOptions.timeout >= 10s
    const serverTimeoutMs = Math.max(10_000, req.timeoutMs);
    const client = this.getClient(serverTimeoutMs);

    const runWithClientTimeout = async <T>(promise: Promise<T>): Promise<T> => {
      if (req.timeoutMs >= serverTimeoutMs) {
        return promise;
      }
      return Promise.race([
        promise,
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`Gemini client timeout after ${req.timeoutMs}ms`)),
            req.timeoutMs
          )
        ),
      ]);
    };

    try {
      // Gemma models advertise generateContent (with ThinkingLevel.MINIMAL to avoid thinking-token exhaustion);
      // Gemini models work with both generateContent and interactions.create.
      if (req.model.startsWith('gemma-')) {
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

      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(req.timeoutMs),
      });

      if (!res.ok) {
        const rawErr = await res.text().catch(() => '');
        const detail = rawErr.replace(/\s+/g, ' ').slice(0, 240);
        if (res.status === 429) {
          throw new Error(`429 Groq quota/rate limit on ${req.model}: ${detail}`);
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
        throw new Error(`504 DEADLINE_EXCEEDED Groq timeout after ${req.timeoutMs}ms on ${req.model}`);
      }
      log.warn('Groq call failed', { model: req.model, err });
      throw err;
    }
  }
}

export function createAiProvider(
  mode: 'gemini' | 'groq' | 'mock' | 'disabled',
  apiKeyOrKeys?: string | { geminiApiKey?: string; groqApiKey?: string }
): AiProvider | null {
  if (mode === 'disabled') return null;
  if (mode === 'mock') return new MockAiProvider();
  const geminiKey = typeof apiKeyOrKeys === 'string' ? apiKeyOrKeys : apiKeyOrKeys?.geminiApiKey;
  const groqKey = typeof apiKeyOrKeys === 'string' ? undefined : apiKeyOrKeys?.groqApiKey;

  if (mode === 'groq') {
    if (!groqKey) {
      log.info('GROQ_API_KEY not set; Groq failover provider inactive');
      return null;
    }
    return new GroqAiProvider(groqKey);
  }

  if (!geminiKey) {
    log.warn('GEMINI_API_KEY not set; Gemini AI provider disabled and deterministic fallback active');
    return null;
  }
  return new GeminiAiProvider(geminiKey);
}

export interface CommentaryChainEnv {
  AI_COMMENTARY_PROVIDER: 'gemini' | 'groq' | 'mock' | 'disabled';
  commentaryModelList: string[];
  AI_COMMENTARY_RPM: number;
  AI_COMMENTARY_TIMEOUT_MS: number;
  groqModelList: string[];
  AI_GROQ_RPM: number;
  AI_GROQ_TIMEOUT_MS: number;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
}

export function buildCommentaryProviderEntries(
  env: CommentaryChainEnv,
  opts?: { useMock?: boolean }
): Array<{ provider: AiProvider; models: string[]; maxRpm: number; timeoutMs: number }> {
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

  const geminiEntry = env.GEMINI_API_KEY
    ? {
        provider: new GeminiAiProvider(env.GEMINI_API_KEY),
        models: env.commentaryModelList,
        maxRpm: env.AI_COMMENTARY_RPM,
        timeoutMs: env.AI_COMMENTARY_TIMEOUT_MS,
      }
    : null;

  const groqEntry = env.GROQ_API_KEY
    ? {
        provider: new GroqAiProvider(env.GROQ_API_KEY),
        models: env.groqModelList,
        maxRpm: env.AI_GROQ_RPM,
        timeoutMs: env.AI_GROQ_TIMEOUT_MS,
      }
    : null;

  if (!groqEntry) {
    log.info('GROQ_API_KEY not set; commentary running without Groq failover');
  }

  const ordered =
    env.AI_COMMENTARY_PROVIDER === 'groq'
      ? [groqEntry, geminiEntry]
      : [geminiEntry, groqEntry];

  return ordered.filter(
    (entry): entry is NonNullable<typeof entry> => entry !== null
  );
}
