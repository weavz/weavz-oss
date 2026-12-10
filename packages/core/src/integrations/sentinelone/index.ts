import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>
type PollingStore = { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<unknown>; delete(key: string): Promise<unknown> }

type SentinelOneAuth = {
  consoleUrl?: string
  apiToken?: string
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) result[key] = value
  }
  return result
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`SentinelOne ${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

function appendQuery(path: string, query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

function sentinelOneAuth(auth: unknown): { baseUrl: string; apiToken: string } {
  const props = customAuthProps<SentinelOneAuth>(auth, 'SentinelOne authentication')
  const baseUrl = normalizePublicHttpsServiceOrigin(props.consoleUrl, 'SentinelOne console URL')
  const apiToken = props.apiToken?.trim()
  if (!apiToken) throw new Error('SentinelOne API token is required.')
  return { baseUrl, apiToken }
}

async function sentinelOneRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/web/api/v2.1/')) throw new Error('SentinelOne API path must stay under /web/api/v2.1/.')
  const connection = sentinelOneAuth(auth)
  const response = await fetch(`${connection.baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `ApiToken ${connection.apiToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) as unknown : { success: true, status: response.status }
  if (!response.ok) throw new Error(`SentinelOne API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function parseCsv(value: unknown, label: string): string[] {
  const result = String(value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean)
  if (!result.length) throw new Error(`${label} must include at least one value.`)
  return result
}

const listAgentsAction = createAction({
  name: 'list_agents',
  displayName: 'List Agents',
  description: 'List SentinelOne agents with bounded pagination and optional site/group filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    siteIds: Property.ShortText({ displayName: 'Site IDs', description: 'Optional comma-separated site IDs.', required: false }),
    groupIds: Property.ShortText({ displayName: 'Group IDs', description: 'Optional comma-separated group IDs.', required: false }),
    computerName: Property.ShortText({ displayName: 'Computer Name', required: false }),
    isActive: Property.Checkbox({ displayName: 'Active Only', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; cursor?: string; siteIds?: string; groupIds?: string; computerName?: string; isActive?: boolean }
    return sentinelOneRequest(context.auth, appendQuery('/web/api/v2.1/agents', compact({
      limit: clampInt(props.limit, 100, 1, 1000),
      cursor: props.cursor,
      siteIds: props.siteIds,
      groupIds: props.groupIds,
      computerName: props.computerName,
      isActive: props.isActive === true ? true : undefined,
    })))
  },
})

const getAgentAction = createAction({
  name: 'get_agent',
  displayName: 'Get Agent',
  description: 'Get a SentinelOne agent by exact agent ID.',
  requireAuth: true,
  props: {
    agentId: Property.ShortText({ displayName: 'Agent ID', required: true }),
  },
  async run(context) {
    const { agentId } = context.propsValue as { agentId: string }
    return sentinelOneRequest(context.auth, `/web/api/v2.1/agents/${encodeSegment(agentId, 'agent ID')}`)
  },
})

const setAgentIsolationAction = createAction({
  name: 'set_agent_isolation',
  displayName: 'Set Agent Isolation',
  description: 'Isolate or de-isolate exact SentinelOne agent IDs.',
  requireAuth: true,
  props: {
    agentIds: Property.LongText({ displayName: 'Agent IDs', description: 'Comma-separated SentinelOne agent IDs.', required: true }),
    isolated: Property.Checkbox({ displayName: 'Isolate', required: true, defaultValue: true }),
    confirmIsolationChange: Property.Checkbox({ displayName: 'Confirm Isolation Change', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { agentIds: string; isolated?: boolean; confirmIsolationChange?: boolean }
    if (props.confirmIsolationChange !== true) throw new Error('Confirm Isolation Change before running this action.')
    const action = props.isolated === true ? 'disconnect' : 'connect'
    return sentinelOneRequest(context.auth, `/web/api/v2.1/agents/actions/${action}`, 'POST', {
      filter: { ids: parseCsv(props.agentIds, 'Agent IDs') },
    })
  },
})

const listThreatsAction = createAction({
  name: 'list_threats',
  displayName: 'List Threats',
  description: 'List SentinelOne threats for triage with optional mitigation and incident filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    siteIds: Property.ShortText({ displayName: 'Site IDs', description: 'Optional comma-separated site IDs.', required: false }),
    mitigationStatus: Property.ShortText({ displayName: 'Mitigation Status', required: false }),
    incidentStatus: Property.ShortText({ displayName: 'Incident Status', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; cursor?: string; siteIds?: string; mitigationStatus?: string; incidentStatus?: string }
    return sentinelOneRequest(context.auth, appendQuery('/web/api/v2.1/threats', compact({
      limit: clampInt(props.limit, 100, 1, 1000),
      cursor: props.cursor,
      siteIds: props.siteIds,
      mitigationStatus: props.mitigationStatus,
      incidentStatus: props.incidentStatus,
    })))
  },
})

const updateThreatIncidentAction = createAction({
  name: 'update_threat_incident',
  displayName: 'Update Threat Incident',
  description: 'Update SentinelOne threat incident status for exact threat IDs.',
  requireAuth: true,
  props: {
    threatIds: Property.LongText({ displayName: 'Threat IDs', description: 'Comma-separated SentinelOne threat IDs.', required: true }),
    incidentStatus: Property.StaticDropdown({
      displayName: 'Incident Status',
      required: true,
      options: {
        options: [
          { label: 'Resolved', value: 'resolved' },
          { label: 'Unresolved', value: 'unresolved' },
          { label: 'In Progress', value: 'in_progress' },
        ],
      },
    }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Incident', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { threatIds: string; incidentStatus: string; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update Incident before running this action.')
    return sentinelOneRequest(context.auth, '/web/api/v2.1/threats/incident', 'POST', {
      filter: { ids: parseCsv(props.threatIds, 'Threat IDs') },
      data: { incidentStatus: props.incidentStatus },
    })
  },
})

function extractData(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value as JsonObject[]
  if (!value || typeof value !== 'object') return []
  const object = value as JsonObject
  if (object.data && typeof object.data === 'object' && Array.isArray((object.data as JsonObject).data)) {
    return (object.data as JsonObject).data as JsonObject[]
  }
  if (Array.isArray(object.data)) return object.data as JsonObject[]
  return []
}

async function pollThreats(store: PollingStore, records: JsonObject[]): Promise<JsonObject[]> {
  const previous = await store.get('sentinelone:threats') as string[] | undefined
  const fingerprints = records.map((record, index) => String(record.id ?? record.threatId ?? record.createdAt ?? index))
  await store.put('sentinelone:threats', fingerprints)
  if (!previous) return []
  const seen = new Set(previous)
  return records.filter((record, index) => !seen.has(String(record.id ?? record.threatId ?? record.createdAt ?? index)))
}

const newThreatTrigger = createTrigger({
  name: 'new_threat',
  displayName: 'New Threat',
  description: 'Triggers when SentinelOne threat polling observes a new threat after the first baseline run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 'threat-id', threatName: 'malware.exe', mitigationStatus: 'not_mitigated' },
  async onEnable(context) {
    await context.store.put('sentinelone:threats', undefined)
  },
  async onDisable(context) {
    await context.store.delete('sentinelone:threats')
  },
  async run(context) {
    const data = await sentinelOneRequest(context.auth, '/web/api/v2.1/threats?limit=100')
    return pollThreats(context.store as PollingStore, extractData(data))
  },
})

export const sentinelone = createPiece({
  displayName: 'SentinelOne',
  description: 'Endpoint detection and response operations for agents, isolation, threats, and incidents.',
  logoUrl: 'https://www.sentinelone.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'API Token',
    description: 'SentinelOne management console URL and API token.',
    required: true,
    props: {
      consoleUrl: Property.ShortText({ displayName: 'Console URL', description: 'Public HTTPS SentinelOne console origin, for example https://usea1-partners.sentinelone.net.', required: true }),
      apiToken: Property.ShortText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [
    listAgentsAction,
    getAgentAction,
    setAgentIsolationAction,
    listThreatsAction,
    updateThreatIncidentAction,
  ],
  triggers: [newThreatTrigger],
})
