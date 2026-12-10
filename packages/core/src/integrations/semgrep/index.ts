import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://semgrep.dev'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) params.append(key, String(item))
      }
      continue
    }
    params.set(key, String(value))
  }
  const suffix = params.toString()
  if (!suffix) return path
  return `${path}${path.includes('?') ? '&' : '?'}${suffix}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  if (typeof value !== 'string') return []
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (Array.isArray(parsed)) return parsed
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  throw new Error(`${label} must be a JSON array.`)
}

function normalizePageSize(value: unknown, fallback = 100): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), 100), 3000)
}

function extractFindings(response: unknown): JsonObject[] {
  if (!response || typeof response !== 'object') return []
  const data = response as JsonObject
  if (Array.isArray(data.findings)) return data.findings as JsonObject[]
  const containers = [data.sastFindings, data.scaFindings, data.aiFindings]
  for (const container of containers) {
    if (Array.isArray(container)) return container as JsonObject[]
    if (container && typeof container === 'object' && Array.isArray((container as JsonObject).findings)) {
      return (container as JsonObject).findings as JsonObject[]
    }
  }
  return []
}

function findingKey(finding: JsonObject): string {
  return String(finding.id ?? finding.issue_id ?? finding.fingerprint ?? JSON.stringify(finding))
}

async function semgrepRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Semgrep API token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Semgrep API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const issueTypeProp = Property.StaticDropdown({
  displayName: 'Issue Type',
  required: false,
  defaultValue: 'sast',
  options: {
    options: [
      { label: 'SAST', value: 'sast' },
      { label: 'Supply Chain', value: 'sca' },
    ],
  },
})

const findingStatusProp = Property.StaticDropdown({
  displayName: 'Status',
  required: false,
  options: {
    options: [
      { label: 'Open', value: 'open' },
      { label: 'Fixed', value: 'fixed' },
      { label: 'Ignored', value: 'ignored' },
      { label: 'Reviewing', value: 'reviewing' },
      { label: 'Fixing', value: 'fixing' },
    ],
  },
})

const listDeploymentsAction = createAction({
  name: 'list_deployments',
  displayName: 'List Deployments',
  description: 'List deployments accessible to the Semgrep API token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return semgrepRequest(context.auth, '/api/v1/deployments')
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Semgrep projects for a deployment.',
  requireAuth: true,
  props: {
    deploymentSlug: Property.ShortText({ displayName: 'Deployment Slug', required: true }),
    page: Property.Number({ displayName: 'Page', description: 'Pages are numbered from 0.', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const props = context.propsValue as { deploymentSlug: string; page?: number; pageSize?: number }
    return semgrepRequest(context.auth, appendQuery(`/api/v1/deployments/${encodeSegment(props.deploymentSlug)}/projects`, {
      page: props.page ?? 0,
      page_size: normalizePageSize(props.pageSize),
    }))
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Retrieve one Semgrep project by deployment slug and project name.',
  requireAuth: true,
  props: {
    deploymentSlug: Property.ShortText({ displayName: 'Deployment Slug', required: true }),
    projectName: Property.ShortText({ displayName: 'Project Name', description: 'Repository-style project name, for example org/repo.', required: true }),
  },
  async run(context) {
    const { deploymentSlug, projectName } = context.propsValue as { deploymentSlug: string; projectName: string }
    return semgrepRequest(context.auth, `/api/v1/deployments/${encodeSegment(deploymentSlug)}/projects/${encodeSegment(projectName)}`)
  },
})

const listFindingsAction = createAction({
  name: 'list_findings',
  displayName: 'List Findings',
  description: 'List code or supply-chain findings with bounded pagination and filters.',
  requireAuth: true,
  props: {
    deploymentSlug: Property.ShortText({ displayName: 'Deployment Slug', required: true }),
    issueType: issueTypeProp,
    sinceEpoch: Property.Number({ displayName: 'Since Epoch Seconds', description: 'Filter by relevant_since using epoch seconds.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Semgrep supports 100 to 3000.', required: false, defaultValue: 100 }),
    status: findingStatusProp,
    severities: Property.LongText({ displayName: 'Severities', description: 'Comma-separated: low, medium, high, critical.', required: false }),
    repos: Property.LongText({ displayName: 'Repositories', description: 'Comma-separated repository names.', required: false }),
    ref: Property.ShortText({ displayName: 'Ref', required: false }),
    dedup: Property.Checkbox({ displayName: 'Deduplicate Across Refs', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      deploymentSlug: string
      issueType?: string
      sinceEpoch?: number
      page?: number
      pageSize?: number
      status?: string
      severities?: string
      repos?: string
      ref?: string
      dedup?: boolean
    }
    return semgrepRequest(context.auth, appendQuery(`/api/v1/deployments/${encodeSegment(props.deploymentSlug)}/findings`, {
      issue_type: props.issueType ?? 'sast',
      since: props.sinceEpoch,
      page: props.page ?? 0,
      page_size: normalizePageSize(props.pageSize),
      status: props.status,
      severities: toStringList(props.severities),
      repos: toStringList(props.repos),
      ref: props.ref,
      dedup: props.dedup === true,
    }))
  },
})

const listSecretFindingsAction = createAction({
  name: 'list_secret_findings',
  displayName: 'List Secret Findings',
  description: 'List Semgrep Secrets findings metadata. Secret values are not returned by this action.',
  requireAuth: true,
  props: {
    deploymentId: Property.ShortText({ displayName: 'Deployment ID', description: 'Numeric deployment ID.', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    since: Property.ShortText({ displayName: 'Since', description: 'ISO date-time filter.', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Unspecified', value: 'FINDING_STATUS_UNSPECIFIED' },
          { label: 'Open', value: 'FINDING_STATUS_OPEN' },
          { label: 'Ignored', value: 'FINDING_STATUS_IGNORED' },
          { label: 'Fixed', value: 'FINDING_STATUS_FIXED' },
          { label: 'Removed', value: 'FINDING_STATUS_REMOVED' },
        ],
      },
    }),
    severity: Property.StaticDropdown({
      displayName: 'Severity',
      required: false,
      options: {
        options: [
          { label: 'Critical', value: 'SEVERITY_CRITICAL' },
          { label: 'High', value: 'SEVERITY_HIGH' },
          { label: 'Medium', value: 'SEVERITY_MEDIUM' },
          { label: 'Low', value: 'SEVERITY_LOW' },
        ],
      },
    }),
    repos: Property.LongText({ displayName: 'Repositories', description: 'Comma-separated repository names.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      deploymentId: string
      cursor?: string
      limit?: number
      since?: string
      status?: string
      severity?: string
      repos?: string
    }
    return semgrepRequest(context.auth, appendQuery(`/api/v1/deployments/${encodeSegment(props.deploymentId)}/secrets`, {
      cursor: props.cursor,
      limit: props.limit ?? 100,
      since: props.since,
      status: props.status,
      severity: props.severity,
      repo: toStringList(props.repos),
    }))
  },
})

const bulkTriageFindingsAction = createAction({
  name: 'bulk_triage_findings',
  displayName: 'Bulk Triage Findings',
  description: 'Triage selected Semgrep findings by explicit IDs or filters. Requires exact confirmation.',
  requireAuth: true,
  props: {
    deploymentSlug: Property.ShortText({ displayName: 'Deployment Slug', required: true }),
    issueType: Property.StaticDropdown({
      displayName: 'Issue Type',
      required: true,
      options: {
        options: [
          { label: 'SAST', value: 'sast' },
          { label: 'Supply Chain', value: 'sca' },
          { label: 'Secrets', value: 'secrets' },
        ],
      },
    }),
    newTriageState: Property.StaticDropdown({
      displayName: 'New Triage State',
      required: false,
      options: {
        options: [
          { label: 'Ignored', value: 'ignored' },
          { label: 'Reviewing', value: 'reviewing' },
          { label: 'Fixing', value: 'fixing' },
          { label: 'Reopened', value: 'reopened' },
        ],
      },
    }),
    newTriageReason: Property.StaticDropdown({
      displayName: 'New Triage Reason',
      required: false,
      options: {
        options: [
          { label: 'Acceptable Risk', value: 'acceptable_risk' },
          { label: 'False Positive', value: 'false_positive' },
          { label: 'No Time', value: 'no_time' },
          { label: 'No Reason', value: 'no_triage_reason' },
        ],
      },
    }),
    newNote: Property.LongText({ displayName: 'New Note', required: false }),
    issueIds: Property.Json({ displayName: 'Issue IDs', description: 'JSON array of numeric finding IDs. Preferred for precise triage.', required: false }),
    filters: Property.Json({ displayName: 'Filters', description: 'Optional Semgrep triage filters when issue IDs are not used.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type TRIAGE_FINDINGS to update matching findings.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as {
      deploymentSlug: string
      issueType: string
      newTriageState?: string
      newTriageReason?: string
      newNote?: string
      issueIds?: unknown
      filters?: unknown
      limit?: number
      confirmation: string
    }
    if (props.confirmation !== 'TRIAGE_FINDINGS') throw new Error('Type TRIAGE_FINDINGS to triage Semgrep findings.')
    if (!props.newTriageState && !props.newNote) throw new Error('Provide a new triage state or a new note.')
    const issueIds = parseJsonArray(props.issueIds, 'Issue IDs')
    const filters = props.filters ? parseJsonObject(props.filters, 'Filters') : {}
    if (!issueIds && Object.keys(filters).length === 0) throw new Error('Provide Issue IDs or Filters for bulk triage.')
    return semgrepRequest(context.auth, `/api/v1/deployments/${encodeSegment(props.deploymentSlug)}/triage`, 'POST', {
      issue_type: props.issueType,
      ...(issueIds ? { issue_ids: issueIds } : filters),
      ...(props.newTriageState ? { new_triage_state: props.newTriageState } : {}),
      ...(props.newTriageReason ? { new_triage_reason: props.newTriageReason } : {}),
      ...(props.newNote ? { new_note: props.newNote } : {}),
      limit: Math.min(Math.max(Number(props.limit ?? 100), 1), 3000),
    })
  },
})

const newFindingsTrigger = createTrigger({
  name: 'new_findings',
  displayName: 'New Findings',
  description: 'Triggers for new Semgrep code or supply-chain findings after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    deploymentSlug: Property.ShortText({ displayName: 'Deployment Slug', required: true }),
    issueType: issueTypeProp,
    status: findingStatusProp,
    severities: Property.LongText({ displayName: 'Severities', description: 'Comma-separated: low, medium, high, critical.', required: false }),
    repos: Property.LongText({ displayName: 'Repositories', description: 'Comma-separated repository names.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  sampleData: {
    id: 123456,
    relevant_since: '2026-06-21T09:00:00Z',
    repository: { name: 'example/service' },
    severity: 'high',
    issue_type: 'sast',
  },
  async onEnable(context) {
    await context.store.put('lastSince', String(Math.floor(Date.now() / 1000)))
    await context.store.put('seenFindingIds', JSON.stringify([]))
  },
  async onDisable(context) {
    await context.store.delete('lastSince')
    await context.store.delete('seenFindingIds')
  },
  async run(context) {
    const props = context.propsValue as {
      deploymentSlug: string
      issueType?: string
      status?: string
      severities?: string
      repos?: string
      pageSize?: number
    }
    const since = Number((await context.store.get('lastSince')) ?? Math.floor(Date.now() / 1000))
    const response = await semgrepRequest(context.auth, appendQuery(`/api/v1/deployments/${encodeSegment(props.deploymentSlug)}/findings`, {
      issue_type: props.issueType ?? 'sast',
      since,
      page: 0,
      page_size: normalizePageSize(props.pageSize),
      status: props.status,
      severities: toStringList(props.severities),
      repos: toStringList(props.repos),
    }))
    const previous = new Set(JSON.parse(((await context.store.get('seenFindingIds')) as string | null) ?? '[]') as string[])
    const findings = extractFindings(response)
    const events = findings.filter((finding) => !previous.has(findingKey(finding)))
    await context.store.put('seenFindingIds', JSON.stringify(findings.map(findingKey).slice(0, 1000)))
    await context.store.put('lastSince', String(Math.floor(Date.now() / 1000)))
    return events
  },
})

export const semgrep = createPiece({
  displayName: 'Semgrep',
  description: 'Application security platform for code, supply-chain, and secret findings',
  logoUrl: 'https://semgrep.dev',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Semgrep API token with Web API access enabled.',
    required: true,
  }),
  actions: [
    listDeploymentsAction,
    listProjectsAction,
    getProjectAction,
    listFindingsAction,
    listSecretFindingsAction,
    bulkTriageFindingsAction,
  ],
  triggers: [newFindingsTrigger],
})
