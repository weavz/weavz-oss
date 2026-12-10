import { describe, expect, it } from 'vitest'
import { resolveTriggerEndUserId } from '../../src/lib/triggers/end-user'

function createDb(result: unknown[]) {
  const chain: Record<string, any> = {}
  chain.from = () => chain
  chain.where = () => chain
  chain.limit = () => Promise.resolve(result)
  return { select: () => chain } as any
}

describe('resolveTriggerEndUserId', () => {
  it('returns null when no external end-user ID is provided', async () => {
    await expect(resolveTriggerEndUserId(createDb([]), {
      orgId: 'org_123',
      workspaceId: crypto.randomUUID(),
    })).resolves.toBeNull()
  })

  it('resolves the end-user UUID for a matching external ID', async () => {
    const id = crypto.randomUUID()

    await expect(resolveTriggerEndUserId(createDb([{ id }]), {
      orgId: 'org_123',
      workspaceId: crypto.randomUUID(),
      externalId: 'user_123',
    })).resolves.toBe(id)
  })

  it('fails closed when the external end-user ID is unknown', async () => {
    await expect(resolveTriggerEndUserId(createDb([]), {
      orgId: 'org_123',
      workspaceId: crypto.randomUUID(),
      externalId: 'missing_user',
    })).rejects.toThrow('END_USER_NOT_FOUND')
  })
})
