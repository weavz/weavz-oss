import { hashString } from '../crypto'
import type { ApprovalExecutionContext } from './types'

type JsonPrimitive = string | number | boolean | null
type CanonicalValue = JsonPrimitive | CanonicalValue[] | { [key: string]: CanonicalValue }

function normalizeForCanonicalJson(value: unknown): CanonicalValue {
  if (value === null) return null
  if (value === undefined) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(normalizeForCanonicalJson)

  if (typeof value === 'object') {
    const result: Record<string, CanonicalValue> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const fieldValue = (value as Record<string, unknown>)[key]
      if (fieldValue !== undefined) result[key] = normalizeForCanonicalJson(fieldValue)
    }
    return result
  }

  return String(value)
}

export function canonicalizeApprovalValue(value: unknown): string {
  return JSON.stringify(normalizeForCanonicalJson(value))
}

export async function hashApprovalValue(value: unknown): Promise<string> {
  return hashString(canonicalizeApprovalValue(value))
}

export async function createApprovalInputHash(context: ApprovalExecutionContext): Promise<string> {
  return hashApprovalValue({
    orgId: context.orgId,
    workspaceId: context.workspaceId || null,
    endUserId: context.endUserId || null,
    source: context.source,
    mcpServerId: context.mcpServerId || null,
    workspaceIntegrationId: context.workspaceIntegrationId || null,
    integrationName: context.integrationName,
    integrationAlias: context.integrationAlias || null,
    actionName: context.actionName,
    connectionStrategy: context.connectionStrategy || null,
    partialIds: [...(context.partialIds || [])].sort(),
    enforcedKeys: [...(context.enforcedKeys || [])].sort(),
    idempotencyKey: context.idempotencyKey || null,
    requestedByType: context.requestedByType || null,
    requestedById: context.requestedById || null,
    input: context.input,
  })
}
