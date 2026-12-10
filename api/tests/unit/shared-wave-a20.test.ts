import { afterEach, describe, expect, it, vi } from 'vitest'
import { fomo } from '../../../packages/core/src/integrations/fomo'
import { fluxguard } from '../../../packages/core/src/integrations/fluxguard'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
describe('Shared wave A20', () => {
  it('uses the documented Fomo token header and event envelope', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 })); globalThis.fetch = mock
    await (fomo as any)._actions.create_event.run({ auth, propsValue: { eventTypeId: 12, title: 'New order', url: 'https://example.com' } })
    expect(mock.mock.calls[0][0]).toBe('https://api.fomo.com/api/v1/applications/me/events')
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('Token test-key')
    expect(mock.mock.calls[0][1].redirect).toBe('manual')
    expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual({ event: { event_type_id: 12, title: 'New order', url: 'https://example.com' } })
    await expect((fomo as any)._actions.delete_event.run({ auth, propsValue: { eventId: '../x' } })).rejects.toThrow('Invalid event ID')
  })
  it('uses the Fluxguard header and rejects paths or credentials embedded in URLs', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 })); globalThis.fetch = mock
    await (fluxguard as any)._actions.add_page.run({ auth, propsValue: { url: 'https://example.com/test' } })
    expect(mock.mock.calls[0][0]).toBe('https://api.fluxguard.com/add-page')
    expect(mock.mock.calls[0][1].headers['x-api-key']).toBe('test-key')
    expect(mock.mock.calls[0][1].redirect).toBe('manual')
    await expect((fluxguard as any)._actions.add_page.run({ auth, propsValue: { url: 'https://user:pass@example.com' } })).rejects.toThrow('Invalid URL')
    await expect((fluxguard as any)._actions.get_page.run({ auth, propsValue: { siteId: '../x', sessionId: 'ok', pageId: 'ok' } })).rejects.toThrow('Invalid ID')
  })
})
