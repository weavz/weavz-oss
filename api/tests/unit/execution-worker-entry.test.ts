import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('../../../workers/execution/src/handler')
  vi.resetModules()
})

describe('execution Worker event dispatcher', () => {
  it('does not initialize the application when the entry module loads', async () => {
    const initialize = vi.fn(() => ({ default: {} }))
    vi.doMock('../../../workers/execution/src/handler', initialize)
    const { default: entry } = await import('../../../workers/execution/src/index')
    expect(Object.keys(entry)).toEqual(['fetch', 'queue', 'scheduled'])
    expect(initialize).not.toHaveBeenCalled()
  })

  it('shares initialization across concurrent event types and preserves event lifecycle', async () => {
    let release!: () => void
    const ready = new Promise<void>(resolve => { release = resolve })
    const response = new Response('streamed response', { status: 202, headers: { 'X-Result': 'preserved' } })
    const background = Promise.resolve()
    const handler = {
      fetch: vi.fn((_request, _env, ctx) => { ctx.waitUntil(background); return response }),
      queue: vi.fn(async () => undefined),
      scheduled: vi.fn(async () => undefined),
    }
    const initialize = vi.fn(async () => { await ready; return { default: handler } })
    vi.doMock('../../../workers/execution/src/handler', initialize)
    const { default: entry } = await import('../../../workers/execution/src/index')
    const env = { binding: 'original binding' } as any
    const ctx = { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as any
    const request = new Request('https://platform.example/api/v1/workspaces')
    const batch = { messages: [] } as any
    const scheduled = { cron: '* * * * *', scheduledTime: 1 } as any
    const fetchResult = entry.fetch(request, env, ctx)
    const queueResult = entry.queue(batch, env, ctx)
    const scheduledResult = entry.scheduled(scheduled, env, ctx)
    await vi.waitFor(() => expect(initialize).toHaveBeenCalledOnce())
    expect(handler.fetch).not.toHaveBeenCalled()
    expect(handler.queue).not.toHaveBeenCalled()
    expect(handler.scheduled).not.toHaveBeenCalled()
    release()
    expect(await fetchResult).toBe(response)
    await Promise.all([queueResult, scheduledResult])
    expect(handler.fetch).toHaveBeenCalledWith(request, env, ctx)
    expect(handler.queue).toHaveBeenCalledWith(batch, env, ctx)
    expect(handler.scheduled).toHaveBeenCalledWith(scheduled, env, ctx)
    expect(ctx.waitUntil).toHaveBeenCalledWith(background)
    await entry.fetch(request, env, ctx)
    expect(initialize).toHaveBeenCalledOnce()
  })

  it('awaits queue processing and propagates handler failures', async () => {
    const failure = new Error('event processing failed')
    let finish!: () => void
    const processing = new Promise<void>(resolve => { finish = resolve })
    const handler = {
      fetch: vi.fn(async () => { throw failure }),
      queue: vi.fn(() => processing),
      scheduled: vi.fn(async () => { throw failure }),
    }
    vi.doMock('../../../workers/execution/src/handler', () => ({ default: handler }))
    const { default: entry } = await import('../../../workers/execution/src/index')
    let completed = false
    const queued = entry.queue({ messages: [] } as any, {} as any, {} as any).then(() => { completed = true })
    await vi.waitFor(() => expect(handler.queue).toHaveBeenCalledOnce())
    expect(completed).toBe(false)
    finish()
    await queued
    expect(completed).toBe(true)
    handler.queue.mockRejectedValueOnce(failure)
    await expect(entry.queue({ messages: [] } as any, {} as any, {} as any)).rejects.toBe(failure)
    await expect(entry.fetch(new Request('https://platform.example/'), {} as any, {} as any)).rejects.toBe(failure)
    await expect(entry.scheduled({} as any, {} as any, {} as any)).rejects.toBe(failure)
  })

  it('propagates application initialization failure to every waiting event', async () => {
    const failure = new Error('application initialization failed')
    const initialize = vi.fn(async () => { throw failure })
    vi.doMock('../../../workers/execution/src/handler', initialize)
    const { default: entry } = await import('../../../workers/execution/src/index')
    const results = await Promise.allSettled([
      entry.fetch(new Request('https://platform.example/'), {} as any, {} as any),
      entry.queue({ messages: [] } as any, {} as any, {} as any),
      entry.scheduled({} as any, {} as any, {} as any),
    ])
    expect(initialize).toHaveBeenCalledOnce()
    expect(results.every(result => result.status === 'rejected')).toBe(true)
    const reason = (results[0] as PromiseRejectedResult).reason
    // Vitest wraps rejected mock factories. Every caller must receive that same
    // rejection, preserving its original initialization error as the cause.
    expect(reason.cause ?? reason).toBe(failure)
    for (const result of results as PromiseRejectedResult[]) expect(result.reason).toBe(reason)
  })
})
