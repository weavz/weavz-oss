export function getPropertyDefaultValues(
  props: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {}
  if (!props) return defaults

  for (const [key, prop] of Object.entries(props)) {
    if (prop && typeof prop === 'object' && 'defaultValue' in prop && prop.defaultValue !== undefined) {
      defaults[key] = prop.defaultValue
    }
  }

  return defaults
}

export function applyPropertyDefaults(
  props: Record<string, unknown> | undefined,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const defaults = getPropertyDefaultValues(props)
  if (Object.keys(defaults).length === 0) return input

  const merged = { ...defaults, ...input }
  for (const key of Object.keys(defaults)) {
    if (input[key] === undefined) merged[key] = defaults[key]
  }
  return merged
}

export function applyActionInputDefaults(
  action: { props?: Record<string, unknown> } | null | undefined,
  input: Record<string, unknown>,
): Record<string, unknown> {
  return applyPropertyDefaults(action?.props, input)
}
