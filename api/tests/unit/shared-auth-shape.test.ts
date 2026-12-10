import { afterEach, describe, expect, it, vi } from 'vitest'
import { affinda } from '../../../packages/core/src/integrations/affinda'
import { agentql } from '../../../packages/core/src/integrations/agentql'
import { agenty } from '../../../packages/core/src/integrations/agenty'
import { agiled } from '../../../packages/core/src/integrations/agiled'
import { agilityCms } from '../../../packages/core/src/integrations/agility-cms'
import { anchorBrowser } from '../../../packages/core/src/integrations/anchor-browser'
import { anrok } from '../../../packages/core/src/integrations/anrok'
import { anyapi } from '../../../packages/core/src/integrations/anyapi'
const originalFetch = globalThis.fetch
const stored = { type: 'SECRET_TEXT', secret_text: 'provider-secret' }
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks() })
type Case = { piece: any; action: string; props: Record<string, unknown>; header?: string; expected?: string; query?: string }
const cases: [string, Case][] = [
  ['Affinda', { piece: affinda, action: 'list_documents', props: {}, header: 'Authorization', expected: 'Bearer provider-secret' }],
  ['AgentQL', { piece: agentql, action: 'query_data', props: { url: 'https://example.com', query: '{ title }' }, header: 'X-API-Key', expected: 'provider-secret' }],
  ['Agenty', { piece: agenty, action: 'list_agents', props: {}, header: 'X-Agenty-ApiKey', expected: 'provider-secret' }],
  ['Agiled', { piece: agiled, action: 'list_contacts', props: {}, header: 'Authorization', expected: 'Bearer provider-secret' }],
  ['Agility CMS', { piece: agilityCms, action: 'get_content_item', props: { guid: 'example-u', locale: 'en-us', contentId: 42 }, header: 'Authorization', expected: 'Bearer provider-secret' }],
  ['Anchor Browser', { piece: anchorBrowser, action: 'list_sessions', props: {}, header: 'anchor-api-key', expected: 'provider-secret' }],
  ['Anrok', { piece: anrok, action: 'list_customers', props: {}, header: 'Authorization', expected: 'Bearer provider-secret' }],
  ['AnyAPI', { piece: anyapi, action: 'list_exchange_rates', props: {}, query: 'apiKey' }],
]
describe('stored secret text integration authentication', () => {
  it.each(cases)('%s sends the stored secret rather than an object string', async (_, config) => {
    const mock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    globalThis.fetch = mock
    await config.piece._actions[config.action].run({ auth: stored, propsValue: config.props })
    const [url, init] = mock.mock.calls[0]
    if (config.header) expect(init.headers[config.header]).toBe(config.expected)
    if (config.query) expect(new URL(String(url)).searchParams.get(config.query)).toBe('provider-secret')
  })
  it('rejects a missing stored secret without making a request', async () => {
    const mock = vi.fn(); globalThis.fetch = mock
    await expect(affinda._actions['list_documents'].run({ auth: { type: 'SECRET_TEXT' }, propsValue: {} } as any)).rejects.toThrow('required')
    expect(mock).not.toHaveBeenCalled()
  })
})
