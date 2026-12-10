import { afterEach, describe, expect, it, vi } from 'vitest'
import { sevenShifts } from '../../../packages/core/src/integrations/7shifts'

const originalFetch = globalThis.fetch
const actions = sevenShifts._actions as Record<string, { run: (ctx: any) => Promise<any> }>
const run = (action: string, propsValue: Record<string, unknown>) => actions[action].run({ auth: { type: 'SECRET_TEXT', secret_text: 'token' }, propsValue })

afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks() })

describe('7shifts', () => {
  it('lists shifts with scoped URL, version, authorization and cursor filters', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [], meta: { cursor: { next: null } } })))
    globalThis.fetch = fetcher
    await run('list_shifts', { company_id: 42, limit: 25, start_after: '2026-01-01T00:00:00Z', cursor: 'next' })
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toContain('/v2/company/42/shifts?')
    expect(new URL(String(url)).searchParams.get('start[gte]')).toBe('2026-01-01T00:00:00Z')
    expect(new URL(String(url)).searchParams.get('cursor')).toBe('next')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token', 'x-api-version': '2026-01-01' })
  })
  it('creates a user using integer location ids and explicit invitation', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }))
    globalThis.fetch = fetcher
    await run('create_user', { company_id: 42, first_name: 'A', last_name: 'B', location_ids: ['3'], type: 'employee', invite_user: false })
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toBe('https://api.7shifts.com/v2/company/42/users')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toMatchObject({ location_ids: [3], type: 'employee', invite_user: false })
  })
  it('deletes a shift and handles a 204 response; rejects invalid IDs before fetch', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    globalThis.fetch = fetcher
    expect(await run('delete_shift', { company_id: 42, shift_id: 17 })).toEqual({ success: true })
    expect(String(fetcher.mock.calls[0][0])).toBe('https://api.7shifts.com/v2/company/42/shifts/17')
    expect(fetcher.mock.calls[0][1].method).toBe('DELETE')
    await expect(run('delete_shift', { company_id: -1, shift_id: 17 })).rejects.toThrow('positive integers')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('emits the body of a configured webhook event', async () => {
    const trigger = (sevenShifts._triggers as Record<string, { run: (ctx: any) => Promise<any> }>).webhook_event
    expect(await trigger.run({ payload: { body: { event: 'shift.created', id: 17 } } })).toEqual([{ event: 'shift.created', id: 17 }])
  })
  it('propagates provider errors and rejects invalid limits', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('denied', { status: 403 }))
    await expect(run('get_user', { company_id: 42, user_id: 1 })).rejects.toThrow('7shifts API error (403)')
    await expect(run('list_shifts', { company_id: 42, limit: 501 })).rejects.toThrow('Limit')
  })
})
