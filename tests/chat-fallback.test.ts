import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { OpenAIClient } from '../src/ai/openai.ts';
import { FallbackChat } from '../src/ai/fallbackChat.ts';

type Seen = { body: any }[];
const servers: Server[] = [];

function completion(content: string) {
  return { id: 'c1', object: 'chat.completion', created: 0, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] };
}

async function fakeApi(status: number, payload: unknown): Promise<{ url: string; seen: Seen }> {
  const seen: Seen = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      seen.push({ body: JSON.parse(raw) });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen };
}

function fallbackTo(url: string): OpenAIClient {
  return new OpenAIClient('sk-test', 'gpt-6-luna', url);
}

const ask = [{ role: 'user' as const, content: 'sup' }];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

describe('chat via OpenRouter with OpenAI fallback', () => {
  it('answers from OpenRouter with reasoning disabled', async () => {
    const router = await fakeApi(200, completion('Relax, meatbag.'));
    const openai = await fakeApi(200, completion('from openai'));
    const chat = new FallbackChat(OpenAIClient.forOpenRouter('or-key', 'nvidia/x:free', router.url), fallbackTo(openai.url));

    expect(await chat.chatCompletion(ask, { temperature: 0.7 })).toBe('Relax, meatbag.');
    expect(router.seen[0].body).toMatchObject({ model: 'nvidia/x:free', reasoning: { enabled: false }, temperature: 0.7 });
    expect(openai.seen).toHaveLength(0);
  });

  it('falls back to OpenAI once when OpenRouter is rate limited', async () => {
    const router = await fakeApi(429, { error: { message: 'rate-limited upstream', code: 429 } });
    const openai = await fakeApi(200, completion('from openai'));
    const chat = new FallbackChat(OpenAIClient.forOpenRouter('or-key', 'nvidia/x:free', router.url), fallbackTo(openai.url));

    expect(await chat.chatCompletion(ask)).toBe('from openai');
    expect(router.seen).toHaveLength(1);
    expect(openai.seen[0].body).toMatchObject({ model: 'gpt-6-luna', reasoning_effort: 'none' });
  });
});
