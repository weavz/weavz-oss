import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { mailchimp } from '../../../packages/core/src/integrations/mailchimp'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const originalFetch = globalThis.fetch

const auth = { access_token: 'mailchimp-token' }

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('Mailchimp embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ mailchimp })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ mailchimp })
  })

  it('registers Mailchimp as embedded without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('mailchimp')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Mailchimp')
    expect(metadata!.auth?.type).toBe('OAUTH2')
    expect(Object.keys(metadata!.actions)).toEqual([
      'add_member_to_list',
      'add_note_to_subscriber',
      'add_subscriber_to_tag',
      'remove_subscriber_from_tag',
      'update_member_in_list',
      'create_campaign',
      'get_campaign_report',
      'create_audience',
      'archive_subscriber',
      'unsubscribe_email',
      'find_campaign',
      'find_customer',
      'find_tag',
      'find_subscriber',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'subscribe',
      'unsubscribe',
      'new_campaign',
      'link_clicked',
      'email_opened',
      'subscriber_updated',
      'new_customer',
      'new_order',
      'new_segment_tag_subscriber',
    ])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.mailchimp).toMatchObject({ tier: 'embedded', packageName: './mailchimp/index' })
    expect(getShardBinding('mailchimp')).toBeNull()

    for (const shard of ['shard-1', 'shard-2', 'shard-3', 'shard-4']) {
      const shardSource = readFileSync(new URL(`../../../workers/${shard}/src/index.ts`, import.meta.url), 'utf8')
      expect(shardSource).not.toContain('@activepieces/piece-mailchimp')
      expect(shardSource).not.toContain("'mailchimp'")
    }
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/mailchimp/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('@mailchimp/mailchimp_marketing')
    expect(source).not.toContain('crypto.createHash')
    expect(source).not.toContain('axios')
  })

  it('adds subscriber tags through REST and computes the Worker-safe Mailchimp subscriber hash', async () => {
    const calls: Array<{ url: string; init?: RequestInit; body?: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      if (String(input).endsWith('/oauth2/metadata')) return jsonResponse({ dc: 'us19' })
      return jsonResponse({ updated: true })
    }) as typeof fetch

    const action = await getIntegrationAction('mailchimp', 'add_subscriber_to_tag')
    const result = await action!.run({
      auth,
      propsValue: {
        list_id: 'audience-1',
        email: 'test@example.com',
        tag_name: 'launch',
      },
    } as any)

    expect(result).toMatchObject({ success: true, message: 'Successfully added subscriber test@example.com to tag launch' })
    expect(calls.map(call => call.url)).toEqual([
      'https://login.mailchimp.com/oauth2/metadata',
      'https://us19.api.mailchimp.com/3.0/lists/audience-1/members/55502f40dc8b7c769880b10874abc9d0/tags',
    ])
    expect(calls[0].init?.headers).toMatchObject({ Authorization: 'OAuth mailchimp-token' })
    expect(calls[1].init?.headers).toMatchObject({ Authorization: 'Bearer mailchimp-token', 'Content-Type': 'application/json' })
    expect(calls[1].body).toEqual({ tags: [{ name: 'launch', status: 'active' }] })
  })

  it('creates and deletes list webhooks and filters trigger payloads', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = []
    const store = new Map<string, unknown>()
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      if (String(input).endsWith('/oauth2/metadata')) return jsonResponse({ dc: 'us19' })
      if (init?.method === 'POST') return jsonResponse({ id: 'webhook-1' })
      return jsonResponse({ success: true })
    }) as typeof fetch

    const trigger = await getIntegrationTrigger('mailchimp', 'subscribe')
    await trigger!.onEnable({
      auth,
      propsValue: { list_id: 'audience-1' },
      webhookUrl: 'https://platform.weavz.io/webhook/mailchimp',
      store: { put: async (key: string, value: unknown) => { store.set(key, value) } },
    } as any)

    expect(store.get('mail_chimp_subscribe_webhook_data')).toEqual({ id: 'webhook-1', listId: 'audience-1' })
    expect(calls[1]).toEqual({
      method: 'POST',
      url: 'https://us19.api.mailchimp.com/3.0/lists/audience-1/webhooks',
      body: {
        url: 'https://platform.weavz.io/webhook/mailchimp',
        events: { subscribe: true },
        sources: { user: true, admin: true, api: true },
      },
    })

    await expect(trigger!.run({
      payload: { body: { type: 'unsubscribe', data: { email: 'test@example.com' } } },
    } as any)).resolves.toEqual([])
    await expect(trigger!.run({
      payload: { body: { type: 'subscribe', data: { email: 'test@example.com', list_id: 'audience-1' } } },
    } as any)).resolves.toMatchObject([{ trigger_type: 'member_subscribed', event_category: 'New Subscription' }])

    await trigger!.onDisable({
      auth,
      store: { get: async (key: string) => store.get(key) },
    } as any)
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      url: 'https://us19.api.mailchimp.com/3.0/lists/audience-1/webhooks/webhook-1',
    })
  })
})
