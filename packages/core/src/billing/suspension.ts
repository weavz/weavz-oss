import type { Database } from '../db/client'
import { workspaces, connections, mcpServers } from '../db/schema'
import { eq, and, desc, inArray, sql } from 'drizzle-orm'
import { getPlanLimits, type PlanName } from './plans'

/**
 * Simple hash function to convert org ID to int64 for advisory lock
 */
function hashCode(str: string): number {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i)
    hash = ((hash << 5) - hash) + char
    hash = hash & hash // Convert to 32bit integer
  }
  return Math.abs(hash)
}

/**
 * Suspend resources that exceed free tier limits after subscription ends
 * Called by webhook handler when subscription.deleted event fires
 * Uses transaction with advisory lock to prevent race conditions
 */
export async function suspendOverLimitResources(db: Database, orgId: string, plan: PlanName) {
  // Acquire advisory lock to prevent concurrent suspension
  const lockKey = hashCode(orgId)

  return await db.transaction(async (tx) => {
    // Acquire PostgreSQL advisory lock for this org
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockKey})`)

    const limits = getPlanLimits(plan)

    // Parallel count queries - fetch all resources sorted by createdAt DESC (newest first)
    const [workspacesData, connectionsData, serversData] = await Promise.all([
      Number.isFinite(limits.workspaces) ? tx.select({ id: workspaces.id, createdAt: workspaces.createdAt })
        .from(workspaces)
        .where(and(eq(workspaces.orgId, orgId), eq(workspaces.suspended, false)))
        .orderBy(desc(workspaces.createdAt)) : Promise.resolve([]),
      Number.isFinite(limits.connections) ? tx.select({ id: connections.id, createdAt: connections.createdAt })
        .from(connections)
        .where(and(eq(connections.orgId, orgId), eq(connections.suspended, false)))
        .orderBy(desc(connections.createdAt)) : Promise.resolve([]),
      Number.isFinite(limits.mcpServers) ? tx.select({ id: mcpServers.id, createdAt: mcpServers.createdAt })
        .from(mcpServers)
        .where(and(eq(mcpServers.orgId, orgId), eq(mcpServers.suspended, false)))
        .orderBy(desc(mcpServers.createdAt)) : Promise.resolve([]),
    ])

    const suspended = { workspaces: 0, connections: 0, mcpServers: 0 }

    // Batch suspensions - only suspend excess resources (newest first, keep oldest)
    const suspendOps = []

    if (workspacesData.length > limits.workspaces) {
      const toSuspend = workspacesData.slice(0, workspacesData.length - limits.workspaces)
      suspended.workspaces = toSuspend.length
      suspendOps.push(
        tx.update(workspaces)
          .set({ suspended: true, suspendedAt: new Date(), suspendReason: 'plan_limit_exceeded' })
          .where(inArray(workspaces.id, toSuspend.map(p => p.id)))
      )
    }

    if (connectionsData.length > limits.connections) {
      const toSuspend = connectionsData.slice(0, connectionsData.length - limits.connections)
      suspended.connections = toSuspend.length
      suspendOps.push(
        tx.update(connections)
          .set({ suspended: true, suspendedAt: new Date(), suspendReason: 'plan_limit_exceeded' })
          .where(inArray(connections.id, toSuspend.map(c => c.id)))
      )
    }

    if (serversData.length > limits.mcpServers) {
      const toSuspend = serversData.slice(0, serversData.length - limits.mcpServers)
      suspended.mcpServers = toSuspend.length
      suspendOps.push(
        tx.update(mcpServers)
          .set({ suspended: true, suspendedAt: new Date(), suspendReason: 'plan_limit_exceeded' })
          .where(inArray(mcpServers.id, toSuspend.map(s => s.id)))
      )
    }

    // Execute all suspensions (within transaction)
    if (suspendOps.length > 0) {
      await Promise.all(suspendOps)
    }

    console.log(`[Suspension] Org ${orgId} downgraded to ${plan}. Suspended: ${suspended.workspaces} workspaces, ${suspended.connections} connections, ${suspended.mcpServers} MCP servers`)
    return suspended

    // Advisory lock released automatically at transaction end
  })
}

/**
 * Reactivate only billing-suspended resources when an org upgrades
 * Uses transaction with advisory lock to prevent race conditions
 */
export async function reactivateSuspendedResources(db: Database, orgId: string) {
  const lockKey = hashCode(orgId)

  return await db.transaction(async (tx) => {
    // Acquire PostgreSQL advisory lock for this org
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockKey})`)

    await Promise.all([
      tx.update(workspaces)
        .set({ suspended: false, suspendedAt: null, suspendReason: null })
        .where(and(eq(workspaces.orgId, orgId), eq(workspaces.suspended, true), eq(workspaces.suspendReason, 'plan_limit_exceeded'))),
      tx.update(connections)
        .set({ suspended: false, suspendedAt: null, suspendReason: null })
        .where(and(eq(connections.orgId, orgId), eq(connections.suspended, true), eq(connections.suspendReason, 'plan_limit_exceeded'))),
      tx.update(mcpServers)
        .set({ suspended: false, suspendedAt: null, suspendReason: null })
        .where(and(eq(mcpServers.orgId, orgId), eq(mcpServers.suspended, true), eq(mcpServers.suspendReason, 'plan_limit_exceeded'))),
    ])

    console.log(`[Suspension] Reactivated billing-suspended resources for org ${orgId}`)

    // Advisory lock released automatically at transaction end
  })
}

/**
 * Get count of suspended resources for an org
 */
export async function getSuspendedResourceCounts(db: Database, orgId: string): Promise<{
  workspaces: number
  connections: number
  mcpServers: number
  total: number
}> {
  const [workspacesCount, connectionsCount, serversCount] = await Promise.all([
    db.select({ count: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.orgId, orgId), eq(workspaces.suspended, true)))
      .then(rows => rows.length),
    db.select({ count: connections.id })
      .from(connections)
      .where(and(eq(connections.orgId, orgId), eq(connections.suspended, true)))
      .then(rows => rows.length),
    db.select({ count: mcpServers.id })
      .from(mcpServers)
      .where(and(eq(mcpServers.orgId, orgId), eq(mcpServers.suspended, true)))
      .then(rows => rows.length),
  ])

  const total = workspacesCount + connectionsCount + serversCount

  return { workspaces: workspacesCount, connections: connectionsCount, mcpServers: serversCount, total }
}
