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
  readonly name = 'mock';

  constructor(
    private readonly handler?: (req: AiGenerationRequest) => Promise<string> | string
  ) {}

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

export function createAiProvider(
  mode: 'gemini' | 'mock' | 'disabled',
  geminiApiKey?: string
): AiProvider | null {
  if (mode === 'disabled') return null;
  if (mode === 'mock') return new MockAiProvider();
  if (!geminiApiKey) {
    log.warn('GEMINI_API_KEY not set; AI provider disabled and deterministic fallback active');
    return null;
  }
  return new GeminiAiProvider(geminiApiKey);
}
