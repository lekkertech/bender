import type { ChatCompletionOpts, ChatMessage, ChatModel, OpenAIClient } from './openai.js';

export class FallbackChat implements ChatModel {
  constructor(
    private primary: OpenAIClient | null,
    private fallback: OpenAIClient,
  ) {}

  enabled(): boolean {
    return !!this.primary?.enabled() || this.fallback.enabled();
  }

  async chatCompletion(messages: ChatMessage[], opts: ChatCompletionOpts = {}): Promise<string> {
    if (!this.primary) return this.fallback.chatCompletion(messages, opts);
    try {
      return await this.primary.chatCompletion(messages, opts);
    } catch (err) {
      if (!this.fallback.enabled()) throw err;
      opts.logger?.error?.(
        { primary: this.primary.describe(), fallback: this.fallback.describe(), message: (err as Error).message },
        'chat: primary model failed, using fallback'
      );
      return this.fallback.chatCompletion(messages, opts);
    }
  }
}
