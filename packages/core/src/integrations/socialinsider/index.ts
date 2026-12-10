import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type PropertyMap = Record<string, any>
type ApiVersion = 'v1' | 'v2'

const API_ORIGIN = 'https://app.socialinsider.io'
const DEFAULT_SEEN_LIMIT = 2000

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(input: JsonObject): JsonObject {
  const out: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
    out[key] = value
  }
  return out
}

function parseJson(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

function jsonObject(value: unknown, label: string): JsonObject {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return {}
  if (!isObject(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function bearerToken(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isObject(auth) && isObject(auth.props) ? auth.props : auth
  if (isObject(candidate)) {
    const value = candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  throw new Error('Socialinsider API key is required.')
}

function apiPath(version: unknown): string {
  return version === 'v1' ? '/api' : '/api/v2'
}

function timestampMs(value: unknown, label: string, required = true): number | undefined {
  if (!hasValue(value)) {
    if (required) throw new Error(`${label} is required.`)
    return undefined
  }
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value)
  const text = String(value).trim()
  if (/^\d+$/.test(text)) return Number(text)
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a Unix millisecond timestamp or parseable date/time.`)
  return date.getTime()
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, status: response.status }
  }
}

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    const detail = payload.error ?? payload.message ?? payload.body
    if (typeof detail === 'string') return detail
    if (detail !== undefined) return JSON.stringify(detail)
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function socialinsiderRpc<T = unknown>(
  auth: unknown,
  method: string,
  params: JsonObject,
  version: ApiVersion = 'v2',
): Promise<T> {
  const body = { jsonrpc: '2.0', id: 0, method, params }
  const response = await fetch(`${API_ORIGIN}${apiPath(version)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bearerToken(auth)}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Socialinsider API error (${response.status}): ${errorText(payload)}`)
  if (isObject(payload) && payload.error !== undefined) throw new Error(`Socialinsider JSON-RPC error: ${errorText(payload.error)}`)
  return payload as T
}

function rpcVersion(props: JsonObject): ApiVersion {
  return props.apiVersion === 'v1' ? 'v1' : 'v2'
}

const apiVersionProp = Property.StaticDropdown({
  displayName: 'API Version',
  description: 'The public docs expose v2 as the current default; v1 remains available for equivalent legacy calls.',
  required: false,
  defaultValue: 'v2',
  options: { options: [{ label: 'v2', value: 'v2' }, { label: 'v1', value: 'v1' }] },
})

const projectNameProp = Property.ShortText({
  displayName: 'Project Name',
  description: 'Socialinsider project name.',
  required: true,
})

const optionalProjectNameProp = Property.ShortText({
  displayName: 'Project Name',
  description: 'Optional Socialinsider project name.',
  required: false,
})

const profileTypeProp = Property.StaticDropdown({
  displayName: 'Profile Type',
  required: true,
  options: {
    options: [
      'facebook_page',
      'facebook_page_own',
      'instagram_profile',
      'instagram_profile_own',
      'twitter_profile',
      'twitter_profile_own',
      'youtube_channel',
      'linkedin_page',
      'tiktok_profile',
    ].map(value => ({ label: value, value })),
  },
})

function dateRangeProps(): PropertyMap {
  return {
    start: Property.ShortText({ displayName: 'Start', description: 'Unix millisecond timestamp or parseable date/time.', required: true }),
    end: Property.ShortText({ displayName: 'End', description: 'Unix millisecond timestamp or parseable date/time.', required: true }),
    timezone: Property.ShortText({ displayName: 'Time Zone', required: true, defaultValue: 'UTC' }),
  }
}

function pageProps(defaultSize = 10): PropertyMap {
  return {
    from: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: defaultSize }),
  }
}

function dateRange(props: JsonObject): JsonObject {
  return {
    start: timestampMs(props.start, 'Start'),
    end: timestampMs(props.end, 'End'),
    timezone: props.timezone || 'UTC',
  }
}

function pagedParams(props: JsonObject, defaults: JsonObject = {}): JsonObject {
  const rawFrom = hasValue(props.from) ? Number(props.from) : 0
  const from = Number.isFinite(rawFrom) ? rawFrom : 0
  const rawSize = hasValue(props.size) ? Number(props.size) : 10
  const size = Number.isFinite(rawSize) ? Math.min(Math.max(rawSize, 1), 50) : 10
  return clean({
    ...defaults,
    from,
    size,
  })
}

function extractItems(payload: unknown): JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isObject)
  if (!isObject(payload)) return []
  const result = payload.result
  if (Array.isArray(result)) return result.filter(isObject)
  if (isObject(result)) {
    for (const key of ['posts', 'profiles', 'brands', 'campaigns', 'stories', 'data', 'items', 'results']) {
      const value = result[key]
      if (Array.isArray(value)) return value.filter(isObject)
    }
    return [result]
  }
  for (const key of ['posts', 'profiles', 'brands', 'campaigns', 'stories', 'data', 'items', 'results']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isObject)
  }
  return []
}

function itemId(item: JsonObject): string | undefined {
  const id = item.id ?? item.post_id ?? item.profile_id ?? item.story_id ?? item.brand_id ?? item.campaign_id ?? item.url ?? item.link ?? item.created_at ?? item.timestamp
  if (typeof id === 'string' || typeof id === 'number') return String(id)
  const composite = [item.name, item.profile_type, item.date, item.time].filter(hasValue).map(String).join('|')
  return composite || undefined
}

function itemSignature(item: JsonObject): string {
  return JSON.stringify(item)
}

function readStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value !== 'string' || !value.trim()) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function readStringMap(value: unknown): Record<string, string> {
  if (!hasValue(value)) return {}
  if (isObject(value)) {
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(value)) out[key] = String(item)
    return out
  }
  try {
    const parsed = JSON.parse(String(value))
    if (!isObject(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed)) out[key] = String(item)
    return out
  } catch {
    return {}
  }
}

const listProfiles = createAction({
  name: 'list_profiles',
  displayName: 'List Profiles',
  description: 'List social profiles in a Socialinsider project.',
  requireAuth: true,
  props: { apiVersion: apiVersionProp, projectName: optionalProjectNameProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return socialinsiderRpc(context.auth, 'socialinsider_api.get_profiles', clean({ projectname: props.projectName }), rpcVersion(props))
  },
})

const listBrands = createAction({
  name: 'list_brands',
  displayName: 'List Brands',
  description: 'List brands in a Socialinsider project.',
  requireAuth: true,
  props: { apiVersion: apiVersionProp, projectName: projectNameProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return socialinsiderRpc(context.auth, 'socialinsider_api.get_brands', { projectname: props.projectName }, rpcVersion(props))
  },
})

const listCampaigns = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List campaigns/tags in a Socialinsider project.',
  requireAuth: true,
  props: { apiVersion: apiVersionProp, projectName: projectNameProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return socialinsiderRpc(context.auth, 'socialinsider_api.get_campaigns', { projectname: props.projectName }, rpcVersion(props))
  },
})

const getPosts = createAction({
  name: 'get_posts',
  displayName: 'Get Posts',
  description: 'Get posts for a Socialinsider profile over a date range.',
  requireAuth: true,
  props: {
    apiVersion: apiVersionProp,
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    profileType: profileTypeProp,
    projectName: projectNameProp,
    campaignName: Property.ShortText({ displayName: 'Campaign Name', description: 'Optional campaign/tag filter.', required: false }),
    ...dateRangeProps(),
    ...pageProps(10),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return socialinsiderRpc(context.auth, 'socialinsider_api.get_posts', pagedParams(props, {
      id: props.profileId,
      profile_type: props.profileType,
      projectname: props.projectName,
      campaign_name: props.campaignName,
      date: dateRange(props),
    }), rpcVersion(props))
  },
})

const getProfileData = createAction({
  name: 'get_profile_data',
  displayName: 'Get Profile Data',
  description: 'Get Socialinsider profile metrics and analytics over a date range.',
  requireAuth: true,
  props: {
    apiVersion: apiVersionProp,
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    profileType: profileTypeProp,
    projectName: projectNameProp,
    ...dateRangeProps(),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return socialinsiderRpc(context.auth, 'socialinsider_api.get_profile_data', clean({
      id: props.profileId,
      profile_type: props.profileType,
      projectname: props.projectName,
      date: dateRange(props),
    }), rpcVersion(props))
  },
})

const searchProfile = createAction({
  name: 'search_profile',
  displayName: 'Search Profile',
  description: 'Search a profile by social URL or handle before adding/tracking it.',
  requireAuth: true,
  props: {
    apiVersion: apiVersionProp,
    searchString: Property.ShortText({ displayName: 'Search String', description: 'Social profile URL or handle.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return socialinsiderRpc(context.auth, 'socialinsider_api.profile_search', { search_string: props.searchString }, rpcVersion(props))
  },
})

const addProfile = createAction({
  name: 'add_profile',
  displayName: 'Add Profile',
  description: 'Add a social profile to a Socialinsider project for tracking.',
  requireAuth: true,
  props: {
    apiVersion: apiVersionProp,
    profileUrl: Property.ShortText({ displayName: 'Profile URL', required: true }),
    profileType: profileTypeProp,
    historyRefreshMonths: Property.Number({ displayName: 'History Refresh Months', required: false, defaultValue: 12 }),
    projectName: projectNameProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return socialinsiderRpc(context.auth, 'socialinsider_api.add_profile', clean({
      profile_url: props.profileUrl,
      profile_type: props.profileType,
      history_refresh_months: props.historyRefreshMonths,
      projectname: props.projectName,
    }), rpcVersion(props))
  },
})

const deleteProfile = createAction({
  name: 'delete_profile',
  displayName: 'Delete Profile',
  description: 'Remove a social profile from a Socialinsider project.',
  requireAuth: true,
  props: {
    apiVersion: apiVersionProp,
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    profileType: profileTypeProp,
    projectName: projectNameProp,
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this Socialinsider profile from the project.')
    return socialinsiderRpc(context.auth, 'socialinsider_api.delete_profile', {
      id: props.profileId,
      profile_type: props.profileType,
      projectname: props.projectName,
    }, rpcVersion(props))
  },
})

const getInstagramStories = createAction({
  name: 'get_instagram_stories',
  displayName: 'Get Instagram Stories',
  description: 'Get Instagram stories for an owned Instagram profile over a date range.',
  requireAuth: true,
  props: {
    apiVersion: apiVersionProp,
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    profileType: Property.StaticDropdown({
      displayName: 'Owned Instagram Profile Type',
      required: true,
      defaultValue: 'instagram_profile_own',
      options: { options: [{ label: 'instagram_profile_own', value: 'instagram_profile_own' }] },
    }),
    ...dateRangeProps(),
    ...pageProps(10),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return socialinsiderRpc(context.auth, 'socialinsider_api.get_instagram_stories', pagedParams(props, {
      id: props.profileId,
      profile_type: props.profileType,
      date: dateRange(props),
    }), rpcVersion(props))
  },
})

const customRpcCall = createAction({
  name: 'custom_rpc_call',
  displayName: 'Custom JSON-RPC Call',
  description: 'Make a bounded Socialinsider JSON-RPC call against /api or /api/v2 with the configured bearer key.',
  requireAuth: true,
  props: {
    apiVersion: apiVersionProp,
    method: Property.ShortText({ displayName: 'JSON-RPC Method', description: 'Must start with socialinsider_api.', required: true }),
    params: Property.Json({ displayName: 'Params JSON', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for methods that add, delete, update, create, or remove data.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method || '').trim()
    if (!method.startsWith('socialinsider_api.')) throw new Error('JSON-RPC Method must start with socialinsider_api.')
    if (/(^|[._-])(add|delete|remove|update|create)([._-]|$)/i.test(method) && props.confirmMutation !== true) {
      throw new Error('Set Confirm Mutation to true for mutating Socialinsider JSON-RPC methods.')
    }
    return socialinsiderRpc(context.auth, method, jsonObject(props.params, 'Params JSON'), rpcVersion(props))
  },
})

function collectionTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  request: (auth: unknown, props: JsonObject) => Promise<unknown>
  storeKey: string
  sampleData: JsonObject
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: config.props,
    sampleData: config.sampleData,
    async onEnable(context) {
      const payload = await config.request(context.auth, context.propsValue as JsonObject)
      await context.store.put(config.storeKey, JSON.stringify(extractItems(payload).map(itemId).filter(Boolean)))
    },
    async onDisable(context) {
      await context.store.delete(config.storeKey)
    },
    async run(context) {
      const payload = await config.request(context.auth, context.propsValue as JsonObject)
      const items = extractItems(payload)
      const seen = new Set(readStringArray(await context.store.get(config.storeKey)))
      const fresh = items.filter(item => {
        const id = itemId(item)
        return id ? !seen.has(id) : false
      })
      const next = new Set<string>(Array.from(seen))
      for (const id of items.map(itemId).filter(Boolean) as string[]) next.add(id)
      await context.store.put(config.storeKey, JSON.stringify(Array.from(next).slice(-DEFAULT_SEEN_LIMIT)))
      return fresh
    },
  })
}

const newPost = collectionTrigger({
  name: 'new_post',
  displayName: 'New Post',
  description: 'Triggers when a new Socialinsider post appears after the initial baseline.',
  props: {
    apiVersion: apiVersionProp,
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    profileType: profileTypeProp,
    projectName: projectNameProp,
    campaignName: Property.ShortText({ displayName: 'Campaign Name', description: 'Optional campaign/tag filter.', required: false }),
    ...dateRangeProps(),
    size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  storeKey: 'socialinsiderPostIds',
  sampleData: { id: 'post_123', text: 'Campaign post', created_at: 1782907200000 },
  request: (auth, props) => socialinsiderRpc(auth, 'socialinsider_api.get_posts', pagedParams(props, {
    id: props.profileId,
    profile_type: props.profileType,
    projectname: props.projectName,
    campaign_name: props.campaignName,
    date: dateRange(props),
  }), rpcVersion(props)),
})

const newInstagramStory = collectionTrigger({
  name: 'new_instagram_story',
  displayName: 'New Instagram Story',
  description: 'Triggers when a new Instagram story appears for an owned Instagram profile after the initial baseline.',
  props: {
    apiVersion: apiVersionProp,
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    profileType: Property.StaticDropdown({
      displayName: 'Owned Instagram Profile Type',
      required: true,
      defaultValue: 'instagram_profile_own',
      options: { options: [{ label: 'instagram_profile_own', value: 'instagram_profile_own' }] },
    }),
    ...dateRangeProps(),
    size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  storeKey: 'socialinsiderStoryIds',
  sampleData: { id: 'story_123', type: 'story', created_at: 1782907200000 },
  request: (auth, props) => socialinsiderRpc(auth, 'socialinsider_api.get_instagram_stories', pagedParams(props, {
    id: props.profileId,
    profile_type: props.profileType,
    date: dateRange(props),
  }), rpcVersion(props)),
})

const newProfile = collectionTrigger({
  name: 'new_profile',
  displayName: 'New Profile In Project',
  description: 'Triggers when a new profile appears in a Socialinsider project after the initial baseline.',
  props: { apiVersion: apiVersionProp, projectName: optionalProjectNameProp },
  storeKey: 'socialinsiderProfileIds',
  sampleData: { id: 'netflix', name: 'Netflix', profile_type: 'instagram_profile' },
  request: (auth, props) => socialinsiderRpc(auth, 'socialinsider_api.get_profiles', clean({ projectname: props.projectName }), rpcVersion(props)),
})

const newBrand = collectionTrigger({
  name: 'new_brand',
  displayName: 'New Brand In Project',
  description: 'Triggers when a new brand appears in a Socialinsider project after the initial baseline.',
  props: { apiVersion: apiVersionProp, projectName: projectNameProp },
  storeKey: 'socialinsiderBrandIds',
  sampleData: { id: 'brand_123', name: 'Netflix' },
  request: (auth, props) => socialinsiderRpc(auth, 'socialinsider_api.get_brands', { projectname: props.projectName }, rpcVersion(props)),
})

const newCampaign = collectionTrigger({
  name: 'new_campaign',
  displayName: 'New Campaign',
  description: 'Triggers when a new campaign/tag appears in a Socialinsider project after the initial baseline.',
  props: { apiVersion: apiVersionProp, projectName: projectNameProp },
  storeKey: 'socialinsiderCampaignIds',
  sampleData: { id: 'campaign_123', name: 'black friday' },
  request: (auth, props) => socialinsiderRpc(auth, 'socialinsider_api.get_campaigns', { projectname: props.projectName }, rpcVersion(props)),
})

const profileDataChanged = createTrigger({
  name: 'profile_data_changed',
  displayName: 'Profile Data Changed',
  description: 'Triggers when the Socialinsider profile data response changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    apiVersion: apiVersionProp,
    profileId: Property.ShortText({ displayName: 'Profile ID', required: true }),
    profileType: profileTypeProp,
    projectName: projectNameProp,
    ...dateRangeProps(),
  },
  sampleData: { id: 'netflix', profile_type: 'instagram_profile', changed: true },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const payload = await socialinsiderRpc(context.auth, 'socialinsider_api.get_profile_data', clean({
      id: props.profileId,
      profile_type: props.profileType,
      projectname: props.projectName,
      date: dateRange(props),
    }), rpcVersion(props))
    const items = extractItems(payload)
    await context.store.put('socialinsiderProfileDataSignatures', JSON.stringify(Object.fromEntries(items.map(item => [itemId(item) ?? 'profile_data', itemSignature(item)]))))
  },
  async onDisable(context) {
    await context.store.delete('socialinsiderProfileDataSignatures')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const previous = readStringMap(await context.store.get('socialinsiderProfileDataSignatures'))
    const payload = await socialinsiderRpc(context.auth, 'socialinsider_api.get_profile_data', clean({
      id: props.profileId,
      profile_type: props.profileType,
      projectname: props.projectName,
      date: dateRange(props),
    }), rpcVersion(props))
    const items = extractItems(payload)
    const changed: JsonObject[] = []
    const next: Record<string, string> = {}
    for (const item of items) {
      const id = itemId(item) ?? 'profile_data'
      const signature = itemSignature(item)
      next[id] = signature
      if (previous[id] !== undefined && previous[id] !== signature) changed.push({ ...item, changed: true })
    }
    await context.store.put('socialinsiderProfileDataSignatures', JSON.stringify(next))
    return changed
  },
})

export const socialinsider = createPiece({
  displayName: 'Socialinsider',
  description: 'Retrieve Socialinsider social analytics for tracked profiles, posts, brands, campaigns, and Instagram stories.',
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Socialinsider API key. Official docs authenticate with Authorization: Bearer.',
    required: true,
  }),
  categories: [PieceCategory.MARKETING, PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.COMMUNICATION],
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://www.socialinsider.io/favicon.ico',
  authors: ['weavz'],
  actions: [
    listProfiles,
    listBrands,
    listCampaigns,
    getPosts,
    getProfileData,
    searchProfile,
    addProfile,
    deleteProfile,
    getInstagramStories,
    customRpcCall,
  ],
  triggers: [
    newPost,
    newInstagramStory,
    newProfile,
    newBrand,
    newCampaign,
    profileDataChanged,
  ],
})
