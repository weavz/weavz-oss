import type { IntegrationActionMetadata, SerializedIntegrationProperty } from '@weavz/core/integrations'
import type { McpServerTool } from '@weavz/core/db'
import { codeSafeName } from './code-names'

export type McpToolInputValidationIssue =
  | { type: 'unknown'; keys: string[] }
  | { type: 'missing'; keys: string[] }
  | { type: 'invalidStaticOption'; key: string; value: unknown; allowed: unknown[] }
  | { type: 'invalidStaticMultiOption'; key: string; values: unknown[]; allowed: unknown[] }

export class McpToolInputValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpToolInputValidationError'
  }
}

export function validateMcpToolInput(
  tool: Pick<McpServerTool, 'integrationAlias' | 'actionName'>,
  action: IntegrationActionMetadata | undefined,
  input: Record<string, unknown>,
): void {
  if (!action) return

  const issues = collectMcpToolInputValidationIssues(action, input)
  if (issues.length === 0) return

  throw new McpToolInputValidationError(formatMcpToolInputValidationMessage(tool, issues, Object.keys(action.props || {})))
}

export function collectMcpToolInputValidationIssues(
  action: IntegrationActionMetadata | undefined,
  input: Record<string, unknown>,
): McpToolInputValidationIssue[] {
  if (!action) return []

  const props = action?.props || {}
  const expectedKeys = Object.keys(props)
  const expectedKeySet = new Set(expectedKeys)
  const issues: McpToolInputValidationIssue[] = []

  const unknownKeys = Object.keys(input).filter((key) => !expectedKeySet.has(key))
  if (unknownKeys.length > 0) issues.push({ type: 'unknown', keys: unknownKeys })

  const missingKeys = expectedKeys.filter((key) => {
    const prop = props[key]
    return prop.required && (input[key] === undefined || input[key] === null)
  })
  if (missingKeys.length > 0) issues.push({ type: 'missing', keys: missingKeys })

  for (const [key, prop] of Object.entries(props)) {
    const value = input[key]
    if (value === undefined || value === null) continue

    if (prop.type === 'STATIC_DROPDOWN') {
      const allowed = staticOptionValues(prop)
      if (allowed.length > 0 && !allowed.some((option) => valuesEqual(option, value))) {
        issues.push({ type: 'invalidStaticOption', key, value, allowed })
      }
    }

    if (prop.type === 'STATIC_MULTI_SELECT_DROPDOWN') {
      const allowed = staticOptionValues(prop)
      if (allowed.length === 0) continue
      if (!Array.isArray(value)) {
        issues.push({ type: 'invalidStaticMultiOption', key, values: [value], allowed })
        continue
      }
      const invalidValues = value.filter((item) => !allowed.some((option) => valuesEqual(option, item)))
      if (invalidValues.length > 0) {
        issues.push({ type: 'invalidStaticMultiOption', key, values: invalidValues, allowed })
      }
    }
  }

  return issues
}

function staticOptionValues(prop: SerializedIntegrationProperty): unknown[] {
  return prop.options?.options?.map((option) => option.value) || []
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  return JSON.stringify(a) === JSON.stringify(b)
}

export function formatMcpToolInputValidationMessage(
  tool: Pick<McpServerTool, 'integrationAlias' | 'actionName'>,
  issues: McpToolInputValidationIssue[],
  expectedKeys: string[],
): string {
  const target = `${codeSafeName(tool.integrationAlias)}.${codeSafeName(tool.actionName)}`
  const parts = issues.map((issue) => {
    switch (issue.type) {
      case 'unknown':
        return issue.keys.length === 1
          ? `unknown key ${quote(issue.keys[0])}`
          : `unknown keys ${issue.keys.map(quote).join(', ')}`
      case 'missing':
        return issue.keys.length === 1
          ? `missing required key ${quote(issue.keys[0])}`
          : `missing required keys ${issue.keys.map(quote).join(', ')}`
      case 'invalidStaticOption':
        return `invalid value ${formatValue(issue.value)} for ${quote(issue.key)}. Allowed: ${issue.allowed.map(formatValue).join(', ')}`
      case 'invalidStaticMultiOption':
        return `invalid value${issue.values.length === 1 ? '' : 's'} ${issue.values.map(formatValue).join(', ')} for ${quote(issue.key)}. Allowed: ${issue.allowed.map(formatValue).join(', ')}`
    }
  })
  const expected = expectedKeys.length > 0 ? expectedKeys.join(', ') : '(none)'
  return `Invalid input for ${target}: ${parts.join('; ')}. Expected: ${expected}.`
}

function quote(value: string): string {
  return `"${value}"`
}

function formatValue(value: unknown): string {
  const formatted = JSON.stringify(value)
  return formatted === undefined ? String(value) : formatted
}
