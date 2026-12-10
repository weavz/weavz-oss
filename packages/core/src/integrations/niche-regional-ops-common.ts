import { Property } from '@activepieces/pieces-framework'
import { normalizePublicHttpsServiceOrigin, normalizePublicHttpsServiceUrl } from './url-safety'

export type JsonObject = Record<string, unknown>

export function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

export function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${fieldName} must be a JSON object.`)
  return parsed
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

export function normalizePublicOrigin(value: unknown, label: string, fallback?: string): string {
  return normalizePublicHttpsServiceOrigin(value, label, fallback)
}

export function normalizePublicUrl(value: unknown, label: string, fallback?: string): string {
  return normalizePublicHttpsServiceUrl(value, label, fallback)
}

export function normalizeSubdomain(value: unknown, label: string): string {
  const subdomain = requiredString(value, label).toLowerCase()
  if (!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$|^[a-z0-9]$/.test(subdomain)) {
    throw new Error(`${label} must be a DNS-safe subdomain.`)
  }
  return subdomain
}

export function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

export async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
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
  for (const key of [...keys, 'data', 'items', 'results', 'records']) {
    const nested = value[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  for (const nested of Object.values(value)) {
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  return []
}

export function itemMarker(item: JsonObject): string {
  const id = item.id ?? item.uuid ?? item.job_id ?? item.jobId ?? item.ticket_id ?? item.ticketId ?? item.number ?? JSON.stringify(item)
  const updated = item.updated_at ?? item.updatedAt ?? item.modified_at ?? item.modifiedAt ?? item.created_at ?? item.createdAt ?? item.date
  return `${String(id)}:${String(updated ?? '')}`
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

export const pageLimitProps = {
  page: Property.Number({ displayName: 'Page', description: 'Page number where supported.', required: false, defaultValue: 1 }),
  limit: Property.Number({ displayName: 'Limit', description: 'Maximum records to return. Keep bounded for PII-heavy operational records.', required: false, defaultValue: 50 }),
}

export const jsonBodyProp = {
  body: Property.Json({ displayName: 'Request Body', description: 'Exact documented JSON body for this provider endpoint.', required: false }),
}
