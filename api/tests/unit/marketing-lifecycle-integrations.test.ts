import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { activecampaign } from '../../../packages/core/src/integrations/activecampaign'
import { attentive } from '../../../packages/core/src/integrations/attentive'
import { campaignMonitor } from '../../../packages/core/src/integrations/campaign-monitor'
import { drip } from '../../../packages/core/src/integrations/drip'
import { omnisend } from '../../../packages/core/src/integrations/omnisend'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('marketing lifecycle embedded integrations', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ activecampaign, attentive, 'campaign-monitor': campaignMonitor, drip, omnisend })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ activecampaign, attentive, 'campaign-monitor': campaignMonitor, drip, omnisend })
  })

  it('registers expected marketing lifecycle actions and triggers', async () => {
    const attentiveMetadata = await getIntegrationMetadata('attentive')
    expect(attentiveMetadata?.displayName).toBe('Attentive')
    expect(Object.keys(attentiveMetadata!.actions)).toEqual(expect.arrayContaining([
      'subscribe_user',
      'unsubscribe_user',
      'upsert_user_attributes',
      'send_custom_event',
      'send_purchase_event',
    ]))
    expect(Object.keys(attentiveMetadata!.triggers)).toEqual(expect.arrayContaining([
      'subscribed',
      'unsubscribed',
      'message_link_clicked',
    ]))

    const campaignMonitorMetadata = await getIntegrationMetadata('campaign-monitor')
    expect(campaignMonitorMetadata?.displayName).toBe('Campaign Monitor')
    expect(Object.keys(campaignMonitorMetadata!.actions)).toEqual(expect.arrayContaining([
      'add_subscriber',
      'unsubscribe_subscriber',
      'delete_subscriber',
      'list_campaigns',
      'suppress_email',
    ]))

    const dripMetadata = await getIntegrationMetadata('drip')
    expect(dripMetadata?.displayName).toBe('Drip')
    expect(Object.keys(dripMetadata!.actions)).toEqual(expect.arrayContaining([
      'create_or_update_subscriber',
      'track_event',
      'unsubscribe_all',
      'delete_subscriber',
    ]))
    expect(Object.keys(dripMetadata!.triggers)).toEqual(expect.arrayContaining([
      'subscriber_created',
      'subscriber_updated',
      'subscriber_unsubscribed',
    ]))
  })

  it('requires explicit Attentive consent before opt-in', async () => {
    const action = await getIntegrationAction('attentive', 'subscribe_user')
    await expect(action!.run({
      auth: 'attn_test',
      propsValue: {
        phone: '+15555550100',
        signUpSourceId: 'src_123',
        subscriptionType: 'MARKETING',
        confirmConsent: false,
      },
    })).rejects.toThrow('Confirm Consent')
  })

  it('sends Campaign Monitor destructive mutations only after confirmation', async () => {
    const action = await getIntegrationAction('campaign-monitor', 'delete_subscriber')
    await expect(action!.run({
      auth: 'cm_test',
      propsValue: { listId: 'list_123', email: 'customer@example.com', confirmDelete: false },
    })).rejects.toThrow('Confirm Delete')

    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    await action!.run({
      auth: 'cm_test',
      propsValue: { listId: 'list_123', email: 'customer@example.com', confirmDelete: true },
    })

    expect(calls[0].url).toContain('/subscribers/list_123.json?email=customer%40example.com')
    expect(calls[0].init?.method).toBe('DELETE')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toMatch(/^Basic /)
  })

  it('sends Drip subscriber events with account-scoped Basic auth', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ events: [{ id: 'evt_123' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('drip', 'track_event')
    await action!.run({
      auth: { props: { apiKey: 'drip_test', accountId: 'acct_123' } },
      propsValue: {
        email: 'customer@example.com',
        action: 'Viewed product',
        properties: { product_id: 'sku_123' },
      },
    })

    expect(calls[0].url).toBe('https://api.getdrip.com/v2/acct_123/events')
    expect(calls[0].init?.method).toBe('POST')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toMatch(/^Basic /)
    expect(JSON.parse(calls[0].init?.body as string)).toMatchObject({
      events: [{ email: 'customer@example.com', action: 'Viewed product' }],
    })
  })

  it('keeps lane sources Workers-compatible and free of OAuth client props', () => {
    for (const rel of [
      '../../../packages/core/src/integrations/attentive/index.ts',
      '../../../packages/core/src/integrations/campaign-monitor/index.ts',
      '../../../packages/core/src/integrations/drip/index.ts',
      '../../../packages/core/src/integrations/activecampaign/index.ts',
      '../../../packages/core/src/integrations/omnisend/index.ts',
    ]) {
      const source = readFileSync(new URL(rel, import.meta.url), 'utf8')
      expect(source).not.toMatch(/from ['"]node:/)
      expect(source).not.toMatch(/\bBuffer\b/)
      expect(source).not.toMatch(/\brequire\(/)
      expect(source).not.toMatch(/client_secret|client_id|redirect_uri|oauthAppId/)
    }
  })
})
