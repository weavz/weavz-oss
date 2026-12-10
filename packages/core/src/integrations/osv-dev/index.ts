import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.osv.dev'

async function osvRequest(path: string, method = 'GET', body?: JsonObject): Promise<JsonObject> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`OSV.dev API error (${response.status}): ${text || response.statusText}`)
  return data as JsonObject
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed as JsonObject
}

const ecosystemProp = Property.ShortText({
  displayName: 'Ecosystem',
  description: 'OSV ecosystem, such as npm, PyPI, Maven, Go, crates.io, RubyGems, NuGet, or Packagist.',
  required: true,
})

const queryPackageVersionAction = createAction({
  name: 'query_package_version',
  displayName: 'Query Package Version',
  description: 'Query OSV vulnerabilities for a package name and optional version.',
  requireAuth: false,
  props: {
    ecosystem: ecosystemProp,
    packageName: Property.ShortText({ displayName: 'Package Name', required: true }),
    version: Property.ShortText({ displayName: 'Version', required: false }),
  },
  async run(context) {
    const { ecosystem, packageName, version } = context.propsValue as { ecosystem: string; packageName: string; version?: string }
    return osvRequest('/v1/query', 'POST', { package: { ecosystem, name: packageName }, ...(version ? { version } : {}) })
  },
})

const queryCommitAction = createAction({
  name: 'query_commit',
  displayName: 'Query Commit',
  description: 'Query OSV vulnerabilities for a source commit hash.',
  requireAuth: false,
  props: {
    commit: Property.ShortText({ displayName: 'Commit Hash', required: true }),
  },
  async run(context) {
    const { commit } = context.propsValue as { commit: string }
    return osvRequest('/v1/query', 'POST', { commit })
  },
})

const queryBatchAction = createAction({
  name: 'query_batch',
  displayName: 'Query Batch',
  description: 'Query OSV vulnerabilities for multiple package versions or commits. Provide the official querybatch JSON body.',
  requireAuth: false,
  props: {
    queries: Property.Json({ displayName: 'Queries Body', description: 'JSON object with a queries array for OSV /v1/querybatch.', required: true }),
  },
  async run(context) {
    const { queries } = context.propsValue as { queries: unknown }
    const body = parseJsonObject(queries, 'Queries Body')
    return osvRequest('/v1/querybatch', 'POST', body)
  },
})

const getVulnerabilityAction = createAction({
  name: 'get_vulnerability',
  displayName: 'Get Vulnerability',
  description: 'Get one OSV vulnerability record by OSV ID.',
  requireAuth: false,
  props: {
    id: Property.ShortText({ displayName: 'OSV ID', required: true }),
  },
  async run(context) {
    const { id } = context.propsValue as { id: string }
    return osvRequest(`/v1/vulns/${encodeURIComponent(id)}`)
  },
})

export const osvDev = createPiece({
  displayName: 'OSV.dev',
  description: 'Open Source Vulnerabilities API for querying package, commit, and vulnerability records.',
  logoUrl: 'https://weavz.io/integrations/osv-dev.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [queryPackageVersionAction, queryCommitAction, queryBatchAction, getVulnerabilityAction],
  triggers: [],
})
