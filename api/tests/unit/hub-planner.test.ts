import { afterEach, describe, expect, it, vi } from 'vitest'
import { hubPlanner } from '../../../packages/core/src/integrations/hub-planner'
const original = globalThis.fetch
const actions = hubPlanner._actions as Record<string, { run: (ctx: any) => Promise<any> }>
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('Resource Flow', () => {
  it('uses the raw API key and zero-based pagination', async () => { const f=vi.fn().mockResolvedValue(new Response('[]'));globalThis.fetch=f;await actions.list_bookings.run({auth,propsValue:{page:0,limit:20}});const [url,init]=f.mock.calls[0];expect(String(url)).toBe('https://api.hubplanner.com/v1/booking?page=0&limit=20');expect(init.headers.Authorization).toBe('key');expect(init.headers['Content-Type']).toBe('application/json') })
  it('creates a booking with the documented payload', async () => { const f=vi.fn().mockResolvedValue(new Response('{"id":"1"}'));globalThis.fetch=f;await actions.create_booking.run({auth,propsValue:{resource:'r1',project:'p1',start:'2026-01-01',end:'2026-01-02',stateValue:0}});expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({resource:'r1',project:'p1',start:'2026-01-01',end:'2026-01-02',stateValue:0}) })
  it('rejects path injection', async () => { await expect(actions.delete_booking.run({auth,propsValue:{id:'../x'}})).rejects.toThrow('valid ID') })
})
