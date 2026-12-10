import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { findAuthenticatedWorkspaceEndUser } from '../../src/lib/end-users/authenticated'
import { resolveSessionExecutionEndUser } from '../../src/lib/end-users/execution'
import type { AppBindings } from '../../src/routes/_helpers'

vi.mock('../../src/lib/end-users/authenticated', () => ({ findAuthenticatedWorkspaceEndUser: vi.fn() }))
const findOwned = vi.mocked(findAuthenticatedWorkspaceEndUser)
const identity = { orgId: 'org-one', workspaceId: 'workspace-one', authUserId: 'signed-in-user' }
const owned = { id: 'own-end-user', ...identity }

function request(auth: any, target: { workspaceId?: string | null; endUserId?: string | null }) {
  const app = new Hono<AppBindings>()
  app.post('/', async c => {
    c.set('runtime', { db: {} } as any)
    c.set('orgId', identity.orgId)
    c.set('authContext', auth)
    const resolved = await resolveSessionExecutionEndUser(c, target)
    return resolved.allowed ? c.json({ endUserId: resolved.endUserId }) : resolved.response
  })
  return app.request('/', { method: 'POST' })
}
beforeEach(() => findOwned.mockReset())

describe('dashboard execution permission policy', () => {
  it.each(['owner', 'admin', 'member'])('never treats %s authority as permission to impersonate an end user', async role => {
    findOwned.mockResolvedValue(undefined)
    const response = await request({ authMethod: 'session', userId: identity.authUserId, role }, { workspaceId: identity.workspaceId, endUserId: 'another-end-user' })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'END_USER_ACCESS_DENIED' })
    expect(findOwned).toHaveBeenCalledWith(expect.anything(), { ...identity, preferredEndUserId: 'another-end-user' })
  })
  it('uses only the canonical owned identity when a dashboard request omits it', async () => {
    findOwned.mockResolvedValue(owned as any)
    const response = await request({ authMethod: 'session', userId: identity.authUserId }, { workspaceId: identity.workspaceId })
    expect(await response.json()).toEqual({ endUserId: owned.id })
    expect(findOwned).toHaveBeenCalledWith(expect.anything(), identity)
  })
  it('does not invent an identity or borrow another user’s identity when none is linked', async () => {
    findOwned.mockResolvedValue(undefined)
    const response = await request({ authMethod: 'session', userId: identity.authUserId }, { workspaceId: identity.workspaceId })
    expect(await response.json()).toEqual({ endUserId: null })
  })
  it.each(['api_key', 'service_key'])('preserves %s trusted-backend delegation without applying dashboard identity selection', async authMethod => {
    const response = await request({ authMethod }, { workspaceId: identity.workspaceId, endUserId: 'delegated-end-user' })
    expect(await response.json()).toEqual({ endUserId: 'delegated-end-user' })
    expect(findOwned).not.toHaveBeenCalled()
  })
  it('fails closed for a session with no authenticated user or a bound identity without a workspace', async () => {
    for (const [auth, target] of [
      [{ authMethod: 'session' }, { workspaceId: identity.workspaceId }],
      [{ authMethod: 'session', userId: identity.authUserId }, { endUserId: owned.id }],
    ] as const) expect((await request(auth, target)).status).toBe(403)
    expect(findOwned).not.toHaveBeenCalled()
  })
})
