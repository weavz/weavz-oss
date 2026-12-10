import { and, asc, eq, sql } from 'drizzle-orm'
import { mcpServers, organizations, workspaces, type Database } from '@weavz/core/db'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import type { Runtime } from '@weavz/core/providers'
import { ensureWorkspaceMcpServer, workspaceWithMcp } from '../mcp/workspace-server'
import { findFreshOrganizationSession, lockOrganizationMetadata, parseOrganizationMetadata } from '../organizations/metadata'

type Metadata = Record<string, unknown>
const object = (value: unknown): value is Metadata => value !== null && typeof value === 'object' && !Array.isArray(value)
export const isProjectManager = (role?: string) => role?.split(',').some(value => ['owner', 'admin'].includes(value.trim())) ?? false

export class ProjectContextError extends Error {
  constructor(public status: 401 | 403 | 404 | 409, public code: string, message: string, public details?: unknown) { super(message) }
}

/** Organization metadata is shared with other features. Never replace an opaque
 * legacy value or a namespace owned by another shape. */
export function parseProjectMetadata(raw: string | null): { metadata: Metadata; dashboard: Metadata; defaultWorkspaceId?: string; invalidDefault?: true } {
  const metadata = parseOrganizationMetadata(raw)
  if (!object(metadata) || (metadata.weavzDashboard !== undefined && !object(metadata.weavzDashboard))) {
    throw new ProjectContextError(409, 'PROJECT_METADATA_UNSUPPORTED', 'This project needs an administrator to review its settings.')
  }
  const dashboard = (metadata.weavzDashboard || {}) as Metadata
  const reference = dashboard.defaultWorkspaceId
  if (reference !== undefined && (typeof reference !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference))) {
    return { metadata, dashboard, invalidDefault: true }
  }
  return { metadata, dashboard, ...(reference === undefined ? {} : { defaultWorkspaceId: (reference as string).toLowerCase() }) }
}

export async function requireFreshProjectSession(db: Database, input: { orgId: string; userId: string; sessionId: string }, lock = false, allowUnsetOrg = false) {
  const session = await findFreshOrganizationSession(db, input, lock, allowUnsetOrg)
  if (!session) throw new ProjectContextError(403, 'PROJECT_SESSION_CHANGED', 'Your project access changed. Refresh and try again.')
  return { canManage: isProjectManager(session.role) }
}

export async function readProjectContext(db: Database, orgId: string, canManage: boolean, publicUrl: string) {
  const [org] = await db.select({ metadata: organizations.metadata }).from(organizations).where(eq(organizations.id, orgId)).limit(1)
  if (!org) throw new ProjectContextError(404, 'PROJECT_NOT_FOUND', 'Project not found.')
  const rows = await db.select().from(workspaces).where(eq(workspaces.orgId, orgId)).orderBy(asc(workspaces.createdAt), asc(workspaces.id))
  const available = rows.filter(workspace => !workspace.suspended && !workspace.suspendedAt)
  const candidates = available.map(({ id, name }) => ({ id, name }))
  const base = { orgId, candidates, canManage }
  let reference: string | undefined
  try {
    const parsed = parseProjectMetadata(org.metadata)
    if (parsed.invalidDefault) return { ...base, status: 'default_unavailable' as const, workspace: null }
    reference = parsed.defaultWorkspaceId
  } catch (error) {
    if (!(error instanceof ProjectContextError)) throw error
    return { ...base, status: 'default_unavailable' as const, workspace: null }
  }
  const workspace = reference ? available.find(row => row.id === reference) : available.length === 1 ? available[0] : null
  if (!workspace) return { ...base, status: reference ? 'default_unavailable' as const : available.length ? 'selection_required' as const : 'needs_setup' as const, workspace: null }
  const [server] = await db.select().from(mcpServers).where(and(eq(mcpServers.orgId, orgId), eq(mcpServers.workspaceId, workspace.id), eq(mcpServers.isCanonical, true))).limit(1)
  return { ...base, status: 'ready' as const, workspace: server ? workspaceWithMcp(workspace, server, publicUrl) : { ...workspace, mcpServer: null } }
}

/** Caller owns the transaction. Keep this lock shared with personal bootstrap;
 * lock order is optional personal user lock, org advisory lock, org row, then
 * session/member and workspace/server rows. Existing endpoint identity is reused. */
export async function setupProjectContext(db: Database, runtime: Runtime, input: {
  orgId: string; userId: string; sessionId: string; workspaceId?: string; personal?: boolean
}) {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`personal-workspace:${input.orgId}`}, 0))`)
  const org = await lockOrganizationMetadata(db, input.orgId)
  if (!org) throw new ProjectContextError(404, 'PROJECT_NOT_FOUND', 'Project not found.')
  const { canManage } = await requireFreshProjectSession(db, input, true, input.personal)
  if (!canManage && !input.personal) throw new ProjectContextError(403, 'ORG_MANAGER_REQUIRED', 'An owner or admin must prepare this project.')
  const parsed = parseProjectMetadata(org.metadata)
  let context = await readProjectContext(db, input.orgId, canManage, runtime.config.publicUrl)
  if (context.status === 'default_unavailable' && !input.workspaceId) throw new ProjectContextError(409, 'PROJECT_DEFAULT_UNAVAILABLE', 'The project’s default configuration is unavailable. Ask an administrator to review it.')
  if (context.status === 'ready' && parsed.defaultWorkspaceId && input.workspaceId && parsed.defaultWorkspaceId !== input.workspaceId) {
    throw new ProjectContextError(409, 'PROJECT_DEFAULT_ALREADY_CONFIGURED', 'This project already has a default configuration.')
  }
  if (input.workspaceId && !context.candidates.some(row => row.id === input.workspaceId)) {
    throw new ProjectContextError(404, 'WORKSPACE_NOT_FOUND', 'Configuration not found in this project.')
  }
  if (context.status === 'selection_required' && !input.workspaceId) throw new ProjectContextError(409, 'PROJECT_SETUP_REQUIRED', 'Choose the existing configuration this project should open.')
  let workspaceId = input.workspaceId || context.workspace?.id
  if (!workspaceId) {
    if (!canManage) throw new ProjectContextError(403, 'ORG_MANAGER_REQUIRED', 'An owner or admin must prepare this project.')
    const quota = await checkResourceQuota(db, runtime.cache, input.orgId, 'workspaces', undefined, { billingEnabled: isBillingEnforced(runtime.config) })
    if (!quota.allowed) throw new ProjectContextError(403, 'QUOTA_EXCEEDED', 'This project has reached its workspace limit.', quota)
    const [created] = await db.insert(workspaces).values({ orgId: input.orgId, name: input.personal ? 'My AI' : 'Production', slug: `production-${crypto.randomUUID().slice(0, 8)}` }).returning()
    workspaceId = created.id
  }
  // Lock and recheck availability before ensuring an endpoint. Never create a
  // usable default for a workspace concurrently suspended by an administrator.
  const [workspace] = await db.select().from(workspaces).where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, input.orgId))).for('update').limit(1)
  if (!workspace || workspace.suspended || workspace.suspendedAt) throw new ProjectContextError(409, 'PROJECT_DEFAULT_UNAVAILABLE', 'The project’s configuration is unavailable.')
  if (canManage) await ensureWorkspaceMcpServer(db, { orgId: input.orgId, workspaceId, createdBy: input.userId })
  else {
    // Personal setup may reuse existing access, but cannot provision or adopt
    // an organization-wide endpoint on behalf of an ordinary member.
    const [canonical] = await db.select({ id: mcpServers.id }).from(mcpServers).where(and(
      eq(mcpServers.orgId, input.orgId), eq(mcpServers.workspaceId, workspaceId), eq(mcpServers.isCanonical, true),
    )).for('share').limit(1)
    if (!canonical) throw new ProjectContextError(403, 'ORG_MANAGER_REQUIRED', 'An owner or admin must prepare this project’s endpoint.')
  }
  // Ordinary members may keep using the sole existing personal configuration;
  // only a fresh manager can persist a project-wide preference.
  if (canManage && parsed.defaultWorkspaceId !== workspaceId) await db.update(organizations).set({ metadata: JSON.stringify({
    ...parsed.metadata, weavzDashboard: { ...parsed.dashboard, defaultWorkspaceId: workspaceId },
  }), updatedAt: new Date() }).where(eq(organizations.id, input.orgId))
  context = await readProjectContext(db, input.orgId, canManage, runtime.config.publicUrl)
  return { ...context, workspaceId }
}
