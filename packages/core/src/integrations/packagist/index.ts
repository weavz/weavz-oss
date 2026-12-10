import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://packagist.org'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

async function packagistRequest(path: string): Promise<JsonObject> {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Packagist API error (${response.status}): ${text || response.statusText}`)
  return data as JsonObject
}

function packagePath(packageName: string): string {
  return packageName.split('/').map(encodeURIComponent).join('/')
}

const searchPackagesAction = createAction({
  name: 'search_packages',
  displayName: 'Search Packages',
  description: 'Search Packagist packages by name, tag, or type.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tag query supported by Packagist.', required: false }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { query, tags, type, page } = context.propsValue as { query?: string; tags?: string; type?: string; page?: number }
    const params = new URLSearchParams()
    if (query) params.set('q', query)
    if (tags) params.set('tags', tags)
    if (type) params.set('type', type)
    if (page && page > 1) params.set('page', String(page))
    return packagistRequest(`/search.json?${params}`)
  },
})

const getPackageAction = createAction({
  name: 'get_package',
  displayName: 'Get Package',
  description: 'Get Packagist package data including versions, source, dist, requires, and metadata.',
  requireAuth: false,
  props: {
    packageName: Property.ShortText({ displayName: 'Package Name', description: 'Composer package name such as monolog/monolog.', required: true }),
  },
  async run(context) {
    const { packageName } = context.propsValue as { packageName: string }
    return packagistRequest(`/packages/${packagePath(packageName)}.json`)
  },
})

const getDownloadsAction = createAction({
  name: 'get_downloads',
  displayName: 'Get Downloads',
  description: 'Get Packagist download statistics for one package.',
  requireAuth: false,
  props: {
    packageName: Property.ShortText({ displayName: 'Package Name', required: true }),
  },
  async run(context) {
    const { packageName } = context.propsValue as { packageName: string }
    return packagistRequest(`/packages/${packagePath(packageName)}/stats.json`)
  },
})

const listSecurityAdvisoriesAction = createAction({
  name: 'list_security_advisories',
  displayName: 'List Security Advisories',
  description: 'List Packagist security advisories by packages or by updatedSince Unix timestamp.',
  requireAuth: false,
  props: {
    packages: Property.ShortText({ displayName: 'Packages', description: 'Comma-separated package names or PURLs.', required: false }),
    updatedSince: Property.Number({ displayName: 'Updated Since', description: 'Unix timestamp in seconds.', required: false }),
  },
  async run(context) {
    const { packages, updatedSince } = context.propsValue as { packages?: string; updatedSince?: number }
    const params = new URLSearchParams()
    if (hasValue(updatedSince)) params.set('updatedSince', String(updatedSince))
    for (const packageName of (packages ?? '').split(',').map((item) => item.trim()).filter(Boolean)) {
      params.append('packages[]', packageName)
    }
    return packagistRequest(`/api/security-advisories/?${params}`)
  },
})

const packageUpdatesTrigger = createTrigger({
  name: 'package_updates',
  displayName: 'Package Updates',
  description: 'Triggers when Packagist metadata changes include package updates after polling is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    packageName: Property.ShortText({ displayName: 'Package Name Filter', required: false }),
  },
  sampleData: { type: 'update', package: 'monolog/monolog', time: 1614264954, _triggerEvent: 'package_updates' },
  async onEnable(context) {
    await context.store.put('sinceMs', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('sinceMs')
  },
  async run(context) {
    const sinceMs = ((await context.store.get('sinceMs')) as number | null) ?? Date.now()
    const { packageName } = context.propsValue as { packageName?: string }
    const data = await packagistRequest(`/metadata/changes.json?since=${sinceMs}`)
    await context.store.put('sinceMs', Date.now())
    const actions = Array.isArray(data.actions) ? data.actions as JsonObject[] : []
    return actions
      .filter((item) => !packageName || item.package === packageName)
      .map((item) => ({ ...item, _triggerEvent: 'package_updates' }))
  },
})

const newSecurityAdvisoryTrigger = createTrigger({
  name: 'new_security_advisory',
  displayName: 'New Security Advisory',
  description: 'Triggers when Packagist reports new or updated security advisories since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    packages: Property.ShortText({ displayName: 'Packages', description: 'Optional comma-separated package names or PURLs.', required: false }),
  },
  sampleData: { packageName: 'monolog/monolog', advisoryId: 'PKSA-example', title: 'Example advisory', _triggerEvent: 'new_security_advisory' },
  async onEnable(context) {
    await context.store.put('sinceSeconds', Math.floor(Date.now() / 1000))
  },
  async onDisable(context) {
    await context.store.delete('sinceSeconds')
  },
  async run(context) {
    const sinceSeconds = ((await context.store.get('sinceSeconds')) as number | null) ?? Math.floor(Date.now() / 1000)
    const { packages } = context.propsValue as { packages?: string }
    const params = new URLSearchParams({ updatedSince: String(sinceSeconds) })
    for (const packageName of (packages ?? '').split(',').map((item) => item.trim()).filter(Boolean)) {
      params.append('packages[]', packageName)
    }
    const data = await packagistRequest(`/api/security-advisories/?${params}`)
    await context.store.put('sinceSeconds', Math.floor(Date.now() / 1000))
    const advisories = data.advisories && typeof data.advisories === 'object' ? data.advisories as Record<string, JsonObject[]> : {}
    return Object.entries(advisories).flatMap(([packageName, items]) => items.map((item) => ({ packageName, ...item, _triggerEvent: 'new_security_advisory' })))
  },
})

export const packagist = createPiece({
  displayName: 'Packagist',
  description: 'Composer package metadata, download statistics, update feed, and security advisories.',
  logoUrl: 'https://weavz.io/integrations/packagist.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [searchPackagesAction, getPackageAction, getDownloadsAction, listSecurityAdvisoriesAction],
  triggers: [packageUpdatesTrigger, newSecurityAdvisoryTrigger],
})
