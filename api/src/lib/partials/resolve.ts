import { inputPartials, type InputPartial } from '@weavz/core/db'
import { eq, and, isNull, inArray, desc } from 'drizzle-orm'
import type { Database } from '@weavz/core/db'

// ============================================================================
// ERROR CLASSES
// ============================================================================

export class PartialNotFoundError extends Error {
  constructor(ref: string) {
    super(`Input partial not found: ${ref}`)
    this.name = 'PartialNotFoundError'
  }
}

export class PartialAccessDeniedError extends Error {
  constructor(ref: string) {
    super(`Access denied to input partial: ${ref}`)
    this.name = 'PartialAccessDeniedError'
  }
}

export class PartialScopeMismatchError extends Error {
  constructor(partialName: string, message: string) {
    super(`Input partial '${partialName}' ${message}`)
    this.name = 'PartialScopeMismatchError'
  }
}

export type PartialOperationType = 'action' | 'trigger'

// ============================================================================
// UUID DETECTION
// ============================================================================

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ============================================================================
// RESOLVE PARTIALS
// ============================================================================

/**
 * Resolves partial references (UUID or name) to InputPartial records.
 * Validates org ownership + workspace ownership.
 */
export async function resolvePartials(
  db: Database,
  orgId: string,
  workspaceId: string,
  partialRefs: string[],
): Promise<InputPartial[]> {
  if (partialRefs.length === 0) return []

  const uuids: string[] = []
  const names: string[] = []

  for (const ref of partialRefs) {
    if (UUID_RE.test(ref)) {
      uuids.push(ref)
    } else {
      names.push(ref)
    }
  }

  const results: InputPartial[] = []

  // Fetch by UUIDs
  if (uuids.length > 0) {
    const byId = await db
      .select()
      .from(inputPartials)
      .where(
        and(
          inArray(inputPartials.id, uuids),
          eq(inputPartials.orgId, orgId),
          eq(inputPartials.workspaceId, workspaceId),
        ),
      )
    results.push(...byId)
  }

  // Fetch by names
  if (names.length > 0) {
    const byName = await db
      .select()
      .from(inputPartials)
      .where(
        and(
          inArray(inputPartials.name, names),
          eq(inputPartials.orgId, orgId),
          eq(inputPartials.workspaceId, workspaceId),
        ),
      )
    results.push(...byName)
  }

  // Validate all refs resolved
  const resolvedIds = new Set(results.map((p) => p.id))
  const resolvedNames = new Set(results.map((p) => p.name))

  for (const ref of partialRefs) {
    if (UUID_RE.test(ref)) {
      if (!resolvedIds.has(ref)) throw new PartialNotFoundError(ref)
    } else {
      if (!resolvedNames.has(ref)) throw new PartialNotFoundError(ref)
    }
  }

  // Return in requested order
  const refOrder = new Map<string, number>()
  partialRefs.forEach((ref, i) => refOrder.set(ref, i))

  return results.sort((a, b) => {
    const aIdx = refOrder.get(a.id) ?? refOrder.get(a.name) ?? 0
    const bIdx = refOrder.get(b.id) ?? refOrder.get(b.name) ?? 0
    return aIdx - bIdx
  })
}

export function validatePartialsForOperation(
  partials: InputPartial[],
  integrationName: string,
  operationType: PartialOperationType,
  operationName: string,
  integrationAlias?: string | null,
): void {
  for (const partial of partials) {
    if (partial.integrationName !== integrationName) {
      throw new PartialScopeMismatchError(partial.name, `targets ${partial.integrationName}, not ${integrationName}`)
    }

    const partialAlias = partial.integrationAlias ?? null
    const targetAlias = integrationAlias ?? null
    if (partialAlias !== targetAlias) {
      throw new PartialScopeMismatchError(partial.name, `targets alias ${partialAlias || 'none'}, not ${targetAlias || 'none'}`)
    }

    if (operationType === 'action') {
      if (partial.triggerName) {
        throw new PartialScopeMismatchError(partial.name, `targets trigger ${partial.triggerName}, not action ${operationName}`)
      }
      if (partial.actionName && partial.actionName !== operationName) {
        throw new PartialScopeMismatchError(partial.name, `targets action ${partial.actionName}, not ${operationName}`)
      }
    } else {
      if (partial.actionName) {
        throw new PartialScopeMismatchError(partial.name, `targets action ${partial.actionName}, not trigger ${operationName}`)
      }
      if (partial.triggerName && partial.triggerName !== operationName) {
        throw new PartialScopeMismatchError(partial.name, `targets trigger ${partial.triggerName}, not ${operationName}`)
      }
    }
  }
}

export async function resolveOperationPartials(
  db: Database,
  orgId: string,
  workspaceId: string,
  partialRefs: string[],
  integrationName: string,
  operationType: PartialOperationType,
  operationName: string,
  integrationAlias?: string | null,
): Promise<InputPartial[]> {
  const partials = await resolvePartials(db, orgId, workspaceId, partialRefs)
  validatePartialsForOperation(partials, integrationName, operationType, operationName, integrationAlias)
  return partials
}

// ============================================================================
// RESOLVE DEFAULT PARTIALS
// ============================================================================

/**
 * Resolves default partials for a given scope.
 * Returns up to 2 partials: integration-wide first, then operation-specific.
 * Operation-specific values win on key conflicts (applied second).
 */
export async function resolveDefaultPartials(
  db: Database,
  workspaceId: string,
  integrationName: string,
  operationType: PartialOperationType,
  operationName: string,
  integrationAlias?: string | null,
): Promise<InputPartial[]> {
  return db.transaction(async (tx) => {
    const conditions = [
      eq(inputPartials.workspaceId, workspaceId),
      eq(inputPartials.isDefault, true),
      eq(inputPartials.integrationName, integrationName),
    ]
    if (integrationAlias) {
      conditions.push(eq(inputPartials.integrationAlias, integrationAlias))
    } else {
      conditions.push(isNull(inputPartials.integrationAlias))
    }

    const defaults = await tx
      .select()
      .from(inputPartials)
      .where(and(...conditions))
      // Older races may have left more than one enabled default for a scope.
      // Prefer the most recently changed row, with a stable tie-break, until
      // the next explicit default change clears the older rows.
      .orderBy(desc(inputPartials.updatedAt), desc(inputPartials.createdAt), inputPartials.id)

    const preferAlias = (a: InputPartial, b: InputPartial) => {
      if (!integrationAlias) return 0
      const aMatches = a.integrationAlias === integrationAlias
      const bMatches = b.integrationAlias === integrationAlias
      if (aMatches === bMatches) return 0
      return aMatches ? -1 : 1
    }

    const orderedDefaults = [...defaults].sort(preferAlias)

    // Separate into integration-wide and operation-specific. A trigger-scoped
    // partial must never bleed into action execution, or the reverse.
    const integrationWide = orderedDefaults.find((p) => p.actionName === null && p.triggerName === null)
    const operationSpecific = orderedDefaults.find((p) => operationType === 'action'
      ? p.actionName === operationName && p.triggerName === null
      : p.triggerName === operationName && p.actionName === null
    )

    const result: InputPartial[] = []
    if (integrationWide) result.push(integrationWide)
    if (operationSpecific) result.push(operationSpecific)

    return result
  })
}

// ============================================================================
// MERGE PARTIAL VALUES
// ============================================================================

/**
 * Merges input values with partials following the priority order:
 *   inputDefaults → partial non-enforced values → runtimeInput → enforced values
 *
 * All merges are shallow (Object.assign).
 */
export function mergePartialValues(
  inputDefaults: Record<string, unknown>,
  partials: InputPartial[],
  runtimeInput: Record<string, unknown>,
): Record<string, unknown> {
  // Step 1: Start with input defaults
  const merged: Record<string, unknown> = { ...inputDefaults }

  // Collect all enforced keys across partials
  const allEnforcedKeys = getEnforcedKeys(partials)

  // Step 2: Layer non-enforced partial values
  for (const partial of partials) {
    const values = (partial.values as Record<string, unknown>) || {}
    for (const [key, value] of Object.entries(values)) {
      if (!allEnforcedKeys.has(key)) {
        merged[key] = value
      }
    }
  }

  // Step 3: Layer runtime input
  for (const [key, value] of Object.entries(runtimeInput)) {
    if (!allEnforcedKeys.has(key)) {
      merged[key] = value
    }
  }

  // Step 4: Force-apply all enforced values (wins everything)
  for (const partial of partials) {
    const enforcedKeys = (partial.enforcedKeys as string[]) || []
    const values = (partial.values as Record<string, unknown>) || {}
    for (const key of enforcedKeys) {
      if (key in values) {
        merged[key] = values[key]
      }
    }
  }

  return merged
}

// ============================================================================
// GET ENFORCED KEYS
// ============================================================================

/**
 * Collects all enforced keys across partials into a Set.
 */
export function getEnforcedKeys(partials: InputPartial[]): Set<string> {
  const keys = new Set<string>()
  for (const partial of partials) {
    const enforcedKeys = (partial.enforcedKeys as string[]) || []
    for (const key of enforcedKeys) {
      keys.add(key)
    }
  }
  return keys
}
