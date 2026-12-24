import { GoogleGenAI } from '@google/genai';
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
  private readonly client: GoogleGenAI;

  constructor(apiKey: string) {
    this.client = new GoogleGenAI({ apiKey });
  }

  async generateText(req: AiGenerationRequest): Promise<AiGenerationResult> {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), req.timeoutMs);

    try {
      const interaction = await Promise.race([
        this.client.interactions.create({
          model: req.model,
          input: req.prompt,
          system_instruction: req.systemInstruction,
          store: false,
          generation_config: {
            max_output_tokens: req.maxOutputTokens,
            temperature: req.temperature ?? 0.3,
          },
        }),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () => {
            reject(new Error(`Gemini request timed out after ${req.timeoutMs}ms`));
          });
        }),
      ]);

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
    } finally {
      clearTimeout(timer);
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
