import OpenAI from 'openai';

export type LoggerLike = {
  debug?: (obj?: any, msg?: string) => void;
  info?: (obj?: any, msg?: string) => void;
  error?: (obj?: any, msg?: string) => void;
};

export type ChatOpts = {
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  abortSignal?: AbortSignal;
  logger?: LoggerLike;
  previousResponseId?: string;
  store?: boolean;
};

/**
 * Chat Completions message item (system/user/assistant)
 */
export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type ChatCompletionOpts = {
  temperature?: number;
  maxCompletionTokens?: number;
  promptCacheKey?: string;
  abortSignal?: AbortSignal;
  logger?: LoggerLike;
};

const GPT5 = /^gpt-5/i;
const GPT6 = /^gpt-6/i;

function reasoningEffort(model: string): 'minimal' | 'none' | undefined {
  if (GPT5.test(model)) return 'minimal';
  if (GPT6.test(model)) return 'none';
  return undefined;
}

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const OPENROUTER_TIMEOUT_MS = 30_000;

export interface ChatModel {
  enabled(): boolean;
  chatCompletion(messages: ChatMessage[], opts?: ChatCompletionOpts): Promise<string>;
}

export class OpenAIClient implements ChatModel {
  private client: OpenAI | null;
  private model: string;
  private viaOpenRouter = false;

  constructor(apiKey: string | undefined, model: string, baseURL?: string) {
    this.client = apiKey ? new OpenAI({ apiKey, baseURL }) : null;
    this.model = model;
  }

  static forOpenRouter(apiKey: string, model: string, baseURL = OPENROUTER_BASE_URL): OpenAIClient {
    const c = new OpenAIClient(undefined, model);
    c.client = new OpenAI({ apiKey, baseURL, maxRetries: 0, timeout: OPENROUTER_TIMEOUT_MS });
    c.viaOpenRouter = true;
    return c;
  }

  describe(): string {
    return this.viaOpenRouter ? `openrouter:${this.model}` : this.model;
  }

  enabled(): boolean {
    return !!this.client;
  }

  /**
   * Legacy Responses API wrapper (kept for compatibility with any remaining callers).
   * Prefer chatCompletion() with an explicit messages array.
   */
  async chat(prompt: string, opts: ChatOpts = {}): Promise<{ text: string; id: string }> {
    if (!this.client) throw new Error('OpenAI not configured (missing OPENAI_API_KEY)');

    const system = opts.systemPrompt ?? 'You are a helpful Slack bot. Keep replies concise and suitable for Slack.';
    const temperature = opts.temperature ?? 0.7;
    const maxTokens = opts.maxTokens ?? 256;

    const start = Date.now();

    try {
      // Single attempt using Responses API (no retries, no alternate parsing)
      const inputArr: any[] = [];
      if (system) inputArr.push({ role: 'system', content: system });
      inputArr.push({ role: 'user', content: prompt });

      const req: any = {
        model: this.model,
        input: inputArr,
      };

      if (opts.previousResponseId) {
        req.previous_response_id = opts.previousResponseId;
      }

      if (!GPT5.test(this.model)) {
        req.max_output_tokens = maxTokens;
      }
      const effort = reasoningEffort(this.model);
      if (effort) {
        req.reasoning = { effort };
        req.text = { verbosity: 'low' };
      }
      if (opts.temperature !== undefined && !GPT5.test(this.model)) {
        req.temperature = temperature;
      }

      // Persist so previous_response_id chains have retrievable state
      req.store = opts.store ?? true;
      opts.logger?.debug?.(
        { request: JSON.stringify(req) },
        'openai: request call'
      );
      const resp = await this.client.responses.create(req, { signal: opts.abortSignal });

      const took = Date.now() - start;
      opts.logger?.debug?.(
        { model: this.model, took_ms: took, usage: (resp as any)?.usage },
        'openai: responses call'
      );

      const txt = (resp as any)?.output_text?.trim();
      if (!txt) {
        throw new Error('OpenAI returned empty response');
      }
      return { text: txt, id: (resp as any)?.id };
    } catch (err) {
      // Log standard OpenAI error shape if present and rethrow
      try {
        const e: any = err;
        const details: any = {
          model: this.model,
          status: e?.status ?? e?.response?.status,
          requestID: e?.requestID ?? e?.response?.headers?.get?.('x-request-id'),
          code: e?.error?.code ?? e?.code,
          type: e?.error?.type ?? e?.type,
          param: e?.error?.param ?? e?.param,
          message: e?.error?.message ?? e?.message,
        };
        // Emit raw error details at debug level if logger provided
        opts.logger?.debug?.({ raw: e?.error || e }, 'openai: error raw');
        // Emit structured error
        if (opts.logger?.error) {
          opts.logger.error(details, 'OpenAI API error');
        } else {
          console.error('OpenAI API error', details);
        }
      } catch {}
      throw err instanceof Error ? err : new Error(String(err));
    }
  }

  /**
   * Preferred Chat Completions API wrapper.
   * Send an explicit messages array (system + prior user/assistant turns + current user turn).
   */
  async chatCompletion(messages: ChatMessage[], opts: ChatCompletionOpts = {}): Promise<string> {
    if (!this.client) throw new Error('OpenAI not configured (missing OPENAI_API_KEY)');


    try {
      const req: any = {
        model: this.model,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      };

      if (opts.temperature !== undefined && !GPT5.test(this.model)) {
        req.temperature = opts.temperature;
      }

      if (this.viaOpenRouter) {
        req.reasoning = { enabled: false };
      } else {
        const effort = reasoningEffort(this.model);
        if (effort) req.reasoning_effort = effort;
      }

      // Newer chat completions parameter name
      if (opts.maxCompletionTokens != null) {
        req.max_completion_tokens = opts.maxCompletionTokens;
      }

      // Optional server-side prompt caching key
      if (opts.promptCacheKey) {
        req.prompt_cache_key = opts.promptCacheKey;
      }
      opts.logger?.debug?.(
        { req: JSON.stringify(req) },
        'openai: request'
      );
      const resp = await this.client.chat.completions.create(req, { signal: opts.abortSignal });

      opts.logger?.debug?.(
        { resp: JSON.stringify(resp) },
        'openai: chat.completions call'
      );

      const txt = resp.choices?.[0]?.message?.content?.trim() ?? '';
      if (!txt) {
        throw new Error('OpenAI returned empty response');
      }
      return txt;
    } catch (err) {
      try {
        const e: any = err;
        const details: any = {
          model: this.model,
          status: e?.status ?? e?.response?.status,
          requestID: e?.requestID ?? e?.response?.headers?.get?.('x-request-id'),
          code: e?.error?.code ?? e?.code,
          type: e?.error?.type ?? e?.type,
          param: e?.error?.param ?? e?.param,
          message: e?.error?.message ?? e?.message,
        };
        if (opts.logger?.error) {
          opts.logger.error(details, 'OpenAI ChatCompletions API error');
        } else {
          console.error('OpenAI ChatCompletions API error', details);
        }
      } catch {}
      throw err instanceof Error ? err : new Error(String(err));
    }
  }
}