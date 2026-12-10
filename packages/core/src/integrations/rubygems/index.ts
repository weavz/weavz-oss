import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://rubygems.org'

async function rubyGemsRequest(path: string): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`RubyGems.org API error (${response.status}): ${text || response.statusText}`)
  return data
}

function gemPath(name: string): string {
  return encodeURIComponent(name)
}

function versionList(data: unknown): string[] {
  return Array.isArray(data)
    ? data.map((item) => String((item as JsonObject).number ?? (item as JsonObject).version ?? '')).filter(Boolean)
    : []
}

const searchGemsAction = createAction({
  name: 'search_gems',
  displayName: 'Search Gems',
  description: 'Search active RubyGems.org gems by query.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { query, page } = context.propsValue as { query: string; page?: number }
    const params = new URLSearchParams({ query })
    if (page) params.set('page', String(page))
    return rubyGemsRequest(`/api/v1/search.json?${params}`)
  },
})

const getGemAction = createAction({
  name: 'get_gem',
  displayName: 'Get Gem',
  description: 'Get basic RubyGems.org metadata and dependencies for a gem.',
  requireAuth: false,
  props: {
    gemName: Property.ShortText({ displayName: 'Gem Name', required: true }),
  },
  async run(context) {
    const { gemName } = context.propsValue as { gemName: string }
    return rubyGemsRequest(`/api/v1/gems/${gemPath(gemName)}.json`)
  },
})

const listVersionsAction = createAction({
  name: 'list_versions',
  displayName: 'List Versions',
  description: 'List published versions for a RubyGem.',
  requireAuth: false,
  props: {
    gemName: Property.ShortText({ displayName: 'Gem Name', required: true }),
  },
  async run(context) {
    const { gemName } = context.propsValue as { gemName: string }
    return rubyGemsRequest(`/api/v1/versions/${gemPath(gemName)}.json`)
  },
})

const getLatestVersionAction = createAction({
  name: 'get_latest_version',
  displayName: 'Get Latest Version',
  description: 'Get the latest version object for a RubyGem.',
  requireAuth: false,
  props: {
    gemName: Property.ShortText({ displayName: 'Gem Name', required: true }),
  },
  async run(context) {
    const { gemName } = context.propsValue as { gemName: string }
    return rubyGemsRequest(`/api/v1/versions/${gemPath(gemName)}/latest.json`)
  },
})

const getVersionAction = createAction({
  name: 'get_version',
  displayName: 'Get Version',
  description: 'Get RubyGems.org API v2 details for one gem version.',
  requireAuth: false,
  props: {
    gemName: Property.ShortText({ displayName: 'Gem Name', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
  },
  async run(context) {
    const { gemName, version } = context.propsValue as { gemName: string; version: string }
    return rubyGemsRequest(`/api/v2/rubygems/${gemPath(gemName)}/versions/${encodeURIComponent(version)}.json`)
  },
})

const newGemVersionTrigger = createTrigger({
  name: 'new_gem_version',
  displayName: 'New Gem Version',
  description: 'Triggers when RubyGems.org lists a new version for a gem after polling is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    gemName: Property.ShortText({ displayName: 'Gem Name', required: true }),
  },
  sampleData: { gemName: 'rails', number: '8.0.0', _triggerEvent: 'new_gem_version' },
  async onEnable(context) {
    const { gemName } = context.propsValue as { gemName: string }
    await context.store.put('knownVersions', versionList(await rubyGemsRequest(`/api/v1/versions/${gemPath(gemName)}.json`)))
  },
  async onDisable(context) {
    await context.store.delete('knownVersions')
  },
  async run(context) {
    const { gemName } = context.propsValue as { gemName: string }
    const data = await rubyGemsRequest(`/api/v1/versions/${gemPath(gemName)}.json`)
    const current = versionList(data)
    const known = ((await context.store.get('knownVersions')) as string[] | null) ?? []
    await context.store.put('knownVersions', current)
    return Array.isArray(data)
      ? (data as JsonObject[]).filter((item) => !known.includes(String(item.number ?? item.version ?? ''))).map((item) => ({ gemName, ...item, _triggerEvent: 'new_gem_version' }))
      : []
  },
})

export const rubyGems = createPiece({
  displayName: 'RubyGems.org',
  description: 'RubyGems.org gem search, metadata, version, dependency, and download metadata.',
  logoUrl: 'https://weavz.io/integrations/rubygems.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [searchGemsAction, getGemAction, listVersionsAction, getLatestVersionAction, getVersionAction],
  triggers: [newGemVersionTrigger],
})
