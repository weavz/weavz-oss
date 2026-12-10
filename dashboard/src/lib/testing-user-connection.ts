import type { Connection, EndUser, WorkspaceIntegration } from '@/lib/api'

const MAX_CONNECTION_DETAILS = 20

type UserSummary = Pick<EndUser, 'id' | 'workspaceId' | 'externalId'>
type IntegrationSummary = Pick<WorkspaceIntegration, 'id' | 'authMethodKey'>
type Lookup = {
  user: (id: string) => Promise<{ endUser: EndUser; connections: Connection[] }>
  connection: (id: string) => Promise<{ connection: Connection }>
}

export type TestingUserConnection =
  | { state: 'connected'; connection: Connection }
  | { state: 'not-connected' }
  | { state: 'unknown' }
  | { state: 'ambiguous' }

export function testingConnectionBlocked(input: {
  requires: boolean; strategy?: string; hasUser: boolean; userState: TestingUserConnection['state'] | 'checking';
  hasWorkspaceConnection: boolean; hasConfiguredWorkspaceConnection: boolean; connectionsComplete: boolean; hasExplicitConnection: boolean
}): boolean {
  if (!input.requires) return false
  if (!input.strategy) return !input.hasExplicitConnection
  if (input.strategy === 'per_user' && !input.hasUser) return true
  if ((input.strategy === 'per_user' || input.strategy === 'per_user_with_fallback') && input.hasUser && (input.userState === 'checking' || input.userState === 'ambiguous')) return true
  if (input.strategy === 'per_user') return input.userState === 'not-connected'
  if (input.strategy === 'per_user_with_fallback') {
    if (input.hasUser && input.userState === 'connected') return false
    if (input.hasWorkspaceConnection) return false
    if (!input.hasConfiguredWorkspaceConnection) return !input.hasUser || input.userState === 'not-connected'
    return input.connectionsComplete && (!input.hasUser || input.userState === 'not-connected')
  }
  return !input.hasConfiguredWorkspaceConnection || (input.connectionsComplete && !input.hasWorkspaceConnection)
}

/** Reads only the selected user's connection metadata; never reads credentials. */
export async function lookupTestingUserConnection(
  lookup: Lookup, user: UserSummary, workspaceId: string, integrationName: string, integration: IntegrationSummary,
): Promise<TestingUserConnection> {
  const detail = await lookup.user(user.id)
  if (detail.endUser.id !== user.id || detail.endUser.workspaceId !== workspaceId || detail.endUser.externalId !== user.externalId) return { state: 'unknown' }
  const exactId = `eu:${user.id}:wi:${integration.id}`
  const candidates = detail.connections.filter(connection => connection.integrationName === integrationName && connection.workspaceId === workspaceId)
    .sort((a, b) => Number(b.externalId === exactId) - Number(a.externalId === exactId))
  const inspected = await Promise.all(candidates.slice(0, MAX_CONNECTION_DETAILS).map(item => lookup.connection(item.id)))
  const eligible = inspected.map(item => item.connection).filter(connection =>
    connection.workspaceId === workspaceId && connection.integrationName === integrationName &&
    (connection.endUserId === user.externalId || connection.endUserId === user.id) &&
    (!integration.authMethodKey || connection.authMethodKey === integration.authMethodKey),
  )
  const exact = eligible.filter(connection => connection.externalId === exactId)
  if (exact.length > 1) return { state: 'ambiguous' }
  if (exact.length === 1) return exact[0].status === 'ACTIVE' ? { state: 'connected', connection: exact[0] } : { state: 'not-connected' }
  if (candidates.length > MAX_CONNECTION_DETAILS) return { state: 'unknown' }
  if (eligible.length > 1) return { state: 'ambiguous' }
  if (!eligible.length || eligible[0].status !== 'ACTIVE') return { state: 'not-connected' }
  return { state: 'connected', connection: eligible[0] }
}
