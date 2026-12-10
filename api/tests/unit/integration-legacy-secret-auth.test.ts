import { afterEach, describe, expect, it, vi } from 'vitest'
import { canny } from '../../../packages/core/src/integrations/canny'
import { cartesia } from '../../../packages/core/src/integrations/cartesia'
import { acuityScheduling } from '../../../packages/core/src/integrations/acuity-scheduling'
import { falAi } from '../../../packages/core/src/integrations/fal-ai'
import { fireworksAi } from '../../../packages/core/src/integrations/fireworks-ai'
import { filloutForms } from '../../../packages/core/src/integrations/fillout-forms'
import { humeAi } from '../../../packages/core/src/integrations/hume-ai'
import { mailgun } from '../../../packages/core/src/integrations/mailgun'
import { mixpanel } from '../../../packages/core/src/integrations/mixpanel'
import { newRelic } from '../../../packages/core/src/integrations/new-relic'
import { openRouter } from '../../../packages/core/src/integrations/open-router'
import { plausible } from '../../../packages/core/src/integrations/plausible'
import { posthog } from '../../../packages/core/src/integrations/posthog'
import { postmark } from '../../../packages/core/src/integrations/postmark'
import { productboard } from '../../../packages/core/src/integrations/productboard'
import { productlane } from '../../../packages/core/src/integrations/productlane'
import { shortcut } from '../../../packages/core/src/integrations/shortcut'
import { sendgrid } from '../../../packages/core/src/integrations/sendgrid'
import { workable } from '../../../packages/core/src/integrations/workable'

const originalFetch = globalThis.fetch
const legacyAuth = { type: 'SECRET_TEXT', secret_text: 'legacy-token' }

function jsonResponse(data: unknown = { ok: true }) {
  return new Response(JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json' },
  })
}

function headersRecord(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) return {}
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  return headers as Record<string, string>
}

describe('legacy SECRET_TEXT auth for same-slug custom integrations', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('maps encrypted legacy API-key payloads to clear custom-auth fields', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, actor: { accounts: [] } })
    }) as typeof fetch

    await filloutForms.getAction('list_forms')!.run({ auth: legacyAuth, propsValue: {} })
    await mailgun.getAction('list_domains')!.run({ auth: legacyAuth, propsValue: { limit: 10 } })
    await mixpanel.getAction('track_event')!.run({
      auth: legacyAuth,
      propsValue: { event: 'Signup', distinctId: 'user-1' },
    })
    await newRelic.getAction('list_accounts')!.run({ auth: legacyAuth, propsValue: {} })
    await plausible.getAction('run_stats_query')!.run({
      auth: legacyAuth,
      propsValue: { siteId: 'example.com', dateRange: '7d', metrics: ['visitors'] },
    })
    await posthog.getAction('capture_event')!.run({
      auth: legacyAuth,
      propsValue: { event: 'Signup', distinctId: 'user-1' },
    })
    await postmark.getAction('list_templates')!.run({ auth: legacyAuth, propsValue: {} })
    await sendgrid.getAction('list_verified_senders')!.run({ auth: legacyAuth, propsValue: {} })

    expect((requests[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer legacy-token')
    expect((requests[1].init?.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa('api:legacy-token')}`)
    expect(JSON.parse(String(requests[2].init?.body)).properties.token).toBe('legacy-token')
    expect((requests[3].init?.headers as Record<string, string>)['API-Key']).toBe('legacy-token')
    expect((requests[4].init?.headers as Record<string, string>).Authorization).toBe('Bearer legacy-token')
    expect(JSON.parse(String(requests[5].init?.body)).api_key).toBe('legacy-token')
    expect((requests[6].init?.headers as Record<string, string>)['X-Postmark-Server-Token']).toBe('legacy-token')
    expect((requests[7].init?.headers as Record<string, string>).Authorization).toBe('Bearer legacy-token')
  })

  it('maps Wave 4 SecretText payloads from direct and nested connection shapes', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse({ ok: true, data: [] })
    }) as typeof fetch

    const cases = [
      { piece: productboard, action: 'list_webhooks', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(headersRecord(request.init?.headers).Authorization).toBe(`Bearer ${secret}`) },
      { piece: productlane, action: 'get_authenticated_identity', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(headersRecord(request.init?.headers).Authorization).toBe(`Bearer ${secret}`) },
      { piece: shortcut, action: 'list_stories', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(headersRecord(request.init?.headers)['Shortcut-Token']).toBe(secret) },
      { piece: canny, action: 'list_boards', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(JSON.parse(String(request.init?.body)).apiKey).toBe(secret) },
      { piece: cartesia, action: 'list_voices', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(headersRecord(request.init?.headers).Authorization).toBe(`Bearer ${secret}`) },
      { piece: openRouter, action: 'get_credits', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(headersRecord(request.init?.headers).Authorization).toBe(`Bearer ${secret}`) },
      { piece: humeAi, action: 'list_voices', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(headersRecord(request.init?.headers)['X-Hume-Api-Key']).toBe(secret) },
      { piece: fireworksAi, action: 'list_models', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(headersRecord(request.init?.headers).Authorization).toBe(`Bearer ${secret}`) },
      { piece: falAi, action: 'list_models', propsValue: {}, assertSecret: (request: { init?: RequestInit }, secret: string) => expect(headersRecord(request.init?.headers).Authorization).toBe(`Key ${secret}`) },
    ]

    for (const testCase of cases) {
      const start = requests.length
      await testCase.piece.getAction(testCase.action)!.run({ auth: { secret_text: 'wave4-token' }, propsValue: testCase.propsValue })
      testCase.assertSecret(requests[start], 'wave4-token')
      await testCase.piece.getAction(testCase.action)!.run({ auth: { props: { secret_text: 'nested-token' } }, propsValue: testCase.propsValue })
      testCase.assertSecret(requests[start + 1], 'nested-token')
    }
  })

  it('keeps Acuity OAuth rows valid while supporting Basic Auth connections', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init })
      return jsonResponse([])
    }) as typeof fetch

    await acuityScheduling.getAction('list_calendars')!.run({
      auth: { type: 'OAUTH2', access_token: 'oauth-token' },
      propsValue: {},
    })
    await acuityScheduling.getAction('list_calendars')!.run({
      auth: { type: 'BASIC_AUTH', username: '12345', password: 'api-key' },
      propsValue: {},
    })

    expect((requests[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer oauth-token')
    expect((requests[1].init?.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa('12345:api-key')}`)
  })

  it('discovers Workable subdomains for legacy API-token payloads', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      requests.push({ url, init })
      if (url === 'https://workable.com/spi/v3/accounts') {
        return jsonResponse({ accounts: [{ subdomain: 'acme' }] })
      }
      return jsonResponse({ members: [] })
    }) as typeof fetch

    await workable.getAction('list_members')!.run({
      auth: legacyAuth,
      propsValue: { status: 'all', limit: 1 },
    })

    expect(requests[0].url).toBe('https://workable.com/spi/v3/accounts')
    expect((requests[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer legacy-token')
    expect(requests[1].url).toBe('https://acme.workable.com/spi/v3/members?status=all&limit=1')
    expect((requests[1].init?.headers as Record<string, string>).Authorization).toBe('Bearer legacy-token')
  })
})
