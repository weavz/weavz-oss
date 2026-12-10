import type { TriggerSource } from '@weavz/core/db'

type TriggerMetadata = Record<string, unknown> & {
  triggerInput?: unknown
}

export function getTriggerPropsValue(triggerSource: TriggerSource): Record<string, unknown> {
  const metadata = triggerSource.callbackMetadata as TriggerMetadata | null
  const triggerInput = metadata?.triggerInput

  if (triggerInput && typeof triggerInput === 'object' && !Array.isArray(triggerInput)) {
    return triggerInput as Record<string, unknown>
  }

  return {}
}
