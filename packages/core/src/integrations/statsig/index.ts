import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type StatsigAuth = {
  consoleApiKey: string
}

const BASE_URL = 'https://statsigapi.net'
const CONSOLE_API_VERSION = '20240601'
const MAX_LIMIT = 100

// Official Statsig docs checked 2026-06-20:
// https://docs.statsig.com/console-api/introduction
// https://docs.statsig.com/api-reference/gates/list-gates
// https://docs.statsig.com/api-reference/gates/enable-gate
// https://docs.statsig.com/api-reference/dynamic-configs/list-dynamic-configs
// https://docs.statsig.com/api-reference/experiments/list-experiments
// Console API version: 20240601.

function getAuth(auth: unknown): StatsigAuth {
  const props = customAuthPropsWithLegacySecret<StatsigAuth>(
    auth,
    secret => ({ consoleApiKey: secret }),
    'Statsig authentication',
  )
  if (!props.consoleApiKey?.trim()) throw new Error('Statsig Console API key is required.')
  return { consoleApiKey: props.consoleApiKey.trim() }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function compact(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    body[key] = value
  }
  return body
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (isObject(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (!hasValue(value)) return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function limitValue(value: unknown, defaultValue = 25): number {
  const number = Number(value ?? defaultValue)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(number)))
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) params.append(key, String(item))
      continue
    }
    params.set(key, String(value))
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

function safeCustomPath(path: string): string {
  const rawPath = path.startsWith('/') ? path : `/${path}`
  if (!rawPath.startsWith('/console/v1/')) {
    throw new Error('Custom API path must start with /console/v1/.')
  }
  if (/%(?:2e|2f|5c)/i.test(rawPath)) {
    throw new Error('Custom API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${BASE_URL}${rawPath}`)
  if (url.origin !== BASE_URL || !url.pathname.startsWith('/console/v1/')) {
    throw new Error('Custom API path escaped the Statsig Console API boundary.')
  }
  return `${url.pathname}${url.search}`
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, fallback: string): string {
  if (!isObject(payload)) return String(payload || fallback)
  const message = payload.message ?? payload.error ?? payload.detail
  return typeof message === 'string' && message ? message : fallback
}

async function statsigRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const auth = getAuth(authInput)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'STATSIG-API-KEY': auth.consoleApiKey,
      'STATSIG-API-VERSION': CONSOLE_API_VERSION,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const parsed = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Statsig API error (${response.status}): ${errorMessage(parsed, response.statusText)}`)
  }
  return parsed
}

function dataArray(result: unknown): unknown[] {
  if (isObject(result) && Array.isArray(result.data)) return result.data
  if (Array.isArray(result)) return result
  return []
}

function modifiedTime(item: unknown): number {
  if (!isObject(item)) return 0
  const value = item.lastModifiedTime ?? item.createdTime
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

const gateListProps = {
  limit: Property.Number({ displayName: 'Limit', description: '1 to 100 results.', required: false, defaultValue: 25 }),
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  status: Property.ShortText({ displayName: 'Status', required: false }),
  tags: Property.ShortText({ displayName: 'Tags', description: 'Statsig tag filter.', required: false }),
  creatorName: Property.ShortText({ displayName: 'Creator Name', required: false }),
  includeArchived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: false }),
  includeArchiveMetadata: Property.Checkbox({ displayName: 'Include Archive Metadata', required: false, defaultValue: false }),
}

const listGatesAction = createAction({
  name: 'list_gates',
  displayName: 'List Gates',
  description: 'List Statsig feature gates with common Console API filters.',
  requireAuth: true,
  props: gateListProps,
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, appendQuery('/console/v1/gates', {
      limit: limitValue(props.limit),
      page: props.page,
      status: props.status,
      tags: props.tags,
      creatorName: props.creatorName,
      includeArchived: props.includeArchived === true ? 'true' : undefined,
      includeArchiveMetadata: props.includeArchiveMetadata === true ? 'true' : undefined,
    }))
  },
})

const getGateAction = createAction({
  name: 'get_gate',
  displayName: 'Get Gate',
  description: 'Get one Statsig feature gate by ID.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Gate ID', required: true }),
    includeArchiveMetadata: Property.Checkbox({ displayName: 'Include Archive Metadata', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, appendQuery(`/console/v1/gates/${encodeURIComponent(String(props.id))}`, {
      includeArchiveMetadata: props.includeArchiveMetadata === true ? 'true' : undefined,
    }))
  },
})

const createGateAction = createAction({
  name: 'create_gate',
  displayName: 'Create Gate',
  description: 'Create a Statsig feature gate. Rules and advanced fields can be supplied as Console API JSON.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Gate ID', description: 'Optional Statsig ID/key.', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    idType: Property.ShortText({ displayName: 'ID Type', required: false }),
    isEnabled: Property.Checkbox({ displayName: 'Enabled', required: false, defaultValue: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    rules: Property.Json({ displayName: 'Rules', description: 'Optional Statsig rule array.', required: false }),
    advancedFields: Property.Json({ displayName: 'Advanced Fields', description: 'Optional additional Console API fields as an object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = compact({
      ...parseJsonObject(props.advancedFields, 'Advanced Fields'),
      id: props.id,
      name: props.name,
      description: props.description,
      idType: props.idType,
      isEnabled: props.isEnabled === true,
      tags: props.tags,
      rules: parseJsonArray(props.rules, 'Rules'),
    })
    return statsigRequest(context.auth, '/console/v1/gates', 'POST', body)
  },
})

const updateGateAction = createAction({
  name: 'update_gate',
  displayName: 'Update Gate',
  description: 'Partially update a Statsig feature gate.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Gate ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    isEnabled: Property.Checkbox({ displayName: 'Enabled', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    patchBody: Property.Json({ displayName: 'Patch Body', description: 'Optional Console API patch body object; merged with typed fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = compact({
      ...parseJsonObject(props.patchBody, 'Patch Body'),
      name: props.name,
      description: props.description,
      isEnabled: hasValue(props.isEnabled) ? props.isEnabled === true : undefined,
      tags: props.tags,
    })
    return statsigRequest(context.auth, `/console/v1/gates/${encodeURIComponent(String(props.id))}`, 'PATCH', body)
  },
})

function gateLifecycleAction(name: string, displayName: string, pathSuffix: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'Gate ID', required: true }),
      ...(pathSuffix === 'archive' ? { archiveReason: Property.LongText({ displayName: 'Archive Reason', required: false }) } : {}),
      confirm: Property.Checkbox({ displayName: 'Confirm Change', description: 'Required for lifecycle mutations.', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (props.confirm !== true) throw new Error('Confirm Change must be checked before changing gate lifecycle state.')
      const body = pathSuffix === 'archive' ? compact({ archiveReason: props.archiveReason }) : undefined
      return statsigRequest(context.auth, `/console/v1/gates/${encodeURIComponent(String(props.id))}/${pathSuffix}`, 'PUT', body)
    },
  })
}

const enableGateAction = gateLifecycleAction('enable_gate', 'Enable Gate', 'enable', 'Enable a Statsig feature gate.')
const disableGateAction = gateLifecycleAction('disable_gate', 'Disable Gate', 'disable', 'Disable a Statsig feature gate.')
const archiveGateAction = gateLifecycleAction('archive_gate', 'Archive Gate', 'archive', 'Archive a Statsig feature gate.')
const unarchiveGateAction = gateLifecycleAction('unarchive_gate', 'Unarchive Gate', 'unarchive', 'Unarchive a Statsig feature gate.')

const deleteGateAction = createAction({
  name: 'delete_gate',
  displayName: 'Delete Gate',
  description: 'Delete a Statsig feature gate. Prefer archive for normal lifecycle cleanup.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Gate ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting a gate.')
    return statsigRequest(context.auth, `/console/v1/gates/${encodeURIComponent(String(props.id))}`, 'DELETE')
  },
})

const listDynamicConfigsAction = createAction({
  name: 'list_dynamic_configs',
  displayName: 'List Dynamic Configs',
  description: 'List Statsig dynamic configs.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    tags: Property.ShortText({ displayName: 'Tags', required: false }),
    includeArchived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: false }),
    includeArchiveMetadata: Property.Checkbox({ displayName: 'Include Archive Metadata', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, appendQuery('/console/v1/dynamic_configs', {
      limit: limitValue(props.limit),
      page: props.page,
      tags: props.tags,
      includeArchived: props.includeArchived === true ? 'true' : undefined,
      includeArchiveMetadata: props.includeArchiveMetadata === true ? 'true' : undefined,
    }))
  },
})

const getDynamicConfigAction = createAction({
  name: 'get_dynamic_config',
  displayName: 'Get Dynamic Config',
  description: 'Get one Statsig dynamic config by ID.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Dynamic Config ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, `/console/v1/dynamic_configs/${encodeURIComponent(String(props.id))}`)
  },
})

const createDynamicConfigAction = createAction({
  name: 'create_dynamic_config',
  displayName: 'Create Dynamic Config',
  description: 'Create a Statsig dynamic config with JSON defaults and optional rules.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Dynamic Config ID', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    isEnabled: Property.Checkbox({ displayName: 'Enabled', required: false, defaultValue: false }),
    defaultValue: Property.Json({ displayName: 'Default Value', description: 'JSON object returned when no rules match.', required: false }),
    rules: Property.Json({ displayName: 'Rules', description: 'Optional Statsig rule array.', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    advancedFields: Property.Json({ displayName: 'Advanced Fields', description: 'Optional additional Console API fields as an object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const body = compact({
      ...parseJsonObject(props.advancedFields, 'Advanced Fields'),
      id: props.id,
      name: props.name,
      description: props.description,
      isEnabled: props.isEnabled === true,
      defaultValue: parseJsonObject(props.defaultValue, 'Default Value'),
      rules: parseJsonArray(props.rules, 'Rules'),
      tags: props.tags,
    })
    return statsigRequest(context.auth, '/console/v1/dynamic_configs', 'POST', body)
  },
})

const updateDynamicConfigAction = createAction({
  name: 'update_dynamic_config',
  displayName: 'Update Dynamic Config',
  description: 'Partially update a Statsig dynamic config.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Dynamic Config ID', required: true }),
    patchBody: Property.Json({ displayName: 'Patch Body', description: 'Console API patch body object.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, `/console/v1/dynamic_configs/${encodeURIComponent(String(props.id))}`, 'PATCH', parseJsonObject(props.patchBody, 'Patch Body') ?? {})
  },
})

function dynamicConfigLifecycleAction(name: string, displayName: string, pathSuffix: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'Dynamic Config ID', required: true }),
      ...(pathSuffix === 'archive' ? { archiveReason: Property.LongText({ displayName: 'Archive Reason', required: false }) } : {}),
      confirm: Property.Checkbox({ displayName: 'Confirm Change', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (props.confirm !== true) throw new Error('Confirm Change must be checked before changing dynamic config lifecycle state.')
      const body = pathSuffix === 'archive' ? compact({ archiveReason: props.archiveReason }) : undefined
      return statsigRequest(context.auth, `/console/v1/dynamic_configs/${encodeURIComponent(String(props.id))}/${pathSuffix}`, 'PUT', body)
    },
  })
}

const enableDynamicConfigAction = dynamicConfigLifecycleAction('enable_dynamic_config', 'Enable Dynamic Config', 'enable', 'Enable a Statsig dynamic config.')
const disableDynamicConfigAction = dynamicConfigLifecycleAction('disable_dynamic_config', 'Disable Dynamic Config', 'disable', 'Disable a Statsig dynamic config.')
const archiveDynamicConfigAction = dynamicConfigLifecycleAction('archive_dynamic_config', 'Archive Dynamic Config', 'archive', 'Archive a Statsig dynamic config.')
const unarchiveDynamicConfigAction = dynamicConfigLifecycleAction('unarchive_dynamic_config', 'Unarchive Dynamic Config', 'unarchive', 'Unarchive a Statsig dynamic config.')

const listExperimentsAction = createAction({
  name: 'list_experiments',
  displayName: 'List Experiments',
  description: 'List Statsig experiments with pagination and common filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    experimentType: Property.ShortText({ displayName: 'Experiment Type', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated sparse fieldset.', required: false }),
    ids: Property.ShortText({ displayName: 'IDs', description: 'Comma-separated IDs, max 100.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, appendQuery('/console/v1/experiments', {
      limit: limitValue(props.limit),
      page: props.page,
      status: props.status,
      experimentType: props.experimentType,
      tags: props.tags,
      fields: props.fields,
      ids: props.ids,
    }))
  },
})

const getExperimentAction = createAction({
  name: 'get_experiment',
  displayName: 'Get Experiment',
  description: 'Get one Statsig experiment by ID.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Experiment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, `/console/v1/experiments/${encodeURIComponent(String(props.id))}`)
  },
})

const updateExperimentAction = createAction({
  name: 'update_experiment',
  displayName: 'Update Experiment',
  description: 'Partially update a Statsig experiment.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Experiment ID', required: true }),
    patchBody: Property.Json({ displayName: 'Patch Body', description: 'Console API patch body object.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, `/console/v1/experiments/${encodeURIComponent(String(props.id))}`, 'PATCH', parseJsonObject(props.patchBody, 'Patch Body') ?? {})
  },
})

const archiveExperimentAction = createAction({
  name: 'archive_experiment',
  displayName: 'Archive Experiment',
  description: 'Archive a Statsig experiment.',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Experiment ID', required: true }),
    archiveReason: Property.LongText({ displayName: 'Archive Reason', required: false }),
    confirm: Property.Checkbox({ displayName: 'Confirm Archive', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirm !== true) throw new Error('Confirm Archive must be checked before archiving an experiment.')
    return statsigRequest(context.auth, `/console/v1/experiments/${encodeURIComponent(String(props.id))}/archive`, 'PUT', compact({ archiveReason: props.archiveReason }))
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Statsig Console API endpoint under /console/v1 using the stored Console API key.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].map(value => ({ label: value, value })) },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path must start with /console/v1/.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return statsigRequest(context.auth, safeCustomPath(String(props.path)), String(props.method || 'GET').toUpperCase(), props.body)
  },
})

const gateUpdatedTrigger = createTrigger({
  name: 'gate_updated',
  displayName: 'Gate Updated',
  description: 'Poll for Statsig gates whose lastModifiedTime changed since the previous run.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    includeArchived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: true }),
  },
  sampleData: {
    id: 'new_homepage',
    name: 'New Homepage',
    lastModifiedTime: 1710000000000,
    isEnabled: true,
  },
  async onEnable(context) {
    await context.store.put('lastGateModifiedTime', String(Date.now()))
  },
  async onDisable(context) {
    await context.store.delete('lastGateModifiedTime')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const lastValue = Number(await context.store.get('lastGateModifiedTime') || 0)
    const nextValue = Date.now()
    const result = await statsigRequest(context.auth, appendQuery('/console/v1/gates', {
      limit: 100,
      page: 1,
      includeArchived: props.includeArchived !== false ? 'true' : undefined,
      includeArchiveMetadata: 'true',
    }))
    await context.store.put('lastGateModifiedTime', String(nextValue))
    return dataArray(result)
      .filter(item => modifiedTime(item) > lastValue)
      .sort((a, b) => modifiedTime(a) - modifiedTime(b))
  },
})

export const statsig = createPiece({
  displayName: 'Statsig',
  description: 'Manage Statsig feature gates, dynamic configs, experiments, and lifecycle states.',
  logoUrl: 'https://weavz.io/integrations/statsig.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Use a Statsig Console API key from Project Settings. This integration targets the Console API for management workflows.',
    required: true,
    props: {
      consoleApiKey: PieceAuth.SecretText({ displayName: 'Console API Key', description: 'Statsig Console API key.', required: true }),
    },
  }),
  actions: [
    listGatesAction,
    getGateAction,
    createGateAction,
    updateGateAction,
    enableGateAction,
    disableGateAction,
    archiveGateAction,
    unarchiveGateAction,
    deleteGateAction,
    listDynamicConfigsAction,
    getDynamicConfigAction,
    createDynamicConfigAction,
    updateDynamicConfigAction,
    enableDynamicConfigAction,
    disableDynamicConfigAction,
    archiveDynamicConfigAction,
    unarchiveDynamicConfigAction,
    listExperimentsAction,
    getExperimentAction,
    updateExperimentAction,
    archiveExperimentAction,
    customApiCallAction,
  ],
  triggers: [gateUpdatedTrigger],
})
