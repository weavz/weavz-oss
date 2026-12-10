import type { IntegrationProperty } from '@/lib/api'

export function getPropertyDefaultValues(
  properties: Record<string, IntegrationProperty> | undefined,
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {}
  if (!properties) return defaults

  for (const [key, property] of Object.entries(properties)) {
    if (property.defaultValue !== undefined) {
      defaults[key] = property.defaultValue
    }
  }

  return defaults
}

export function applyPropertyDefaults(
  properties: Record<string, IntegrationProperty> | undefined,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const defaults = getPropertyDefaultValues(properties)
  if (Object.keys(defaults).length === 0) return values

  const merged = { ...defaults, ...values }
  for (const key of Object.keys(defaults)) {
    if (values[key] === undefined) merged[key] = defaults[key]
  }
  return merged
}
