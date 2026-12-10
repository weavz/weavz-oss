import type {
  ApprovalConnectionStrategy,
  ApprovalEndUserMode,
  ApprovalEvaluationResult,
  ApprovalExecutionContext,
  ApprovalPolicyDecision,
  ApprovalPolicyEvaluationInput,
  ApprovalPolicyMatch,
  ApprovalPolicyRuleSet,
  ApprovalSource,
} from './types'

const DECISION_SEVERITY: Record<ApprovalPolicyDecision, number> = {
  block: 4,
  require_approval: 3,
  notify_only: 2,
  auto_approve: 1,
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

function rulesObject(value: unknown): ApprovalPolicyRuleSet {
  return (value && typeof value === 'object' && !Array.isArray(value)) ? value as ApprovalPolicyRuleSet : {}
}

function matchesOptionalList(value: string | null | undefined, allowed: string[]): boolean {
  if (allowed.length === 0) return true
  if (!value) return false
  return allowed.includes(value)
}

function intersects(values: string[] | undefined, allowed: string[]): boolean {
  if (allowed.length === 0) return true
  if (!values?.length) return false
  return values.some(value => allowed.includes(value))
}

function getPathValue(input: unknown, path: string): unknown {
  const parts = path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map(part => part.trim())
    .filter(Boolean)

  let current = input
  for (const part of parts) {
    if (current === null || current === undefined) return undefined
    if (Array.isArray(current)) {
      const index = Number(part)
      if (!Number.isInteger(index)) return undefined
      current = current[index]
      continue
    }
    if (typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function collectStringValues(input: unknown, values: string[] = [], depth = 0): string[] {
  if (depth > 8 || values.length > 200) return values
  if (typeof input === 'string') {
    if (input.trim()) values.push(input.trim())
    return values
  }
  if (!input || typeof input !== 'object') return values
  if (Array.isArray(input)) {
    for (const item of input) collectStringValues(item, values, depth + 1)
    return values
  }
  for (const value of Object.values(input as Record<string, unknown>)) {
    collectStringValues(value, values, depth + 1)
  }
  return values
}

function normalizeList(values: string[]): string[] {
  return values.map(value => value.trim().toLowerCase()).filter(Boolean)
}

function containsListedValue(values: string[], list: string[]): boolean {
  const normalizedValues = normalizeList(values)
  const normalizedList = normalizeList(list)
  return normalizedValues.some(value => normalizedList.some(item => value === item || value.includes(item)))
}

function emailLikeValues(values: string[]): string[] {
  return values.filter(value => /.+@.+\..+/.test(value))
}

function extractDomains(values: string[]): string[] {
  const domains = new Set<string>()
  for (const value of values) {
    const trimmed = value.trim()
    const emailMatch = trimmed.match(/[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})/i)
    if (emailMatch?.[1]) domains.add(emailMatch[1].toLowerCase())
    try {
      const url = new URL(trimmed)
      if (url.hostname) domains.add(url.hostname.toLowerCase())
    } catch {
      const hostMatch = trimmed.match(/(?:^|\s)([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/:?\s]|$)/i)
      if (hostMatch?.[1]) domains.add(hostMatch[1].toLowerCase())
    }
  }
  return [...domains]
}

function domainMatches(domain: string, rule: string): boolean {
  const normalizedDomain = domain.toLowerCase()
  const normalizedRule = rule.trim().toLowerCase()
  return normalizedDomain === normalizedRule || normalizedDomain.endsWith(`.${normalizedRule}`)
}

function looksLikePath(value: string): boolean {
  return value.startsWith('/') || value.startsWith('storage/') || value.includes('/')
}

function matchesRules(context: ApprovalExecutionContext, rules: ApprovalPolicyRuleSet, reasons: string[]): boolean {
  const categories = stringArray(rules.actionCategories)
  if (categories.length > 0) {
    if (!intersects(context.actionCategories, categories)) return false
    reasons.push(`action category matched ${categories.join(', ')}`)
  }

  const thresholds = Array.isArray(rules.amountThresholds) ? rules.amountThresholds : []
  if (thresholds.length > 0) {
    const matchedThreshold = thresholds.find(threshold => {
      const value = numberValue(getPathValue(context.input, threshold.path))
      if (value === null) return false
      if (threshold.gt !== undefined && value > threshold.gt) return true
      if (threshold.gte !== undefined && value >= threshold.gte) return true
      return false
    })
    if (!matchedThreshold) return false
    reasons.push(`amount threshold matched ${matchedThreshold.path}`)
  }

  const strings = collectStringValues(context.input)
  const recipientDenylist = stringArray(rules.recipientDenylist)
  if (recipientDenylist.length > 0) {
    if (!containsListedValue(strings, recipientDenylist)) return false
    reasons.push('recipient denylist matched')
  }

  const recipientAllowlist = stringArray(rules.recipientAllowlist)
  if (recipientAllowlist.length > 0) {
    const recipients = emailLikeValues(strings)
    if (recipients.length === 0) return false
    const allowed = normalizeList(recipientAllowlist)
    const outsideAllowlist = recipients.some(recipient => !allowed.includes(recipient.toLowerCase()))
    if (!outsideAllowlist) return false
    reasons.push('recipient outside allowlist matched')
  }

  const domains = extractDomains(strings)
  const domainDenylist = stringArray(rules.domainDenylist)
  if (domainDenylist.length > 0) {
    const matched = domains.some(domain => domainDenylist.some(rule => domainMatches(domain, rule)))
    if (!matched) return false
    reasons.push('domain denylist matched')
  }

  const domainAllowlist = stringArray(rules.domainAllowlist)
  if (domainAllowlist.length > 0) {
    if (domains.length === 0) return false
    const outsideAllowlist = domains.some(domain => !domainAllowlist.some(rule => domainMatches(domain, rule)))
    if (!outsideAllowlist) return false
    reasons.push('domain outside allowlist matched')
  }

  const storagePathPrefixes = stringArray(rules.storagePathPrefixes)
  if (storagePathPrefixes.length > 0) {
    const paths = strings.filter(looksLikePath)
    const matched = paths.some(path => storagePathPrefixes.some(prefix => path.startsWith(prefix)))
    if (!matched) return false
    reasons.push('storage path prefix matched')
  }

  return true
}

export function policyMatchesContext(
  policy: ApprovalPolicyEvaluationInput,
  context: ApprovalExecutionContext,
): ApprovalPolicyMatch | null {
  if (!policy.enabled) return null

  const reasons: string[] = []
  if (!matchesOptionalList(context.source, stringArray(policy.sources) as ApprovalSource[])) return null
  if (!matchesOptionalList(context.mcpServerId, stringArray(policy.mcpServerIds))) return null
  if (!matchesOptionalList(context.workspaceIntegrationId, stringArray(policy.workspaceIntegrationIds))) return null
  if (!matchesOptionalList(context.integrationAlias, stringArray(policy.integrationAliases))) return null
  if (!matchesOptionalList(context.integrationName, stringArray(policy.integrationNames))) return null
  if (!matchesOptionalList(context.actionName, stringArray(policy.actionNames))) return null
  if (!matchesOptionalList(context.connectionStrategy, stringArray(policy.connectionStrategies) as ApprovalConnectionStrategy[])) return null

  const endUserMode = (policy.endUserMode || 'any') as ApprovalEndUserMode
  if (endUserMode === 'end_user_present' && !context.endUserId) return null
  if (endUserMode === 'no_end_user' && context.endUserId) return null

  if (policy.sources && stringArray(policy.sources).length > 0) reasons.push(`source matched ${context.source}`)
  if (policy.integrationAliases && stringArray(policy.integrationAliases).length > 0 && context.integrationAlias) {
    reasons.push(`integration alias matched ${context.integrationAlias}`)
  }
  if (policy.integrationNames && stringArray(policy.integrationNames).length > 0) {
    reasons.push(`integration matched ${context.integrationName}`)
  }
  if (policy.actionNames && stringArray(policy.actionNames).length > 0) {
    reasons.push(`action matched ${context.actionName}`)
  }
  if (policy.connectionStrategies && stringArray(policy.connectionStrategies).length > 0 && context.connectionStrategy) {
    reasons.push(`connection strategy matched ${context.connectionStrategy}`)
  }
  if (endUserMode !== 'any') reasons.push(`end user mode matched ${endUserMode}`)

  if (!matchesRules(context, rulesObject(policy.rules), reasons)) return null

  return { policy, reasons }
}

export function evaluateApprovalPolicies(
  policies: ApprovalPolicyEvaluationInput[],
  context: ApprovalExecutionContext,
): ApprovalEvaluationResult {
  const matches = policies
    .map(policy => policyMatchesContext(policy, context))
    .filter((match): match is ApprovalPolicyMatch => !!match)
    .sort((a, b) => {
      const priorityDelta = a.policy.priority - b.policy.priority
      if (priorityDelta !== 0) return priorityDelta
      const severityDelta = DECISION_SEVERITY[b.policy.decision] - DECISION_SEVERITY[a.policy.decision]
      if (severityDelta !== 0) return severityDelta
      return a.policy.id.localeCompare(b.policy.id)
    })

  const selected = matches[0]
  if (!selected) {
    return { decision: 'allow', matches: [], reasons: [] }
  }

  return {
    decision: selected.policy.decision,
    matchedPolicy: selected.policy,
    matches,
    reasons: selected.reasons,
  }
}
