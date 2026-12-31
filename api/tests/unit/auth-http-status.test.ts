import { HTTPException } from 'hono/http-exception'
import { describe, expect, it } from 'vitest'
import { isApiHttpException } from '../../src/lib/http-exception'
import { createMockRuntime, createTestApp } from '../helpers'

describe('HTTPException across installed API and core Hono copies', () => {
  it('preserves trusted API HTTP exceptions without accepting shaped objects', () => {
    expect(isApiHttpException(new HTTPException(401, { message: 'Authentication required' }))).toBe(true)
    expect(isApiHttpException(Object.assign(new Error('arbitrary'), { status: 401 }))).toBe(false)
    expect(isApiHttpException({ status: 401, message: 'forged' })).toBe(false)
  })

  it('returns 401 from core auth middleware for an anonymous API request', async () => {
    const app = createTestApp(createMockRuntime())
    const response = await app.request('/api/v1/approvals')
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ error: 'Authentication required' })
  })
})
