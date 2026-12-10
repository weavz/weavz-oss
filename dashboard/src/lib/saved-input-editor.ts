import type { InputPartial } from './api'
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const filled = (value: unknown): boolean => value !== undefined && value !== null && (typeof value === 'string' ? value.trim().length > 0 : Array.isArray(value) ? value.length > 0 : typeof value === 'object' ? Object.keys(value).length > 0 : true)
export function savedInputEditorPatch(prior: InputPartial, draft: {name: string; description: string; values: Record<string, unknown>; enforcedKeys: string[]; isDefault: boolean}) {
  const values = Object.fromEntries(Object.entries(draft.values).filter(([key, value]) => same(value, prior.values[key]) || filled(value)))
  const enforcedKeys = draft.enforcedKeys.filter(key => same(draft.values[key], prior.values[key]) || Object.prototype.hasOwnProperty.call(values, key))
  const next = { ...draft, description: draft.description || null, values, enforcedKeys }
  return Object.fromEntries(Object.entries(next).filter(([key, value]) => !same(value, prior[key as keyof InputPartial]))) as Partial<typeof next>
}
