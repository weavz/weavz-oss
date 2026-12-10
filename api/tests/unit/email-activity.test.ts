import { describe, expect, it, vi } from 'vitest'
import { recordEmailActivity } from '@weavz/core/auth'
import { createMockRuntime } from '../helpers'

describe('background reminder activity', () => {
  it('does no cache or database work when reminders are disabled', () => {
    const runtime = createMockRuntime()
    runtime.cache.setNx = vi.fn()
    runtime.db.execute = vi.fn()
    recordEmailActivity(runtime, { userId: 'opaque-auth-id' })
    expect(runtime.cache.setNx).not.toHaveBeenCalled()
    expect(runtime.db.execute).not.toHaveBeenCalled()
  })
  it('returns immediately and attaches outstanding work to the runtime lifetime', async () => {
    const runtime = createMockRuntime()
    runtime.config.reminderEmailsEnabledAt = '2026-11-15T00:00:00Z'
    let finish!: (value: boolean) => void
    runtime.cache.setNx = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve }))
    const waiting: Promise<unknown>[] = []
    runtime.executionCtx = { waitUntil: work => { waiting.push(work) } }
    expect(recordEmailActivity(runtime, { userId: 'opaque-auth-id' })).toBeUndefined()
    expect(waiting).toHaveLength(1)
    finish(false)
    await waiting[0]
  })
  it('keeps unavailable background storage from failing the request or leaking errors', async () => {
    const runtime = createMockRuntime()
    runtime.config.reminderEmailsEnabledAt = '2026-11-15T00:00:00Z'
    runtime.cache.setNx = async () => { throw new Error('private customer data') }
    const waiting: Promise<unknown>[] = []
    runtime.executionCtx = { waitUntil: work => { waiting.push(work) } }
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(recordEmailActivity(runtime, { orgId: 'org-fixture' })).toBeUndefined()
      await expect(waiting[0]).resolves.toBeUndefined()
      expect(log).toHaveBeenCalledWith('[Email activity] update unavailable')
      expect(log).not.toHaveBeenCalledWith(expect.stringContaining('private customer data'))
    } finally { log.mockRestore() }
  })
})
