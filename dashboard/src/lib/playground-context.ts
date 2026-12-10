/** Never replace an invalid explicit workspace with a different one. */
export function resolveTestingWorkspace(requested: string, available: readonly { id: string }[]): string {
  if (requested) return available.some(workspace => workspace.id === requested) ? requested : ''
  return available.length === 1 ? available[0].id : ''
}

/** A deep link may select only a user returned for this exact workspace. */
export function testingUserExternalId(userId: string, workspaceId: string, users: readonly { id: string; workspaceId: string; externalId: string }[]): string {
  return users.find(user => user.id === userId && user.workspaceId === workspaceId)?.externalId || ''
}

/** Do not silently run as the dashboard user while a requested customer is unresolved. */
export function awaitingRequestedTestingUser(requestedUserId: string | undefined, selectionMade: boolean, externalId: string): boolean {
  return Boolean(requestedUserId && !selectionMade && !externalId.trim())
}

/** A searched user remains usable when it was not in the initial page. */
export function selectedTestingUser<T extends { workspaceId: string; externalId: string }>(
  externalId: string, workspaceId: string, users: readonly T[], searchedUser: T | null,
): T | null {
  const requested = externalId.trim()
  if (!requested) return null
  return users.find(user => user.workspaceId === workspaceId && user.externalId === requested)
    || (searchedUser?.workspaceId === workspaceId && searchedUser.externalId === requested ? searchedUser : null)
}

/** External customers have no dashboard identity and cannot be impersonated by a session. */
export function dashboardActionIdentityBlocked(user: { type: 'external' | 'member' } | null): boolean {
  return user?.type === 'external'
}

/** Includes selected identifiers only; never copies credentials or action inputs. */
export function delegatedActionExample(context: {
  apiOrigin: string; dashboardOrigin: string; workspaceId: string; workspaceIntegrationId?: string
  integrationName: string; actionName: string; endUserId: string
}): string {
  const payload = {
    workspaceId: context.workspaceId,
    ...(context.workspaceIntegrationId ? { workspaceIntegrationId: context.workspaceIntegrationId } : {}),
    integrationName: context.integrationName,
    actionName: context.actionName,
    endUserId: context.endUserId,
  }
  const fields = Object.entries(payload).map(([key, value]) => `    ${key}: ${JSON.stringify(value)},`).join('\n')
  return `// Run on your trusted backend. Add the action's required input below.
const requestId = crypto.randomUUID()
const response = await fetch(${JSON.stringify(`${context.apiOrigin}/api/v1/actions/execute`)}, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': \`Bearer \${process.env.WEAVZ_API_KEY}\`,
    'X-Request-ID': requestId,
  },
  body: JSON.stringify({
${fields}
    input: {}, // Add required parameters; check the action's effects before running.
  }),
})
console.log('HTTP status:', response.status)
console.log('Activity:', ${JSON.stringify(`${context.dashboardOrigin}/activity?requestId=`)} + requestId)
if (!response.ok) throw new Error('Action request failed; review the response safely.')
const result = await response.json()
// Use result in your application; avoid logging customer data.
`
}
