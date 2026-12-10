import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type TenableAuthProps = {
  accessKey?: string
  secretKey?: string
}

type WorkbenchFilterProps = {
  dateRangeDays?: number
  filterName?: string
  filterQuality?: string
  filterValue?: string
  searchType?: string
}

const BASE_URL = 'https://cloud.tenable.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function appendQuery(path: string, query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const suffix = params.toString()
  if (!suffix) return path
  return `${path}${path.includes('?') ? '&' : '?'}${suffix}`
}

function tenableAuthHeaders(auth: unknown): HeadersInit {
  const props = customAuthProps<TenableAuthProps>(auth, 'Tenable API key pair')
  const accessKey = props.accessKey?.trim()
  const secretKey = props.secretKey?.trim()
  if (!accessKey || !secretKey) {
    throw new Error('Tenable access key and secret key are required.')
  }
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-ApiKeys': `accessKey=${accessKey}; secretKey=${secretKey};`,
  }
}

async function tenableRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  if (!path.startsWith('/')) throw new Error('Tenable request path must start with "/".')
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: tenableAuthHeaders(auth),
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) {
    const retryAfter = response.headers.get('retry-after')
    const retryMessage = retryAfter ? ` Retry after ${retryAfter} seconds.` : ''
    throw new Error(`Tenable API error (${response.status}): ${text}${retryMessage}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function workbenchQuery(props: WorkbenchFilterProps): JsonObject {
  const query: JsonObject = {
    date_range: clampInt(props.dateRangeDays, 30, 1, 365),
    search_type: props.searchType,
  }
  if (props.filterName && props.filterValue) {
    query['filter.0.filter'] = props.filterName
    query['filter.0.quality'] = props.filterQuality || 'eq'
    query['filter.0.value'] = props.filterValue
  }
  return query
}

const dateRangeProp = Property.Number({
  displayName: 'Date Range Days',
  description: 'Limit workbench results to this recent number of days.',
  required: false,
  defaultValue: 30,
})

const filterNameProp = Property.StaticDropdown({
  displayName: 'Filter Field',
  required: false,
  options: {
    options: [
      { label: 'Severity', value: 'severity' },
      { label: 'Plugin ID', value: 'plugin_id' },
      { label: 'Plugin Name', value: 'plugin_name' },
      { label: 'Plugin Family', value: 'plugin_family' },
      { label: 'Asset UUID', value: 'asset_uuid' },
      { label: 'Hostname', value: 'hostname' },
    ],
  },
})

const filterQualityProp = Property.StaticDropdown({
  displayName: 'Filter Match',
  required: false,
  defaultValue: 'eq',
  options: {
    options: [
      { label: 'Equals', value: 'eq' },
      { label: 'Not Equals', value: 'neq' },
      { label: 'Matches', value: 'match' },
      { label: 'Does Not Match', value: 'nmatch' },
    ],
  },
})

const filterValueProp = Property.ShortText({
  displayName: 'Filter Value',
  description: 'Used with Filter Field. For severity, Tenable expects values such as critical, high, medium, low, or info.',
  required: false,
})

const searchTypeProp = Property.StaticDropdown({
  displayName: 'Search Type',
  required: false,
  defaultValue: 'and',
  options: {
    options: [
      { label: 'AND', value: 'and' },
      { label: 'OR', value: 'or' },
    ],
  },
})

const workbenchFilterProps = {
  dateRangeDays: dateRangeProp,
  filterName: filterNameProp,
  filterQuality: filterQualityProp,
  filterValue: filterValueProp,
  searchType: searchTypeProp,
}

const listAssetsAction = createAction({
  name: 'list_assets',
  displayName: 'List Assets',
  description: 'List assets from Tenable Vulnerability Management.',
  requireAuth: true,
  props: {},
  async run(context) {
    return tenableRequest(context.auth, '/assets')
  },
})

const getAssetAction = createAction({
  name: 'get_asset',
  displayName: 'Get Asset',
  description: 'Retrieve one Tenable asset by UUID.',
  requireAuth: true,
  props: {
    assetUuid: Property.ShortText({ displayName: 'Asset UUID', required: true }),
  },
  async run(context) {
    const { assetUuid } = context.propsValue as { assetUuid: string }
    return tenableRequest(context.auth, `/assets/${encodeSegment(assetUuid)}`)
  },
})

const listVulnerabilitiesAction = createAction({
  name: 'list_vulnerabilities',
  displayName: 'List Vulnerabilities',
  description: 'List vulnerability groups from Tenable Workbench with bounded, recent defaults.',
  requireAuth: true,
  props: workbenchFilterProps,
  async run(context) {
    const props = context.propsValue as WorkbenchFilterProps
    return tenableRequest(context.auth, appendQuery('/workbenches/vulnerabilities', workbenchQuery(props)))
  },
})

const getPluginDetailsAction = createAction({
  name: 'get_plugin_details',
  displayName: 'Get Plugin Details',
  description: 'Retrieve Tenable Workbench vulnerability details for one plugin ID.',
  requireAuth: true,
  props: {
    pluginId: Property.ShortText({ displayName: 'Plugin ID', required: true }),
    ...workbenchFilterProps,
  },
  async run(context) {
    const props = context.propsValue as WorkbenchFilterProps & { pluginId: string }
    return tenableRequest(
      context.auth,
      appendQuery(`/workbenches/vulnerabilities/${encodeSegment(props.pluginId)}/info`, workbenchQuery(props)),
    )
  },
})

const listAssetsWithVulnerabilitiesAction = createAction({
  name: 'list_assets_with_vulnerabilities',
  displayName: 'List Assets With Vulnerabilities',
  description: 'List assets that have vulnerabilities in Tenable Workbench.',
  requireAuth: true,
  props: workbenchFilterProps,
  async run(context) {
    const props = context.propsValue as WorkbenchFilterProps
    return tenableRequest(context.auth, appendQuery('/workbenches/assets/vulnerabilities', workbenchQuery(props)))
  },
})

const listAssetVulnerabilitiesAction = createAction({
  name: 'list_asset_vulnerabilities',
  displayName: 'List Asset Vulnerabilities',
  description: 'List vulnerabilities for one Tenable asset UUID.',
  requireAuth: true,
  props: {
    assetUuid: Property.ShortText({ displayName: 'Asset UUID', required: true }),
    ...workbenchFilterProps,
  },
  async run(context) {
    const props = context.propsValue as WorkbenchFilterProps & { assetUuid: string }
    return tenableRequest(
      context.auth,
      appendQuery(`/workbenches/assets/${encodeSegment(props.assetUuid)}/vulnerabilities`, workbenchQuery(props)),
    )
  },
})

export const tenable = createPiece({
  displayName: 'Tenable',
  description: 'Vulnerability management and asset posture data from Tenable Cloud.',
  logoUrl: 'https://www.tenable.com/themes/custom/tenable/images-new/favicons/tenable-favicon.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Tenable API Keys',
    description: 'Create API keys in Tenable and connect them with the X-ApiKeys authentication model.',
    required: true,
    props: {
      accessKey: PieceAuth.SecretText({ displayName: 'Access Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
    },
  }),
  actions: [
    listAssetsAction,
    getAssetAction,
    listVulnerabilitiesAction,
    getPluginDetailsAction,
    listAssetsWithVulnerabilitiesAction,
    listAssetVulnerabilitiesAction,
  ],
  triggers: [],
})
