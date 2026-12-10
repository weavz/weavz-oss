import { Property } from '@activepieces/pieces-framework'
import { normalizePublicHttpsServiceOrigin } from './url-safety'

export type JsonObject = Record<string, unknown>

export function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

export function compact(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => {
    if (!hasValue(value)) return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
}

export function customAuth<T extends JsonObject>(authInput: unknown, label: string): T {
  const value = isRecord(authInput) && isRecord(authInput.props) ? authInput.props : authInput
  if (!isRecord(value)) throw new Error(`${label} is required.`)
  return value as T
}

export function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
  return value.trim()
}

export function normalizeBaseUrl(value: unknown, label: string): string {
  return normalizePublicHttpsServiceOrigin(value, label)
}

export function encodeSegment(value: unknown, label: string): string {
  const segment = requiredString(value, label)
  if (segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) throw new Error(`${label} must be a single path segment.`)
  return encodeURIComponent(segment)
}

export function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

export function parseJsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

export function parseJsonValue(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

export async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

export async function requestJson(provider: string, url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, init)
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`${provider} API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

export function recordsFromResponse(value: unknown, keys: string[] = []): JsonObject[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []
  for (const key of [...keys, 'data', 'items', 'results', 'devices', 'homeappliances']) {
    const nested = value[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
    if (isRecord(nested)) {
      for (const child of Object.values(nested)) {
        if (Array.isArray(child)) return child.filter(isRecord)
      }
    }
  }
  for (const nested of Object.values(value)) {
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  return []
}

export function itemMarker(item: JsonObject): string {
  const id = item.id ?? item.uid ?? item.name ?? item.entity_id ?? item.entityId ?? item.deviceId ?? item.device_id ?? item.haId ?? item.clientid ?? JSON.stringify(item)
  const state = item.state ?? item.status ?? item.online ?? item.connected ?? item.value
  const updated = item.last_updated ?? item.lastUpdated ?? item.updated_at ?? item.updatedAt ?? item.time ?? item.timestamp
  return `${String(id)}:${String(state ?? '')}:${String(updated ?? '')}`
}

export async function baselineState(context: { store: { put(key: string, value: unknown): Promise<unknown> } }, key: string, items: JsonObject[]) {
  const state: JsonObject = {}
  for (const item of items) state[itemMarker(item)] = true
  await context.store.put(key, state)
}

export async function changedItems(context: { store: { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<unknown> } }, key: string, items: JsonObject[]) {
  const stored = await context.store.get(key)
  const previous = isRecord(stored) ? stored : {}
  const next: JsonObject = {}
  const changes: JsonObject[] = []
  for (const item of items) {
    const marker = itemMarker(item)
    next[marker] = true
    if (!previous[marker]) changes.push(item)
  }
  await context.store.put(key, next)
  return changes
}

export const boundedLimitProp = Property.Number({
  displayName: 'Limit',
  description: 'Maximum records to request where the provider supports pagination.',
  required: false,
  defaultValue: 50,
})
