import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.deps.dev/v3'

function systemDropdown(required = true) {
  return Property.StaticDropdown({
    displayName: 'System',
    required,
    options: {
      options: [
        { label: 'Go', value: 'GO' },
        { label: 'RubyGems', value: 'RUBYGEMS' },
        { label: 'npm', value: 'NPM' },
        { label: 'Cargo', value: 'CARGO' },
        { label: 'Maven', value: 'MAVEN' },
        { label: 'PyPI', value: 'PYPI' },
        { label: 'NuGet', value: 'NUGET' },
      ],
    },
  })
}

async function depsRequest(path: string, params?: Record<string, unknown>): Promise<JsonObject> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
  }
  const suffix = query.toString() ? `?${query}` : ''
  const response = await fetch(`${BASE_URL}${path}${suffix}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`deps.dev API error (${response.status}): ${text || response.statusText}`)
  return data as JsonObject
}

function versionPath(system: string, packageName: string, version: string): string {
  return `/systems/${encodeURIComponent(system)}/packages/${encodeURIComponent(packageName)}/versions/${encodeURIComponent(version)}`
}

const getPackageAction = createAction({
  name: 'get_package',
  displayName: 'Get Package',
  description: 'Get deps.dev package information and available versions.',
  requireAuth: false,
  props: {
    system: systemDropdown(),
    packageName: Property.ShortText({ displayName: 'Package Name', required: true }),
  },
  async run(context) {
    const { system, packageName } = context.propsValue as { system: string; packageName: string }
    return depsRequest(`/systems/${encodeURIComponent(system)}/packages/${encodeURIComponent(packageName)}`)
  },
})

const getVersionAction = createAction({
  name: 'get_version',
  displayName: 'Get Version',
  description: 'Get deps.dev version metadata including licenses, advisories, links, and registries.',
  requireAuth: false,
  props: {
    system: systemDropdown(),
    packageName: Property.ShortText({ displayName: 'Package Name', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
  },
  async run(context) {
    const { system, packageName, version } = context.propsValue as { system: string; packageName: string; version: string }
    return depsRequest(versionPath(system, packageName, version))
  },
})

const getRequirementsAction = createAction({
  name: 'get_requirements',
  displayName: 'Get Requirements',
  description: 'Get unresolved dependency requirements declared by one package version.',
  requireAuth: false,
  props: {
    system: systemDropdown(),
    packageName: Property.ShortText({ displayName: 'Package Name', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
  },
  async run(context) {
    const { system, packageName, version } = context.propsValue as { system: string; packageName: string; version: string }
    return depsRequest(`${versionPath(system, packageName, version)}:requirements`)
  },
})

const getDependenciesAction = createAction({
  name: 'get_dependencies',
  displayName: 'Get Dependencies',
  description: 'Get the resolved dependency graph for one package version when deps.dev has resolution data.',
  requireAuth: false,
  props: {
    system: systemDropdown(),
    packageName: Property.ShortText({ displayName: 'Package Name', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: true }),
  },
  async run(context) {
    const { system, packageName, version } = context.propsValue as { system: string; packageName: string; version: string }
    return depsRequest(`${versionPath(system, packageName, version)}:dependencies`)
  },
})

const getAdvisoryAction = createAction({
  name: 'get_advisory',
  displayName: 'Get Advisory',
  description: 'Get deps.dev advisory metadata for an OSV advisory ID.',
  requireAuth: false,
  props: {
    advisoryId: Property.ShortText({ displayName: 'Advisory ID', required: true }),
  },
  async run(context) {
    const { advisoryId } = context.propsValue as { advisoryId: string }
    return depsRequest(`/advisories/${encodeURIComponent(advisoryId)}`)
  },
})

const queryAction = createAction({
  name: 'query',
  displayName: 'Query',
  description: 'Query deps.dev by package version or artifact hash.',
  requireAuth: false,
  props: {
    system: systemDropdown(false),
    packageName: Property.ShortText({ displayName: 'Package Name', required: false }),
    version: Property.ShortText({ displayName: 'Version', required: false }),
    hashType: Property.StaticDropdown({
      displayName: 'Hash Type',
      required: false,
      options: { options: [
        { label: 'MD5', value: 'MD5' },
        { label: 'SHA1', value: 'SHA1' },
        { label: 'SHA256', value: 'SHA256' },
        { label: 'SHA512', value: 'SHA512' },
      ] },
    }),
    hashValue: Property.ShortText({ displayName: 'Hash Value', description: 'Base64-encoded hash value.', required: false }),
  },
  async run(context) {
    const { system, packageName, version, hashType, hashValue } = context.propsValue as { system?: string; packageName?: string; version?: string; hashType?: string; hashValue?: string }
    const params: Record<string, unknown> = {}
    if (system) params['versionKey.system'] = system
    if (packageName) params['versionKey.name'] = packageName
    if (version) params['versionKey.version'] = version
    if (hashType) params['hash.type'] = hashType
    if (hashValue) params['hash.value'] = hashValue
    return depsRequest('/query', params)
  },
})

export const depsDev = createPiece({
  displayName: 'deps.dev',
  description: 'Google Open Source Insights package, dependency, license, advisory, and provenance metadata.',
  logoUrl: 'https://weavz.io/integrations/deps-dev.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [getPackageAction, getVersionAction, getRequirementsAction, getDependenciesAction, getAdvisoryAction, queryAction],
  triggers: [],
})
