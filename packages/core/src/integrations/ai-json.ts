export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export type AskJsonResult = {
  json: JsonValue
  rawText: string
  parsed: true
  outputFormat: 'json'
  producedBy: string
  attempts: number
  schemaProvided: boolean
}

type SecretTextAuth = string | {
  secret_text?: string
  apiKey?: string
  token?: string
  access_token?: string
  props?: SecretTextAuth
}

export function getSecretText(auth: unknown, label: string): string {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: SecretTextAuth }).props
    : auth
  if (typeof value === 'string' && value.trim()) return value
  if (value && typeof value === 'object') {
    const authObject = value as Exclude<SecretTextAuth, string>
    const key = authObject.secret_text || authObject.apiKey || authObject.token || authObject.access_token
    if (typeof key === 'string' && key.trim()) return key
  }
  throw new Error(`${label} API key is required.`)
}

export function normalizeJsonObjectInput(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      throw new Error(`${label} must be a valid JSON object.`)
    }
    throw new Error(`${label} must be a JSON object.`)
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

export function buildJsonPrompt(input: {
  prompt: string
  schema?: Record<string, unknown>
  instructions?: string
}): string {
  const lines = [
    input.instructions?.trim(),
    'Return only valid JSON. Do not wrap it in markdown. Do not include explanatory text outside the JSON value.',
    input.schema
      ? `The JSON must conform to this schema or shape:\n${JSON.stringify(input.schema, null, 2)}`
      : 'Return a JSON object. If the requested answer is a list, wrap it in an object property.',
    `Task:\n${input.prompt}`,
  ].filter((line): line is string => !!line)

  return lines.join('\n\n')
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim()
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return match ? match[1].trim() : trimmed
}

function extractBalancedJsonCandidate(text: string): string | null {
  const source = stripCodeFence(text)
  const start = source.search(/[\[{]/)
  if (start < 0) return null

  const stack: string[] = []
  let inString = false
  let escaped = false

  for (let i = start; i < source.length; i++) {
    const char = source[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }

    if (char === '"') {
      inString = true
      continue
    }

    if (char === '{' || char === '[') {
      stack.push(char === '{' ? '}' : ']')
      continue
    }

    if (char === '}' || char === ']') {
      if (stack.length === 0 || stack[stack.length - 1] !== char) return null
      stack.pop()
      if (stack.length === 0) return source.slice(start, i + 1)
    }
  }

  return null
}

export function parseJsonModelText(text: string): JsonValue {
  const direct = stripCodeFence(text)
  try {
    return JSON.parse(direct) as JsonValue
  } catch {
    const candidate = extractBalancedJsonCandidate(text)
    if (!candidate) {
      throw new Error('Model response did not contain valid JSON.')
    }
    try {
      return JSON.parse(candidate) as JsonValue
    } catch {
      throw new Error('Model response contained JSON-like text that could not be parsed.')
    }
  }
}

export async function runJsonModelWithRetry(input: {
  prompt: string
  schema?: Record<string, unknown>
  instructions?: string
  producedBy: string
  call: (prompt: string, attempt: number) => Promise<string>
}): Promise<AskJsonResult> {
  const firstPrompt = buildJsonPrompt(input)
  let lastText = ''
  let lastError: unknown

  for (let attempt = 1; attempt <= 2; attempt++) {
    const prompt = attempt === 1
      ? firstPrompt
      : [
          firstPrompt,
          'Your previous response was not parseable JSON.',
          `Parse error: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
          'Return only corrected valid JSON.',
        ].join('\n\n')
    lastText = await input.call(prompt, attempt)
    try {
      const json = parseJsonModelText(lastText)
      return {
        json,
        rawText: lastText,
        parsed: true,
        outputFormat: 'json',
        producedBy: input.producedBy,
        attempts: attempt,
        schemaProvided: !!input.schema,
      }
    } catch (error) {
      lastError = error
    }
  }

  throw new Error(`Model did not return valid JSON after 2 attempts. Last response preview: ${lastText.slice(0, 500)}`)
}
