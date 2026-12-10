import type { ApprovalInputPreview } from './types'

const REDACTED = '[REDACTED]'
const TRUNCATED = '[TRUNCATED]'

const SENSITIVE_KEY_RE = /(^|[_-])(password|passcode|secret|token|authorization|cookie|credential|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|oauth[_-]?token|session[_-]?token|id[_-]?token|private[_-]?key|client[_-]?secret|bearer)($|[_-])/i
const SENSITIVE_STRING_PATTERNS: RegExp[] = [
  /(authorization\s*:\s*(?:bearer|basic)\s+)[a-z0-9._~+/=-]{8,}/gi,
  /(\bbearer\s+)[a-z0-9._~+/=-]{12,}/gi,
  /([?&](?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|secret|client_secret|password)=)[^&\s]+/gi,
  /((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|secret|client_secret|password)\s*[:=]\s*)["']?[^"',&\s;}]+/gi,
]

export interface ApprovalPreviewOptions {
  enforcedKeys?: string[]
  hiddenKeys?: string[]
  maxDepth?: number
  maxArrayItems?: number
  maxStringLength?: number
}

interface PreviewState {
  redactedPaths: Set<string>
  truncated: boolean
}

function normalizePath(path: string): string {
  return path.trim().replace(/\[(\d+)\]/g, '.$1').toLowerCase()
}

function normalizeSensitiveKey(key: string): string {
  return key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s.]+/g, '_')
    .replace(/-+/g, '_')
    .toLowerCase()
}

function buildHiddenKeySet(options: ApprovalPreviewOptions): Set<string> {
  const keys = new Set<string>()
  for (const key of [...(options.enforcedKeys || []), ...(options.hiddenKeys || [])]) {
    const normalized = normalizePath(key)
    if (normalized) keys.add(normalized)
  }
  return keys
}

function shouldRedactKey(key: string, path: string, hiddenKeys: Set<string>): boolean {
  const normalizedKey = key.toLowerCase()
  const normalizedSensitiveKey = normalizeSensitiveKey(key)
  const normalizedPath = normalizePath(path)
  return SENSITIVE_KEY_RE.test(normalizedSensitiveKey)
    || hiddenKeys.has(normalizedKey)
    || hiddenKeys.has(normalizedPath)
}

function redactSensitiveString(value: string): { value: string; redacted: boolean } {
  let redacted = false
  let result = value
  for (const pattern of SENSITIVE_STRING_PATTERNS) {
    result = result.replace(pattern, (_match, prefix: string) => {
      redacted = true
      return `${prefix}${REDACTED}`
    })
  }
  return { value: result, redacted }
}

function redactValue(
  value: unknown,
  path: string,
  hiddenKeys: Set<string>,
  options: Required<Pick<ApprovalPreviewOptions, 'maxDepth' | 'maxArrayItems' | 'maxStringLength'>>,
  state: PreviewState,
  depth: number,
): unknown {
  if (depth > options.maxDepth) {
    state.truncated = true
    return TRUNCATED
  }

  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (value === undefined) return null
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()

  if (typeof value === 'string') {
    const sanitized = redactSensitiveString(value)
    if (sanitized.redacted) state.redactedPaths.add(path)
    if (sanitized.value.length <= options.maxStringLength) return sanitized.value
    state.truncated = true
    return `${sanitized.value.slice(0, options.maxStringLength)}...`
  }

  if (Array.isArray(value)) {
    if (value.length > options.maxArrayItems) state.truncated = true
    return value
      .slice(0, options.maxArrayItems)
      .map((item, index) => redactValue(item, `${path}[${index}]`, hiddenKeys, options, state, depth + 1))
  }

  if (typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, fieldValue] of Object.entries(value as Record<string, unknown>)) {
      const fieldPath = path ? `${path}.${key}` : key
      if (shouldRedactKey(key, fieldPath, hiddenKeys)) {
        result[key] = REDACTED
        state.redactedPaths.add(fieldPath)
        continue
      }
      result[key] = redactValue(fieldValue, fieldPath, hiddenKeys, options, state, depth + 1)
    }
    return result
  }

  return String(value)
}

export function isSensitiveApprovalKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(normalizeSensitiveKey(key))
}

export function createApprovalInputPreview(input: unknown, options: ApprovalPreviewOptions = {}): ApprovalInputPreview {
  const hiddenKeys = buildHiddenKeySet(options)
  const state: PreviewState = { redactedPaths: new Set<string>(), truncated: false }
  const normalizedOptions = {
    maxDepth: options.maxDepth ?? 8,
    maxArrayItems: options.maxArrayItems ?? 50,
    maxStringLength: options.maxStringLength ?? 2000,
  }
  const value = redactValue(input, '', hiddenKeys, normalizedOptions, state, 0)
  return {
    value,
    redactedPaths: [...state.redactedPaths].sort(),
    truncated: state.truncated,
  }
}

export function redactApprovalInput(input: unknown, options: ApprovalPreviewOptions = {}): unknown {
  return createApprovalInputPreview(input, options).value
}
