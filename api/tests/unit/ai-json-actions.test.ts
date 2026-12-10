import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { parseJsonModelText, runJsonModelWithRetry } from '../../../packages/core/src/integrations/ai-json'
import { deepseek } from '../../../packages/core/src/integrations/deepseek'
import { openai } from '../../../packages/core/src/integrations/openai'

const originalFetch = globalThis.fetch

function jsonCompletion(content: string): Response {
  return Response.json({
    choices: [
      {
        message: { content },
      },
    ],
  })
}

describe('AI JSON actions', () => {
  beforeEach(() => {
    registerEmbeddedIntegrations({
      deepseek,
      openai,
    })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('parses fenced and embedded model JSON with one retry', async () => {
    expect(parseJsonModelText('```json\n{"ok":true}\n```')).toEqual({ ok: true })
    expect(parseJsonModelText('The result is {"items":[1,2]}.')).toEqual({ items: [1, 2] })

    const call = vi.fn()
      .mockResolvedValueOnce('not json')
      .mockResolvedValueOnce('```json\n{"ok":true}\n```')

    const result = await runJsonModelWithRetry({
      prompt: 'Return JSON',
      producedBy: 'test.ask_json',
      call,
    })

    expect(result).toMatchObject({
      json: { ok: true },
      parsed: true,
      outputFormat: 'json',
      producedBy: 'test.ask_json',
      attempts: 2,
      schemaProvided: false,
    })
  })

  it('runs OpenAI ask_json with JSON object response format and parsed output', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return calls.length === 1
        ? jsonCompletion('not json')
        : jsonCompletion('{"summary":"ready"}')
    }) as typeof fetch

    const action = await getIntegrationAction('openai', 'ask_json')
    const result = await action!.run({
      auth: { secret_text: 'sk-test' },
      propsValue: {
        model: 'gpt-4o-mini',
        prompt: 'Summarize this as JSON',
        schema: { summary: 'string' },
        temperature: 0,
      },
    })

    expect(result).toMatchObject({
      json: { summary: 'ready' },
      rawText: '{"summary":"ready"}',
      parsed: true,
      outputFormat: 'json',
      producedBy: 'openai.ask_json',
      attempts: 2,
      schemaProvided: true,
    })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe('https://api.openai.com/v1/chat/completions')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[0].content).toContain('valid JSON')
    expect(body.messages[1].content).toContain('"summary"')
  })

  it('runs DeepSeek ask_json through the local embedded integration', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonCompletion('{"claims":[{"title":"one"}]}')
    }) as typeof fetch

    const metadata = await getIntegrationMetadata('deepseek')
    expect(Object.keys(metadata!.actions)).toEqual(['ask_deepseek', 'ask_json'])

    const action = await getIntegrationAction('deepseek', 'ask_json')
    const result = await action!.run({
      auth: { secret_text: 'dsk-test' },
      propsValue: {
        model: 'deepseek-chat',
        prompt: 'Extract claims',
        schema: { claims: 'array' },
        temperature: 0,
      },
    })

    expect(result).toMatchObject({
      json: { claims: [{ title: 'one' }] },
      rawText: '{"claims":[{"title":"one"}]}',
      parsed: true,
      outputFormat: 'json',
      producedBy: 'deepseek.ask_json',
      attempts: 1,
      schemaProvided: true,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.deepseek.com/chat/completions')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer dsk-test')
    const body = JSON.parse(String(calls[0].init?.body))
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[1].content).toContain('"claims"')
  })

})
