import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import authRoutes from '../../src/routes/auth'

describe('public sign-in providers', () => {
  it('returns only configured availability and a short browser cache, without session or database reads', async () => {
    const getSession = vi.fn(() => { throw new Error('Must not read session') })
    const db = new Proxy({}, { get() { throw new Error('Must not access database') } })
    const app = new Hono()
    app.use('*', async (c, next) => {
      c.set('runtime' as never, { db, config: {
        githubClientId: 'configured', githubClientSecret: 'secret',
        googleClientId: 'configured', // Missing secret: disabled.
        microsoftClientId: 'configured', microsoftClientSecret: 'secret',
      } } as never)
      c.set('auth' as never, { api: { getSession } } as never)
      return next()
    })
    app.route('/', authRoutes)
    const response = await app.request('/api/v1/auth/providers')
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('max-age=60')
    expect(await response.json()).toEqual({ email: true, github: true, google: false, microsoft: true, apple: false })
    expect(getSession).not.toHaveBeenCalled()
  })
})
