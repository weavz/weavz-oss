import { afterEach, describe, expect, it, vi } from 'vitest'
import { explorium } from '../../../packages/core/src/integrations/explorium'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const run = (name: string, propsValue: Record<string, unknown>) => (explorium as any)._actions[name].run({ auth: { type: 'SECRET_TEXT', secret_text: 'test-key' }, propsValue })
describe('Explorium', () => {
  it('matches bounded businesses with the API key in a header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 })); globalThis.fetch = fetchMock
    await run('match_businesses', { businesses: [{ name: 'Example', domain: 'example.com' }] })
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.explorium.ai/v1/businesses/match')
    expect(fetchMock.mock.calls[0][1].headers.api_key).toBe('test-key')
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ businesses_to_match: [{ name: 'Example', domain: 'example.com' }] })
    await expect(run('match_businesses', { businesses: Array(51).fill({ name: 'X' }) })).rejects.toThrow('1–50')
  })
  it('validates business IDs and posts the documented enrichment shape', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 })); globalThis.fetch = fetchMock
    await expect(run('enrich_firmographics', { businessId: '../bad' })).rejects.toThrow('Business ID')
    const businessId = '8adce3ca1cef0c986b22310e369a0793'
    await run('enrich_technographics', { businessId })
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.explorium.ai/v1/businesses/technographics/enrich')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ business_id: businessId })
  })
})

describe('Everhour', () => {
  it('creates tasks using the stored key and rejects path injection', async () => {
    const { everhour } = await import('../../../packages/core/src/integrations/everhour')
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 })); globalThis.fetch = fetchMock
    const invoke = (projectId: string) => (everhour as any)._actions.create_task.run({ auth: { type: 'SECRET_TEXT', secret_text: 'test-key' }, propsValue: { projectId, name: 'Prepare report' } })
    await expect(invoke('../bad')).rejects.toThrow('Invalid ID')
    await invoke('ev:123')
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.everhour.com/projects/ev%3A123/tasks')
    expect(fetchMock.mock.calls[0][1].headers['X-Api-Key']).toBe('test-key')
    expect(fetchMock.mock.calls[0][1].redirect).toBe('manual')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: 'Prepare report' })
  })
})
