const MAX_INTENT_CHARS = 80
const MAX_INTENT_BYTES = 256

const CONTROL_AND_INVISIBLE_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F]/g
const WHITESPACE_RE = /\s+/g

function truncateUtf8(value: string, maxBytes: number): string {
  if (new TextEncoder().encode(value).byteLength <= maxBytes) return value
  let output = ''
  for (const char of value) {
    const candidate = output + char
    if (new TextEncoder().encode(candidate).byteLength > maxBytes) break
    output = candidate
  }
  return output.trim()
}

export function sanitizeComputerIntent(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  let text = value.normalize('NFKC')
    .replace(CONTROL_AND_INVISIBLE_RE, ' ')
    .replace(WHITESPACE_RE, ' ')
    .trim()
  text = text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\bAuthorization\s*:\s*(?:Bearer|Basic)?\s*[A-Za-z0-9._~+/=-]+/gi, 'Authorization: [redacted]')
    .replace(/\bCookie\s*:\s*[A-Za-z0-9._~+/=;:%-]+/gi, 'Cookie: [redacted]')
    .replace(/\b(?:clt|wvz|mcp)_[A-Za-z0-9._~+/=-]+/g, '[redacted]')
    .replace(/\b(token|password|secret|api[\s_-]?key|authorization|cookie)=([^\s&]+)/gi, (_match, key) => `${key}=[redacted]`)
    .replace(/\b(token|password|secret|api[\s_-]?key)\s*:\s*([^\s&]+)/gi, (_match, key) => `${key}: [redacted]`)
  text = text.replace(WHITESPACE_RE, ' ').trim()
  if (!text) return undefined
  if (Array.from(text).length > MAX_INTENT_CHARS) {
    text = Array.from(text).slice(0, MAX_INTENT_CHARS).join('').trim()
  }
  text = truncateUtf8(text, MAX_INTENT_BYTES)
  return text || undefined
}

function stripStepIntent(step: unknown): unknown {
  if (!step || typeof step !== 'object' || Array.isArray(step)) return step
  const input = step as Record<string, unknown>
  const output: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (key === 'intent') continue
    if (key === 'params' && value && typeof value === 'object' && !Array.isArray(value)) {
      const params = { ...(value as Record<string, unknown>) }
      delete params.intent
      output.params = params
      continue
    }
    output[key] = value
  }
  return output
}

export function stripComputerIntentFields<T extends Record<string, unknown>>(value: T): T {
  const output: Record<string, unknown> = { ...value }
  delete output.intent
  if (Array.isArray(output.steps)) {
    output.steps = output.steps.map(stripStepIntent)
  }
  return output as T
}
