import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://search.maven.org/solrsearch/select'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

async function mavenSearch(params: Record<string, unknown>): Promise<JsonObject> {
  const query = new URLSearchParams({ wt: 'json' })
  for (const [key, value] of Object.entries(params)) {
    if (hasValue(value)) query.set(key, String(value))
  }
  const response = await fetch(`${BASE_URL}?${query}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Maven Central Search API error (${response.status}): ${text || response.statusText}`)
  return data as JsonObject
}

function docs(data: JsonObject): JsonObject[] {
  const response = data.response
  if (!response || typeof response !== 'object') return []
  const rows = (response as JsonObject).docs
  return Array.isArray(rows) ? rows as JsonObject[] : []
}

function artifactQuery(groupId: string, artifactId: string): string {
  return `g:"${groupId}" AND a:"${artifactId}"`
}

const searchArtifactsAction = createAction({
  name: 'search_artifacts',
  displayName: 'Search Artifacts',
  description: 'Search Maven Central artifacts with the official Solr search API.',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Solr query such as guice or g:"junit" AND a:"junit".', required: true }),
    rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 20 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { query, rows, start } = context.propsValue as { query: string; rows?: number; start?: number }
    return mavenSearch({ q: query, rows, start })
  },
})

const getLatestArtifactAction = createAction({
  name: 'get_latest_artifact',
  displayName: 'Get Latest Artifact',
  description: 'Get the latest Maven Central metadata for a groupId and artifactId.',
  requireAuth: false,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    artifactId: Property.ShortText({ displayName: 'Artifact ID', required: true }),
  },
  async run(context) {
    const { groupId, artifactId } = context.propsValue as { groupId: string; artifactId: string }
    return mavenSearch({ q: artifactQuery(groupId, artifactId), core: 'gav', rows: 1, sort: 'timestamp desc' })
  },
})

const listVersionsAction = createAction({
  name: 'list_versions',
  displayName: 'List Versions',
  description: 'List Maven Central versions for a groupId and artifactId.',
  requireAuth: false,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    artifactId: Property.ShortText({ displayName: 'Artifact ID', required: true }),
    rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 100 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { groupId, artifactId, rows, start } = context.propsValue as { groupId: string; artifactId: string; rows?: number; start?: number }
    return mavenSearch({ q: artifactQuery(groupId, artifactId), core: 'gav', rows, start, sort: 'timestamp desc' })
  },
})

const findBySha1Action = createAction({
  name: 'find_by_sha1',
  displayName: 'Find by SHA-1',
  description: 'Find Maven Central artifacts by SHA-1 checksum.',
  requireAuth: false,
  props: {
    sha1: Property.ShortText({ displayName: 'SHA-1', required: true }),
  },
  async run(context) {
    const { sha1 } = context.propsValue as { sha1: string }
    return mavenSearch({ q: `1:"${sha1}"`, rows: 20 })
  },
})

const newArtifactVersionTrigger = createTrigger({
  name: 'new_artifact_version',
  displayName: 'New Artifact Version',
  description: 'Triggers when Maven Central Search returns a new version for a groupId and artifactId.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    artifactId: Property.ShortText({ displayName: 'Artifact ID', required: true }),
  },
  sampleData: { g: 'junit', a: 'junit', v: '4.13.2', _triggerEvent: 'new_artifact_version' },
  async onEnable(context) {
    const { groupId, artifactId } = context.propsValue as { groupId: string; artifactId: string }
    const data = await mavenSearch({ q: artifactQuery(groupId, artifactId), core: 'gav', rows: 200, sort: 'timestamp desc' })
    await context.store.put('knownVersions', docs(data).map((item) => String(item.v)))
  },
  async onDisable(context) {
    await context.store.delete('knownVersions')
  },
  async run(context) {
    const { groupId, artifactId } = context.propsValue as { groupId: string; artifactId: string }
    const data = await mavenSearch({ q: artifactQuery(groupId, artifactId), core: 'gav', rows: 200, sort: 'timestamp desc' })
    const items = docs(data)
    const current = items.map((item) => String(item.v))
    const known = ((await context.store.get('knownVersions')) as string[] | null) ?? []
    await context.store.put('knownVersions', current)
    return items.filter((item) => !known.includes(String(item.v))).map((item) => ({ ...item, _triggerEvent: 'new_artifact_version' }))
  },
})

export const mavenCentral = createPiece({
  displayName: 'Maven Central',
  description: 'Search Maven Central artifacts, versions, and checksums through Sonatype Central Search.',
  logoUrl: 'https://weavz.io/integrations/maven-central.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [searchArtifactsAction, getLatestArtifactAction, listVersionsAction, findBySha1Action],
  triggers: [newArtifactVersionTrigger],
})
