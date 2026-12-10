import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonRecord = Record<string, unknown>
type PropertyMap = Record<string, any>
type BrandMentionsMethod = 'GET' | 'POST'

const API_URL = 'https://api.brandmentions.com/command.php'
const DEFAULT_SEEN_LIMIT = 2000
const COMMANDS = [
  'PostSearch',
  'GetMentions',
  'GetProcessedMentions',
  'GetRemainingCredits',
  'AddProject',
  'ListProjects',
  'DeleteProject',
  'GetProjectMentions',
  'GetProjectInfluencers',
  'RunProjectHistorical',
  'AddReviewSourceToProject',
  'GetMainKeywordsCount',
  'EditProject',
  'GetMentionsCount',
] as const
const MUTATING_COMMANDS = new Set(['PostSearch', 'AddProject', 'DeleteProject', 'RunProjectHistorical', 'AddReviewSourceToProject', 'EditProject'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isRecord(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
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

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('[')) {
      const parsed = parseJson(trimmed, label)
      if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array or comma-separated string.`)
      return parsed.map(item => String(item).trim()).filter(Boolean)
    }
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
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
  if (isRecord(value)) {
    const output: Record<string, string> = {}
    for (const [key, item] of Object.entries(value)) output[key] = String(item)
    return output
  }
  if (typeof value !== 'string' || !value.trim()) return {}
  try {
    const parsed = JSON.parse(value)
    if (!isRecord(parsed)) return {}
    const output: Record<string, string> = {}
    for (const [key, item] of Object.entries(parsed)) output[key] = String(item)
    return output
  } catch {
    return {}
  }
}

function apiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (isRecord(candidate)) {
    const value = candidate.apiKey ?? candidate.secret_text ?? candidate.token
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  throw new Error('BrandMentions API key is required.')
}

function appendParam(url: URL, key: string, value: unknown): void {
  if (!hasValue(value)) return
  if (Array.isArray(value)) {
    const name = key.endsWith('[]') ? key : `${key}[]`
    for (const item of value) if (hasValue(item)) url.searchParams.append(name, String(item))
    return
  }
  url.searchParams.set(key, String(value))
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { status: response.ok ? 'success' : 'error', httpStatus: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text, httpStatus: response.status }
  }
}

function errorDetail(payload: unknown): string {
  if (isRecord(payload)) {
    const detail = payload.message ?? payload.error ?? payload.body ?? payload.code
    if (detail !== undefined) return typeof detail === 'string' ? detail : JSON.stringify(detail)
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function brandmentionsCommand<T = unknown>(
  auth: unknown,
  command: string,
  params: JsonRecord = {},
  method: BrandMentionsMethod = 'GET',
): Promise<T> {
  if (!COMMANDS.includes(command as typeof COMMANDS[number])) throw new Error(`Unsupported BrandMentions command: ${command}.`)
  const url = new URL(API_URL)
  url.searchParams.set('api_key', apiKey(auth))
  url.searchParams.set('command', command)
  for (const [key, value] of Object.entries(cleanObject(params))) appendParam(url, key, value)

  const response = await fetch(url.toString(), { method, headers: { Accept: 'application/json' } })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`BrandMentions API error (${response.status}): ${errorDetail(payload)}`)
  if (isRecord(payload) && payload.status === 'error') throw new Error(`BrandMentions API error${payload.code ? ` ${payload.code}` : ''}: ${errorDetail(payload)}`)
  return payload as T
}

function addArrayParam(output: JsonRecord, key: string, value: unknown, label: string): void {
  const items = stringList(value, label)
  if (items.length) output[`${key}[]`] = items
}

function addIndexedKeywordParams(output: JsonRecord, props: JsonRecord, requireKeyword = true): void {
  let hasKeyword = false
  for (let index = 1; index <= 5; index += 1) {
    const keyword = props[`keyword${index}`]
    if (hasValue(keyword)) {
      output[`keyword${index}`] = keyword
      hasKeyword = true
    }
    if (hasValue(props[`matchType${index}`])) output[`match_type${index}`] = props[`matchType${index}`]
    addArrayParam(output, `required_keywords${index}`, props[`requiredKeywords${index}`], `Required Keywords ${index}`)
    addArrayParam(output, `excluded_keywords${index}`, props[`excludedKeywords${index}`], `Excluded Keywords ${index}`)
  }
  if (requireKeyword && !hasKeyword) throw new Error('At least one keyword is required.')
}

function addAudienceFilters(output: JsonRecord, props: JsonRecord): void {
  addArrayParam(output, 'languages', props.languages, 'Languages')
  addArrayParam(output, 'excluded_languages', props.excludedLanguages, 'Excluded Languages')
  addArrayParam(output, 'countries', props.countries, 'Countries')
  addArrayParam(output, 'excluded_countries', props.excludedCountries, 'Excluded Countries')
}

function addSourceFilters(output: JsonRecord, props: JsonRecord, key = 'active_sources'): void {
  addArrayParam(output, key, props.activeSources ?? props.sources, key === 'active_sources' ? 'Active Sources' : 'Sources')
}

function searchParams(props: JsonRecord, includeProjectSettings = false): JsonRecord {
  const output: JsonRecord = {}
  addIndexedKeywordParams(output, props)
  addAudienceFilters(output, props)
  addSourceFilters(output, props, 'active_sources')
  if (includeProjectSettings) {
    addArrayParam(output, 'websites', props.websites, 'Websites')
    addArrayParam(output, 'excluded_domains', props.excludedDomains, 'Excluded Domains')
    output.quality_filter = props.qualityFilter === true ? 1 : undefined
    output.email = props.email
    output.alert_frequency = props.alertFrequency
    output.name = props.name
  } else {
    output.time_range = props.timeRange
    output.stop_web_at = props.stopWebAt
    output.stop_social_at = props.stopSocialAt
  }
  output.callback = props.callbackUrl
  return cleanObject({ ...output, ...jsonObject(props.additionalParams, 'Additional Params JSON') })
}

function pageParams(props: JsonRecord): JsonRecord {
  const page = hasValue(props.page) ? Math.max(1, Math.floor(Number(props.page))) : undefined
  const rawPerPage = hasValue(props.perPage) ? Math.floor(Number(props.perPage)) : undefined
  const perPage = rawPerPage === undefined || !Number.isFinite(rawPerPage) ? undefined : Math.min(Math.max(rawPerPage, 1), 100)
  return cleanObject({ page, per_page: perPage })
}

function projectMentionParams(props: JsonRecord): JsonRecord {
  const output: JsonRecord = {
    project_id: props.projectId,
    ...pageParams(props),
    start_period: props.startPeriod,
    end_period: props.endPeriod,
    linked: props.linked,
  }
  addArrayParam(output, 'sources', props.sources, 'Sources')
  addArrayParam(output, 'countries', props.countries, 'Countries')
  return cleanObject({ ...output, ...jsonObject(props.additionalParams, 'Additional Params JSON') })
}

function projectInfluencerParams(props: JsonRecord): JsonRecord {
  const output: JsonRecord = {
    project_id: props.projectId,
    ...pageParams(props),
    start_period: props.startPeriod,
    end_period: props.endPeriod,
  }
  addArrayParam(output, 'sources', props.sources, 'Sources')
  return cleanObject({ ...output, ...jsonObject(props.additionalParams, 'Additional Params JSON') })
}

function extractItems(payload: unknown, keys: string[] = []): JsonRecord[] {
  if (Array.isArray(payload)) return payload.filter(isRecord)
  if (!isRecord(payload)) return []
  for (const key of [...keys, 'mentions', 'influencers', 'projects', 'data', 'items', 'results']) {
    const value = payload[key]
    if (Array.isArray(value)) return value.filter(isRecord)
  }
  return [payload]
}

function itemId(item: JsonRecord): string {
  const id = item.id ?? item.mention_id ?? item.project_id ?? item.search_hash ?? item.url
  if (typeof id === 'string' || typeof id === 'number') return String(id)
  const composite = [
    item.published,
    item.date,
    item.title,
    item.social_network,
    isRecord(item.author) ? item.author.username : undefined,
    item.username,
    item.latest_mention,
  ].filter(hasValue).map(String).join('|')
  return composite || JSON.stringify(item)
}

function itemSignature(item: JsonRecord): string {
  return JSON.stringify(item)
}

function numericValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function mentionScore(mention: JsonRecord): number {
  const author = isRecord(mention.author) ? mention.author : {}
  const candidates = [
    mention.performance,
    mention.domain_influence,
    mention.social_media_interactions,
    author.reach,
    author.followers,
  ].map(numericValue).filter((value): value is number => value !== undefined)
  return candidates.length ? Math.max(...candidates) : 0
}

function mentionSentiment(mention: JsonRecord): string {
  return String(mention.sentiment ?? '').toLowerCase()
}

function webhookPayload(context: { payload?: unknown }): JsonRecord {
  const payload = context.payload
  if (isRecord(payload)) {
    const body = payload.body
    return isRecord(body) ? body : payload
  }
  if (typeof payload === 'string') {
    const parsed = parseJson(payload, 'Webhook Payload')
    if (isRecord(parsed)) return parsed
  }
  return { payload }
}

function callbackKind(payload: JsonRecord): 'search' | 'project' | 'unknown' {
  if (hasValue(payload.search_hash)) return 'search'
  if (hasValue(payload.project_id)) return 'project'
  return 'unknown'
}

async function delay(ms: number): Promise<void> {
  await new Promise<void>(resolve => setTimeout(resolve, ms))
}

const sourceOptions = ['web', 'facebook', 'instagram', 'linkedin', 'reddit', 'youtube', 'tiktok', 'bluesky']
const matchTypeOptions = ['exact', 'broad', 'case_sensitive']

const keywordProps: PropertyMap = {
  keyword1: Property.ShortText({ displayName: 'Keyword 1', description: 'First keyword, 3 to 50 characters.', required: true }),
  matchType1: Property.StaticDropdown({ displayName: 'Match Type 1', required: false, defaultValue: 'exact', options: { options: matchTypeOptions.map(value => ({ label: value, value })) } }),
  requiredKeywords1: Property.ShortText({ displayName: 'Required Keywords 1', description: 'Comma-separated required terms for Keyword 1.', required: false }),
  excludedKeywords1: Property.ShortText({ displayName: 'Excluded Keywords 1', description: 'Comma-separated excluded terms for Keyword 1.', required: false }),
  keyword2: Property.ShortText({ displayName: 'Keyword 2', required: false }),
  matchType2: Property.StaticDropdown({ displayName: 'Match Type 2', required: false, options: { options: matchTypeOptions.map(value => ({ label: value, value })) } }),
  requiredKeywords2: Property.ShortText({ displayName: 'Required Keywords 2', required: false }),
  excludedKeywords2: Property.ShortText({ displayName: 'Excluded Keywords 2', required: false }),
  keyword3: Property.ShortText({ displayName: 'Keyword 3', required: false }),
  matchType3: Property.StaticDropdown({ displayName: 'Match Type 3', required: false, options: { options: matchTypeOptions.map(value => ({ label: value, value })) } }),
  requiredKeywords3: Property.ShortText({ displayName: 'Required Keywords 3', required: false }),
  excludedKeywords3: Property.ShortText({ displayName: 'Excluded Keywords 3', required: false }),
  keyword4: Property.ShortText({ displayName: 'Keyword 4', required: false }),
  matchType4: Property.StaticDropdown({ displayName: 'Match Type 4', required: false, options: { options: matchTypeOptions.map(value => ({ label: value, value })) } }),
  requiredKeywords4: Property.ShortText({ displayName: 'Required Keywords 4', required: false }),
  excludedKeywords4: Property.ShortText({ displayName: 'Excluded Keywords 4', required: false }),
  keyword5: Property.ShortText({ displayName: 'Keyword 5', required: false }),
  matchType5: Property.StaticDropdown({ displayName: 'Match Type 5', required: false, options: { options: matchTypeOptions.map(value => ({ label: value, value })) } }),
  requiredKeywords5: Property.ShortText({ displayName: 'Required Keywords 5', required: false }),
  excludedKeywords5: Property.ShortText({ displayName: 'Excluded Keywords 5', required: false }),
}

function audienceFilterProps(): PropertyMap {
  return {
    languages: Property.ShortText({ displayName: 'Languages', description: 'Comma-separated two-character language codes, for example en,fr.', required: false }),
    excludedLanguages: Property.ShortText({ displayName: 'Excluded Languages', required: false }),
    countries: Property.ShortText({ displayName: 'Countries', description: 'Comma-separated country codes, for example US,GB,ALL.', required: false }),
    excludedCountries: Property.ShortText({ displayName: 'Excluded Countries', required: false }),
  }
}

function activeSourcesProp(displayName = 'Active Sources'): PropertyMap {
  return {
    activeSources: Property.StaticMultiSelectDropdown({
      displayName,
      description: 'BrandMentions source filters. Leave empty to include all sources.',
      required: false,
      options: { options: sourceOptions.map(value => ({ label: value, value })) },
    }),
  }
}

function mentionFilterProps(): PropertyMap {
  return {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 100 }),
    startPeriod: Property.ShortText({ displayName: 'Start Period', description: 'Date or date-time accepted by BrandMentions.', required: false }),
    endPeriod: Property.ShortText({ displayName: 'End Period', required: false }),
    sources: Property.StaticMultiSelectDropdown({
      displayName: 'Sources',
      required: false,
      options: { options: sourceOptions.map(value => ({ label: value, value })) },
    }),
    linked: Property.StaticDropdown({
      displayName: 'Linked Filter',
      description: 'Use 1 for linked mentions or 0 for unlinked mentions.',
      required: false,
      options: { options: [{ label: 'Linked', value: '1' }, { label: 'Unlinked', value: '0' }] },
    }),
    countries: Property.ShortText({ displayName: 'Countries', description: 'Comma-separated country codes, for example ALL,US,GB.', required: false }),
    additionalParams: Property.Json({ displayName: 'Additional Params JSON', required: false }),
  }
}

function influencerFilterProps(): PropertyMap {
  return {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 100 }),
    startPeriod: Property.ShortText({ displayName: 'Start Period', required: false }),
    endPeriod: Property.ShortText({ displayName: 'End Period', required: false }),
    sources: Property.StaticMultiSelectDropdown({
      displayName: 'Sources',
      required: false,
      options: { options: sourceOptions.map(value => ({ label: value, value })) },
    }),
    additionalParams: Property.Json({ displayName: 'Additional Params JSON', required: false }),
  }
}

const getRemainingCredits = createAction({
  name: 'get_remaining_credits',
  displayName: 'Get Remaining Credits',
  description: 'Get remaining PostSearch, AddProject, and Mentions credits for the BrandMentions account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return brandmentionsCommand(context.auth, 'GetRemainingCredits')
  },
})

const postSearch = createAction({
  name: 'post_search',
  displayName: 'Post Search',
  description: 'Create an on-the-spot asynchronous BrandMentions search job and return a search_hash.',
  requireAuth: true,
  props: {
    ...keywordProps,
    timeRange: Property.StaticDropdown({
      displayName: 'Time Range',
      required: false,
      defaultValue: 'day',
      options: { options: ['hour', 'day', 'week', 'month'].map(value => ({ label: value, value })) },
    }),
    ...audienceFilterProps(),
    ...activeSourcesProp(),
    stopWebAt: Property.Number({ displayName: 'Stop Web At', required: false }),
    stopSocialAt: Property.Number({ displayName: 'Stop Social At', required: false }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', description: 'Optional HTTPS endpoint BrandMentions should POST when the search completes.', required: false }),
    additionalParams: Property.Json({ displayName: 'Additional Params JSON', required: false }),
  },
  async run(context) {
    return brandmentionsCommand(context.auth, 'PostSearch', searchParams(context.propsValue as JsonRecord), 'POST')
  },
})

const getSearchMentions = createAction({
  name: 'get_search_mentions',
  displayName: 'Get Search Mentions',
  description: 'Retrieve complete results for a PostSearch search_hash. Search hashes are valid for one hour.',
  requireAuth: true,
  props: {
    searchHash: Property.ShortText({ displayName: 'Search Hash', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return brandmentionsCommand(context.auth, 'GetMentions', { search_hash: props.searchHash })
  },
})

const getProcessedMentions = createAction({
  name: 'get_processed_mentions',
  displayName: 'Get Processed Mentions',
  description: 'Retrieve partial processed results for a running PostSearch job, including processing_ended.',
  requireAuth: true,
  props: {
    searchHash: Property.ShortText({ displayName: 'Search Hash', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return brandmentionsCommand(context.auth, 'GetProcessedMentions', { search_hash: props.searchHash })
  },
})

const waitForSearchCompletion = createAction({
  name: 'wait_for_search_completion',
  displayName: 'Wait For Search Completion',
  description: 'Poll GetProcessedMentions until processing_ended is true or the attempt limit is reached.',
  requireAuth: true,
  props: {
    searchHash: Property.ShortText({ displayName: 'Search Hash', required: true }),
    maxAttempts: Property.Number({ displayName: 'Max Attempts', description: 'Maximum polling attempts. Keep small in action runs.', required: false, defaultValue: 3 }),
    intervalSeconds: Property.Number({ displayName: 'Interval Seconds', description: 'BrandMentions recommends roughly 13 seconds.', required: false, defaultValue: 13 }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const attempts = Math.min(Math.max(Math.floor(Number(props.maxAttempts ?? 3)), 1), 10)
    const intervalMs = Math.min(Math.max(Math.floor(Number(props.intervalSeconds ?? 13)), 1), 30) * 1000
    let payload: unknown
    for (let index = 0; index < attempts; index += 1) {
      payload = await brandmentionsCommand(context.auth, 'GetProcessedMentions', { search_hash: props.searchHash })
      if (isRecord(payload) && payload.processing_ended === true) return payload
      if (index < attempts - 1) await delay(intervalMs)
    }
    return cleanObject({ completed: false, attempts, lastResponse: payload })
  },
})

const listProjects = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List BrandMentions projects in the account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return brandmentionsCommand(context.auth, 'ListProjects')
  },
})

const addProject = createAction({
  name: 'add_project',
  displayName: 'Add Project',
  description: 'Create a saved BrandMentions project that runs daily or according to project settings.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Project Name', required: false }),
    ...keywordProps,
    ...audienceFilterProps(),
    ...activeSourcesProp(),
    websites: Property.ShortText({ displayName: 'Websites', description: 'Comma-separated websites used to decide whether mentions are linked.', required: false }),
    excludedDomains: Property.ShortText({ displayName: 'Excluded Domains', description: 'Comma-separated domains/subdomains to exclude.', required: false }),
    qualityFilter: Property.Checkbox({ displayName: 'Quality Filter', description: 'Enable BrandMentions curation filter.', required: false, defaultValue: false }),
    email: Property.ShortText({ displayName: 'Notification Email', required: false }),
    alertFrequency: Property.StaticDropdown({
      displayName: 'Alert Frequency',
      required: false,
      defaultValue: 'day',
      options: { options: ['as_it_happens', 'day', 'week', 'month'].map(value => ({ label: value, value })) },
    }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', description: 'Optional HTTPS endpoint BrandMentions should POST when project execution finishes.', required: false }),
    additionalParams: Property.Json({ displayName: 'Additional Params JSON', required: false }),
  },
  async run(context) {
    return brandmentionsCommand(context.auth, 'AddProject', searchParams(context.propsValue as JsonRecord, true), 'POST')
  },
})

const editProject = createAction({
  name: 'edit_project',
  displayName: 'Edit Boolean Project',
  description: 'Edit an existing BrandMentions project that uses boolean expressions.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Edit Type',
      required: true,
      defaultValue: 'apply_only_to_future_mentions',
      options: { options: ['reanalyze_existing_mentions', 'apply_only_to_future_mentions'].map(value => ({ label: value, value })) },
    }),
    booleanExpression: Property.LongText({ displayName: 'Boolean Expression', required: false }),
    ...audienceFilterProps(),
    ...activeSourcesProp(),
    additionalParams: Property.Json({ displayName: 'Additional Params JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const params: JsonRecord = {
      project_id: props.projectId,
      type: props.type,
      boolean_expression: props.booleanExpression,
    }
    addAudienceFilters(params, props)
    addSourceFilters(params, props, 'active_sources')
    return brandmentionsCommand(context.auth, 'EditProject', cleanObject({ ...params, ...jsonObject(props.additionalParams, 'Additional Params JSON') }), 'POST')
  },
})

const deleteProject = createAction({
  name: 'delete_project',
  displayName: 'Delete Project',
  description: 'Delete a BrandMentions project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmDelete !== true) throw new Error('Set Confirm Delete to true to delete this BrandMentions project.')
    return brandmentionsCommand(context.auth, 'DeleteProject', { project_id: props.projectId }, 'POST')
  },
})

const getProjectMentions = createAction({
  name: 'get_project_mentions',
  displayName: 'Get Project Mentions',
  description: 'Retrieve saved mentions for a BrandMentions project with pagination and filters.',
  requireAuth: true,
  props: mentionFilterProps(),
  async run(context) {
    return brandmentionsCommand(context.auth, 'GetProjectMentions', projectMentionParams(context.propsValue as JsonRecord))
  },
})

const getProjectInfluencers = createAction({
  name: 'get_project_influencers',
  displayName: 'Get Project Influencers',
  description: 'Retrieve influencers for a BrandMentions project with pagination and source filters.',
  requireAuth: true,
  props: influencerFilterProps(),
  async run(context) {
    return brandmentionsCommand(context.auth, 'GetProjectInfluencers', projectInfluencerParams(context.propsValue as JsonRecord))
  },
})

const getMentionsCount = createAction({
  name: 'get_mentions_count',
  displayName: 'Get Mentions Count',
  description: 'Retrieve total mentions count for a BrandMentions project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return brandmentionsCommand(context.auth, 'GetMentionsCount', { project_id: props.projectId })
  },
})

const runProjectHistorical = createAction({
  name: 'run_project_historical',
  displayName: 'Run Project Historical',
  description: 'Run historical data retrieval for a BrandMentions project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    period: Property.Number({ displayName: 'Period Months', required: true }),
    confirmRun: Property.Checkbox({ displayName: 'Confirm Historical Run', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (props.confirmRun !== true) throw new Error('Set Confirm Historical Run to true before running historical retrieval.')
    return brandmentionsCommand(context.auth, 'RunProjectHistorical', { project_id: props.projectId, period: props.period }, 'POST')
  },
})

const addReviewSourceToProject = createAction({
  name: 'add_review_source_to_project',
  displayName: 'Add Review Source To Project',
  description: 'Add a reviews source URL to an existing BrandMentions project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    url: Property.ShortText({ displayName: 'Review Source URL', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return brandmentionsCommand(context.auth, 'AddReviewSourceToProject', { project_id: props.projectId, url: props.url }, 'POST')
  },
})

const getMainKeywordsCount = createAction({
  name: 'get_main_keywords_count',
  displayName: 'Get Main Keywords Count',
  description: 'Estimate keyword credits consumed by a BrandMentions boolean expression.',
  requireAuth: true,
  props: {
    booleanExpression: Property.LongText({ displayName: 'Boolean Expression', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return brandmentionsCommand(context.auth, 'GetMainKeywordsCount', { boolean_expression: props.booleanExpression })
  },
})

const customCommand = createAction({
  name: 'custom_command',
  displayName: 'Custom Command',
  description: 'Make a bounded BrandMentions command.php call using the configured API key.',
  requireAuth: true,
  props: {
    command: Property.StaticDropdown({
      displayName: 'Command',
      required: true,
      options: { options: COMMANDS.map(value => ({ label: value, value })) },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: ['GET', 'POST'].map(value => ({ label: value, value })) },
    }),
    params: Property.Json({ displayName: 'Params JSON', description: 'Command-specific parameters except api_key and command. Array values are encoded as [] query parameters.', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for commands that create, update, delete, or run jobs.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const command = String(props.command || '')
    if (MUTATING_COMMANDS.has(command) && props.confirmMutation !== true) {
      throw new Error('Set Confirm Mutation to true for mutating BrandMentions commands.')
    }
    return brandmentionsCommand(context.auth, command, jsonObject(props.params, 'Params JSON'), props.method === 'POST' ? 'POST' : 'GET')
  },
})

function collectionTrigger(config: {
  name: string
  displayName: string
  description: string
  props: PropertyMap
  request: (auth: unknown, props: JsonRecord) => Promise<unknown>
  itemKeys?: string[]
  filter?: (item: JsonRecord, props: JsonRecord) => boolean
  sampleData: JsonRecord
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
      const payload = await config.request(context.auth, context.propsValue as JsonRecord)
      const items = extractItems(payload, config.itemKeys).filter(item => !config.filter || config.filter(item, context.propsValue as JsonRecord))
      await context.store.put(`brandmentions:${config.name}`, JSON.stringify(items.map(itemId)))
    },
    async onDisable(context) {
      await context.store.delete(`brandmentions:${config.name}`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const payload = await config.request(context.auth, props)
      const items = extractItems(payload, config.itemKeys).filter(item => !config.filter || config.filter(item, props))
      const seen = new Set(readStringArray(await context.store.get(`brandmentions:${config.name}`)))
      const fresh = items.filter(item => !seen.has(itemId(item)))
      const next = new Set<string>(Array.from(seen))
      for (const item of items) next.add(itemId(item))
      await context.store.put(`brandmentions:${config.name}`, JSON.stringify(Array.from(next).slice(-DEFAULT_SEEN_LIMIT)))
      return fresh
    },
  })
}

const newProjectMention = collectionTrigger({
  name: 'new_project_mention',
  displayName: 'New Project Mention',
  description: 'Triggers when a new BrandMentions project mention appears after the initial baseline.',
  props: mentionFilterProps(),
  itemKeys: ['mentions'],
  sampleData: { published: '2026-07-01 09:10:00', url: 'https://example.com/post', title: 'Brand mention', sentiment: 'positive' },
  request: (auth, props) => brandmentionsCommand(auth, 'GetProjectMentions', projectMentionParams(props)),
})

const newNegativeProjectMention = collectionTrigger({
  name: 'new_negative_project_mention',
  displayName: 'New Negative Project Mention',
  description: 'Triggers when a new project mention with negative sentiment appears after the initial baseline.',
  props: mentionFilterProps(),
  itemKeys: ['mentions'],
  filter: item => mentionSentiment(item) === 'negative',
  sampleData: { published: '2026-07-01 09:10:00', url: 'https://example.com/complaint', title: 'Issue report', sentiment: 'negative' },
  request: (auth, props) => brandmentionsCommand(auth, 'GetProjectMentions', projectMentionParams(props)),
})

const newHighInfluenceProjectMention = collectionTrigger({
  name: 'new_high_influence_project_mention',
  displayName: 'New High Influence Project Mention',
  description: 'Triggers when a new mention meets the configured performance, influence, or author reach threshold.',
  props: {
    ...mentionFilterProps(),
    minScore: Property.Number({ displayName: 'Minimum Score', description: 'Checks performance, domain_influence, interactions, author reach, and followers.', required: false, defaultValue: 50 }),
  },
  itemKeys: ['mentions'],
  filter: (item, props) => mentionScore(item) >= Number(props.minScore ?? 50),
  sampleData: { published: '2026-07-01 09:10:00', url: 'https://example.com/story', title: 'Major story', performance: 91, sentiment: 'neutral' },
  request: (auth, props) => brandmentionsCommand(auth, 'GetProjectMentions', projectMentionParams(props)),
})

const newProjectInfluencer = collectionTrigger({
  name: 'new_project_influencer',
  displayName: 'New Project Influencer',
  description: 'Triggers when a new influencer appears for a BrandMentions project after the initial baseline.',
  props: influencerFilterProps(),
  itemKeys: ['influencers'],
  sampleData: { social_network: 'facebook', username: 'brandmentions', name: 'BrandMentions', reach: 1521, mentions_count: 82 },
  request: (auth, props) => brandmentionsCommand(auth, 'GetProjectInfluencers', projectInfluencerParams(props)),
})

const newProcessedSearchMention = collectionTrigger({
  name: 'new_processed_search_mention',
  displayName: 'New Processed Search Mention',
  description: 'Poll a PostSearch search_hash and emit newly processed mentions while the job is valid.',
  props: {
    searchHash: Property.ShortText({ displayName: 'Search Hash', required: true }),
  },
  itemKeys: ['mentions'],
  sampleData: { date: '2026/07/01 09:10', type: 'web', title: 'Brand mention', url: 'https://example.com/post', sentiment: 'positive' },
  request: (auth, props) => brandmentionsCommand(auth, 'GetProcessedMentions', { search_hash: props.searchHash }),
})

const mentionCountChanged = createTrigger({
  name: 'mention_count_changed',
  displayName: 'Mention Count Changed',
  description: 'Triggers when GetMentionsCount changes for a BrandMentions project.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  sampleData: { project_id: '1', mentions_count: 4, previous_mentions_count: 3 },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const payload = await brandmentionsCommand(context.auth, 'GetMentionsCount', { project_id: props.projectId })
    await context.store.put('brandmentions:mention_count_changed', JSON.stringify(payload))
  },
  async onDisable(context) {
    await context.store.delete('brandmentions:mention_count_changed')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const previous = readStringMap(await context.store.get('brandmentions:mention_count_changed'))
    const payload = await brandmentionsCommand(context.auth, 'GetMentionsCount', { project_id: props.projectId })
    const nextCount = isRecord(payload) ? String(payload.mentions_count ?? '') : ''
    await context.store.put('brandmentions:mention_count_changed', JSON.stringify(payload))
    if (!nextCount || previous.mentions_count === undefined || previous.mentions_count === nextCount) return []
    return [{ ...(isRecord(payload) ? payload : { payload }), previous_mentions_count: previous.mentions_count }]
  },
})

const searchCompleted = createTrigger({
  name: 'search_completed',
  displayName: 'Search Completed',
  description: 'Poll GetProcessedMentions and emit once when processing_ended becomes true.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    searchHash: Property.ShortText({ displayName: 'Search Hash', required: true }),
  },
  sampleData: { search_hash: '3186302626', processing_ended: true, mentions: [] },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const payload = await brandmentionsCommand(context.auth, 'GetProcessedMentions', { search_hash: props.searchHash })
    await context.store.put('brandmentions:search_completed', isRecord(payload) && payload.processing_ended === true ? 'done' : 'pending')
  },
  async onDisable(context) {
    await context.store.delete('brandmentions:search_completed')
  },
  async run(context) {
    const state = await context.store.get('brandmentions:search_completed')
    if (state === 'done') return []
    const props = context.propsValue as JsonRecord
    const payload = await brandmentionsCommand(context.auth, 'GetProcessedMentions', { search_hash: props.searchHash })
    if (!isRecord(payload) || payload.processing_ended !== true) return []
    await context.store.put('brandmentions:search_completed', 'done')
    return [{ ...payload, search_hash: props.searchHash }]
  },
})

function callbackTrigger(name: string, displayName: string, description: string, kinds?: Array<'search' | 'project'>) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: { search_hash: '3186302626', project_id: '1' },
    async onEnable(context) {
      await context.store.put(`brandmentions:${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`brandmentions:${name}:webhookUrl`)
    },
    async run(context) {
      const payload = webhookPayload(context)
      if (!kinds?.length) return [payload]
      const kind = callbackKind(payload)
      if (kind === 'unknown') return []
      return kinds.includes(kind) ? [payload] : []
    },
  })
}

const callbackReceived = callbackTrigger(
  'callback_received',
  'Callback Received',
  'Receive parsed BrandMentions callback payloads from PostSearch or AddProject. Official docs do not publish a webhook signature scheme.',
)
const searchCallbackReceived = callbackTrigger('search_callback_received', 'Search Callback Received', 'Receive BrandMentions callbacks that include search_hash.', ['search'])
const projectCallbackReceived = callbackTrigger('project_callback_received', 'Project Callback Received', 'Receive BrandMentions callbacks that include project_id.', ['project'])

export const brandmentions = createPiece({
  displayName: 'BrandMentions',
  description: 'Monitor brand mentions, run on-demand searches, manage projects, fetch influencers and analytics, and receive BrandMentions callbacks.',
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'BrandMentions API key. Official docs authenticate with the api_key query parameter.',
    required: true,
  }),
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION, PieceCategory.BUSINESS_INTELLIGENCE],
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.brandmentions.com/images/bmlogo_white.svg',
  authors: ['weavz'],
  actions: [
    getRemainingCredits,
    postSearch,
    getSearchMentions,
    getProcessedMentions,
    waitForSearchCompletion,
    listProjects,
    addProject,
    editProject,
    deleteProject,
    getProjectMentions,
    getProjectInfluencers,
    getMentionsCount,
    runProjectHistorical,
    addReviewSourceToProject,
    getMainKeywordsCount,
    customCommand,
  ],
  triggers: [
    newProjectMention,
    newNegativeProjectMention,
    newHighInfluenceProjectMention,
    newProjectInfluencer,
    newProcessedSearchMention,
    mentionCountChanged,
    searchCompleted,
    callbackReceived,
    searchCallbackReceived,
    projectCallbackReceived,
  ],
})
