import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const SERVICE_INDEX = 'https://api.nuget.org/v3/index.json'

async function nugetJson(url: string): Promise<JsonObject> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`NuGet API error (${response.status}): ${text || response.statusText}`)
  return data as JsonObject
}

async function serviceResource(typePrefix: string): Promise<string> {
  const index = await nugetJson(SERVICE_INDEX)
  const resources = Array.isArray(index.resources) ? index.resources as JsonObject[] : []
  const resource = resources.find((item) => String(item['@type']).startsWith(typePrefix))
  if (!resource || typeof resource['@id'] !== 'string') throw new Error(`NuGet service resource not found: ${typePrefix}`)
  return resource['@id']
}

function packageIdPath(packageId: string): string {
  return encodeURIComponent(packageId.toLowerCase())
}

async function registrationIndex(packageId: string): Promise<JsonObject> {
  const base = await serviceResource('RegistrationsBaseUrl/3.6.0')
  return nugetJson(`${base}${packageIdPath(packageId)}/index.json`)
}

async function registrationLeaf(packageId: string, version: string): Promise<JsonObject> {
  const base = await serviceResource('RegistrationsBaseUrl/3.6.0')
  return nugetJson(`${base}${packageIdPath(packageId)}/${encodeURIComponent(version.toLowerCase())}.json`)
}

async function registrationItems(packageId: string): Promise<JsonObject[]> {
  const index = await registrationIndex(packageId)
  const pages = Array.isArray(index.items) ? index.items as JsonObject[] : []
  const items: JsonObject[] = []
  for (const page of pages) {
    if (Array.isArray(page.items)) {
      items.push(...page.items as JsonObject[])
    } else if (typeof page['@id'] === 'string') {
      const pageData = await nugetJson(page['@id'])
      if (Array.isArray(pageData.items)) items.push(...pageData.items as JsonObject[])
    }
  }
  return items
}

function versionsFromItems(items: JsonObject[]): string[] {
  return items.map((item) => {
    const catalogEntry = item.catalogEntry as JsonObject | undefined
    return String(catalogEntry?.version ?? item.version ?? '')
  }).filter(Boolean)
}

const searchPackagesAction = createAction({
  name: 'search_packages',
  displayName: 'Search Packages',
  description: 'Search nuget.org packages using the NuGet v3 SearchQueryService.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
    take: Property.Number({ displayName: 'Take', required: false, defaultValue: 20 }),
    prerelease: Property.Checkbox({ displayName: 'Include Prerelease', required: false, defaultValue: false }),
    semVerLevel: Property.ShortText({ displayName: 'SemVer Level', required: false, defaultValue: '2.0.0' }),
  },
  async run(context) {
    const { query, skip, take, prerelease, semVerLevel } = context.propsValue as { query?: string; skip?: number; take?: number; prerelease?: boolean; semVerLevel?: string }
    const base = await serviceResource('SearchQueryService/3.5.0')
    const params = new URLSearchParams()
    if (query) params.set('q', query)
    params.set('skip', String(skip ?? 0))
    params.set('take', String(take ?? 20))
    params.set('prerelease', String(Boolean(prerelease)))
    if (semVerLevel) params.set('semVerLevel', semVerLevel)
    return nugetJson(`${base}?${params}`)
  },
})

const getPackageRegistrationAction = createAction({
  name: 'get_package_registration',
  displayName: 'Get Package Registration',
  description: 'Get the NuGet registration index for one package ID.',
  requireAuth: false,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
  },
  async run(context) {
    const { packageId } = context.propsValue as { packageId: string }
    return registrationIndex(packageId)
  },
})

const getPackageVersionAction = createAction({
  name: 'get_package_version',
  displayName: 'Get Package Version',
  description: 'Get NuGet registration leaf metadata for one package version.',
  requireAuth: false,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
  },
  async run(context) {
    const { packageId, version } = context.propsValue as { packageId: string; version: string }
    return registrationLeaf(packageId, version)
  },
})

const listPackageVersionsAction = createAction({
  name: 'list_package_versions',
  displayName: 'List Package Versions',
  description: 'List versions from the NuGet registration hive for one package.',
  requireAuth: false,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
  },
  async run(context) {
    const { packageId } = context.propsValue as { packageId: string }
    const items = await registrationItems(packageId)
    return { packageId, versions: versionsFromItems(items), items }
  },
})

const newPackageVersionTrigger = createTrigger({
  name: 'new_package_version',
  displayName: 'New Package Version',
  description: 'Triggers when the NuGet registration hive shows a new package version after polling is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    packageId: Property.ShortText({ displayName: 'Package ID', required: true }),
  },
  sampleData: { packageId: 'Newtonsoft.Json', version: '13.0.3', _triggerEvent: 'new_package_version' },
  async onEnable(context) {
    const { packageId } = context.propsValue as { packageId: string }
    await context.store.put('knownVersions', versionsFromItems(await registrationItems(packageId)))
  },
  async onDisable(context) {
    await context.store.delete('knownVersions')
  },
  async run(context) {
    const { packageId } = context.propsValue as { packageId: string }
    const items = await registrationItems(packageId)
    const versions = versionsFromItems(items)
    const known = ((await context.store.get('knownVersions')) as string[] | null) ?? []
    await context.store.put('knownVersions', versions)
    return items
      .filter((item) => !known.includes(String((item.catalogEntry as JsonObject | undefined)?.version ?? item.version ?? '')))
      .map((item) => ({ packageId, ...item, _triggerEvent: 'new_package_version' }))
  },
})

export const nuget = createPiece({
  displayName: 'NuGet',
  description: 'nuget.org package search and registration metadata for .NET packages.',
  logoUrl: 'https://weavz.io/integrations/nuget.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [searchPackagesAction, getPackageRegistrationAction, getPackageVersionAction, listPackageVersionsAction],
  triggers: [newPackageVersionTrigger],
})
