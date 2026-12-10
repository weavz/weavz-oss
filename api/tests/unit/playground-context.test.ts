import { describe, expect, it } from 'vitest'
import { awaitingRequestedTestingUser, dashboardActionIdentityBlocked, delegatedActionExample, resolveTestingWorkspace, selectedTestingUser, testingUserExternalId } from '../../../dashboard/src/lib/playground-context'

describe('Testing handoff scope', () => {
  it('does not silently replace an unavailable requested workspace', () => {
    const workspaces = [{ id: 'one' }, { id: 'two' }]
    expect(resolveTestingWorkspace('missing', workspaces)).toBe('')
    expect(resolveTestingWorkspace('', workspaces)).toBe('')
    expect(resolveTestingWorkspace('two', workspaces)).toBe('two')
    expect(resolveTestingWorkspace('', [{ id: 'one' }])).toBe('one')
  })
  it('only preselects a customer in the selected workspace', () => {
    const users = [{ id: 'user', workspaceId: 'one', externalId: 'customer-1' }]
    expect(testingUserExternalId('user', 'one', users)).toBe('customer-1')
    expect(testingUserExternalId('user', 'two', users)).toBe('')
    expect(testingUserExternalId('missing', 'one', users)).toBe('')
  })
  it('waits for an unresolved requested customer until a user makes an explicit choice', () => {
    expect(awaitingRequestedTestingUser('customer-id', false, '')).toBe(true)
    expect(awaitingRequestedTestingUser('customer-id', false, '  ')).toBe(true)
    expect(awaitingRequestedTestingUser('customer-id', false, 'customer-external')).toBe(false)
    expect(awaitingRequestedTestingUser('customer-id', true, '')).toBe(false)
    expect(awaitingRequestedTestingUser(undefined, false, '')).toBe(false)
  })
  it('retains searched customers only for their exact workspace and identity', () => {
    const firstPage = [{ id: 'first', workspaceId: 'one', externalId: 'first-customer' }]
    const searched = { id: 'later', workspaceId: 'one', externalId: 'later-customer' }
    expect(selectedTestingUser('later-customer', 'one', firstPage, searched)).toBe(searched)
    expect(selectedTestingUser('later-customer', 'two', firstPage, searched)).toBeNull()
    expect(selectedTestingUser('other', 'one', firstPage, searched)).toBeNull()
    expect(selectedTestingUser('first-customer', 'one', firstPage, searched)).toBe(firstPage[0])
  })
  it('blocks a known external customer from session-based action execution without guessing member ownership', () => {
    expect(dashboardActionIdentityBlocked({ type: 'external' })).toBe(true)
    expect(dashboardActionIdentityBlocked({ type: 'member' })).toBe(false)
    expect(dashboardActionIdentityBlocked(null)).toBe(false)
  })
  it('builds a scoped backend handoff without credentials or action input values', () => {
    const sample = delegatedActionExample({ apiOrigin: 'https://api.example.test', dashboardOrigin: 'https://dashboard.example.test', workspaceId: 'workspace-1', workspaceIntegrationId: 'config-1', integrationName: 'gmail', actionName: 'list_labels', endUserId: 'customer-"quoted' })
    expect(sample).toContain('workspaceIntegrationId: "config-1"')
    expect(sample).toContain('endUserId: "customer-\\"quoted"')
    expect(sample).toContain('process.env.WEAVZ_API_KEY')
    expect(sample).toContain('crypto.randomUUID()')
    expect(sample).toContain('https://dashboard.example.test/activity?requestId=')
    expect(sample).toContain('input: {}')
    expect(sample).not.toContain('wvz_')
    expect(() => new Function(`return (async () => {\n${sample}\n})`)).not.toThrow()
  })
})
