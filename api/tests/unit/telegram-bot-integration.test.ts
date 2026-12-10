import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { telegramBot } from '../../../packages/core/src/integrations/telegram-bot'

const originalFetch = globalThis.fetch

function telegramResponse(result: unknown, status = 200): Response {
  return new Response(JSON.stringify({ ok: status < 400, result }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('Telegram Bot embedded integration', () => {
  beforeEach(() => {
    registerEmbeddedIntegrations({ 'telegram-bot': telegramBot })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('exposes the supported custom action and trigger surface', async () => {
    const metadata = await getIntegrationMetadata('telegram-bot')
    expect(metadata).not.toBeNull()
    expect(Object.keys(metadata!.actions)).toEqual([
      'send_text_message',
      'send_media',
      'get_chat_member',
      'get_file',
      'create_invite_link',
      'get_bot_info',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.actions)).not.toContain('request_approval_message')
    expect(Object.keys(metadata!.triggers)).toEqual(['new_message'])
    expect(metadata!.auth?.type).toBe('SECRET_TEXT')
  })

  it('sends text messages with reply markup validation', async () => {
    let requestUrl = ''
    let requestBody: Record<string, unknown> | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestBody = JSON.parse(String(init?.body))
      return telegramResponse({ message_id: 123 })
    }) as typeof fetch

    const action = await getIntegrationAction('telegram-bot', 'send_text_message')
    const result = await action!.run({
      auth: { secret_text: 'bot-token' },
      propsValue: {
        chat_id: 'chat_1',
        text: 'Hello',
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [[{ text: 'Open', url: 'https://weavz.io' }]] },
      },
    })

    expect(result).toEqual({ message_id: 123 })
    expect(requestUrl).toBe('https://api.telegram.org/botbot-token/sendMessage')
    expect(requestBody).toEqual({
      chat_id: 'chat_1',
      text: 'Hello',
      disable_web_page_preview: true,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: 'Open', url: 'https://weavz.io' }]] },
    })
  })

  it('returns Telegram file metadata and download URL without using Buffer', async () => {
    globalThis.fetch = vi.fn(async () => telegramResponse({ file_id: 'f_1', file_path: 'documents/report.pdf' })) as typeof fetch

    const action = await getIntegrationAction('telegram-bot', 'get_file')
    const result = await action!.run({
      auth: { secret_text: 'bot-token' },
      propsValue: { file_id: 'f_1' },
    })

    expect(result).toEqual({
      file_info: { file_id: 'f_1', file_path: 'documents/report.pdf' },
      file_url: 'https://api.telegram.org/file/botbot-token/documents/report.pdf',
    })
  })

  it('sets and safely clears the Telegram webhook trigger', async () => {
    const calls: Array<{ url: string; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined })
      const url = String(input)
      if (url.endsWith('/getWebhookInfo')) return telegramResponse({ url: 'https://hooks.weavz.test/tg' })
      return telegramResponse(true)
    }) as typeof fetch

    const store = new Map<string, string>()
    const trigger = await getIntegrationTrigger('telegram-bot', 'new_message')
    const context = {
      auth: { secret_text: 'bot-token' },
      webhookUrl: 'https://hooks.weavz.test/tg',
      payload: { body: { update_id: 1, message: { text: 'hello' } } },
      store: {
        get: async (key: string) => store.get(key),
        put: async (key: string, value: string) => { store.set(key, value) },
        delete: async (key: string) => { store.delete(key) },
      },
    }

    await trigger!.onEnable(context)
    expect(await trigger!.run(context)).toEqual([{ update_id: 1, message: { text: 'hello' } }])
    await trigger!.onDisable(context)

    expect(calls).toEqual([
      {
        url: 'https://api.telegram.org/botbot-token/setWebhook',
        body: { url: 'https://hooks.weavz.test/tg', allowed_updates: ['message'] },
      },
      { url: 'https://api.telegram.org/botbot-token/getWebhookInfo', body: undefined },
      {
        url: 'https://api.telegram.org/botbot-token/deleteWebhook',
        body: { drop_pending_updates: false },
      },
    ])
  })
})
