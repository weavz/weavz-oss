import type { InputPartial } from './api'

/** Match the server's choice and precedence for default inputs. */
export function selectDefaultPartials(
  partials: InputPartial[],
  operation: 'action' | 'trigger',
  operationName: string,
  integrationAlias: string | null,
): InputPartial[] {
  const candidates = partials.filter(partial =>
    partial.isDefault && (partial.integrationAlias ?? null) === integrationAlias,
  ).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  )
  const general = candidates.find(partial => !partial.actionName && !partial.triggerName)
  const specific = candidates.find(partial => operation === 'action'
    ? partial.actionName === operationName && !partial.triggerName
    : partial.triggerName === operationName && !partial.actionName)
  return [general, specific].filter((partial): partial is InputPartial => Boolean(partial))
}

/**
 * Client-side merge utility for partials.
 * Mirrors the server-side mergePartialValues logic.
 *
 * Merge order (shallow):
 *   inputDefaults → partial non-enforced values → runtimeInput → enforced values
 */
export function mergePartialValues(
  inputDefaults: Record<string, unknown>,
  partials: InputPartial[],
  runtimeInput: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...inputDefaults }

  const allEnforcedKeys = getEnforcedKeys(partials)

  // Layer non-enforced partial values
  for (const partial of partials) {
    const values = partial.values || {}
    for (const [key, value] of Object.entries(values)) {
      if (!allEnforcedKeys.has(key)) {
        merged[key] = value
      }
    }
  }

  // Layer runtime input
  for (const [key, value] of Object.entries(runtimeInput)) {
    if (!allEnforcedKeys.has(key)) {
      merged[key] = value
    }
  }

  // Force-apply enforced values
  for (const partial of partials) {
    const enforcedKeys = partial.enforcedKeys || []
    const values = partial.values || {}
    for (const key of enforcedKeys) {
      if (key in values) {
        merged[key] = values[key]
      }
    }
  }

  return merged
}

/**
 * Collects all enforced keys across partials into a Set.
 */
export function getEnforcedKeys(partials: InputPartial[]): Set<string> {
  const keys = new Set<string>()
  for (const partial of partials) {
    for (const key of partial.enforcedKeys || []) {
      keys.add(key)
    }
  }
  return keys
}

/**
 * Checks if the current values differ from the loaded partial values.
 */
export function isPartialDirty(
  currentValues: Record<string, unknown>,
  originalValues: Record<string, unknown>,
): boolean {
  const currentKeys = Object.keys(currentValues)
  const originalKeys = Object.keys(originalValues)

  if (currentKeys.length !== originalKeys.length) return true

  for (const key of currentKeys) {
    if (JSON.stringify(currentValues[key]) !== JSON.stringify(originalValues[key])) {
      return true
    }
  }

  return false
}
