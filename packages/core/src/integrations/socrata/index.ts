import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>
type SocrataAuth = { domain?: string; appToken?: string; username?: string; password?: string }

const auth = PieceAuth.CustomAuth({
  displayName: 'Socrata Portal',
  description: 'Connect to a Socrata open-data portal. Reads can use an app token; write actions require Socrata basic credentials with publisher rights.',
  required: true,
  props: {
    domain: Property.ShortText({ displayName: 'Portal Domain', description: 'Portal origin such as https://data.cityofnewyork.us or data.seattle.gov.', required: true }),
    appToken: PieceAuth.SecretText({ displayName: 'App Token', description: 'Optional Socrata application token sent as X-App-Token.', required: false }),
    username: Property.ShortText({ displayName: 'Username', description: 'Required only for write actions.', required: false }),
    password: PieceAuth.SecretText({ displayName: 'Password', description: 'Required only for write actions.', required: false }),
  },
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function base64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    output += alphabet[a >> 2]
    output += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)]
    output += b === undefined ? '=' : alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)]
    output += c === undefined ? '=' : alphabet[c & 63]
  }
  return output
}

function getAuth(authValue: unknown): { origin: string; headers: Record<string, string>; hasWriteAuth: boolean } {
  const props = customAuthProps<SocrataAuth>(authValue, 'Socrata connection')
  const rawDomain = typeof props.domain === 'string' && !/^https:\/\//i.test(props.domain.trim()) ? `https://${props.domain.trim()}` : props.domain
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (props.appToken?.trim()) headers['X-App-Token'] = props.appToken.trim()
  const hasWriteAuth = !!(props.username?.trim() && props.password?.trim())
  if (hasWriteAuth) headers.Authorization = `Basic ${base64(`${props.username}:${props.password}`)}`
  return { origin: normalizePublicHttpsServiceOrigin(rawDomain, 'Socrata Portal Domain'), headers, hasWriteAuth }
}

function datasetPath(datasetId: unknown, rowId?: unknown): string {
  if (typeof datasetId !== 'string' || !/^[a-z0-9]{4}-[a-z0-9]{4}$/i.test(datasetId.trim())) {
    throw new Error('Dataset ID must use the Socrata four-by-four identifier format, such as abcd-1234.')
  }
  const base = `/resource/${datasetId.trim().toLowerCase()}.json`
  return hasValue(rowId) ? `${base}/${encodeURIComponent(String(rowId))}` : base
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function request(authValue: unknown, method: string, path: string, query?: JsonObject, body?: unknown, requireWriteAuth = false): Promise<unknown> {
  const credentials = getAuth(authValue)
  if (requireWriteAuth && !credentials.hasWriteAuth) throw new Error('Socrata username and password are required for this write action.')
  const url = new URL(path, credentials.origin)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
  const headers = { ...credentials.headers }
  let requestBody: string | undefined
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    requestBody = JSON.stringify(body)
  }
  const response = await fetch(url.toString(), { method, headers, body: requestBody })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Socrata API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const datasetIdProp = Property.ShortText({ displayName: 'Dataset ID', description: 'Socrata four-by-four dataset identifier.', required: true })

const queryRowsAction = createAction({
  name: 'query_rows',
  displayName: 'Query Rows',
  description: 'Query a Socrata dataset with SODA/SoQL select, where, order, limit, offset, and full-text parameters.',
  requireAuth: true,
  props: {
    datasetId: datasetIdProp,
    select: Property.LongText({ displayName: 'Select', required: false }),
    where: Property.LongText({ displayName: 'Where', required: false }),
    order: Property.ShortText({ displayName: 'Order', required: false }),
    query: Property.ShortText({ displayName: 'Full-Text Query', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, 'GET', datasetPath(props.datasetId), {
      $select: props.select,
      $where: props.where,
      $order: props.order,
      $q: props.query,
      $limit: props.limit ?? 100,
      $offset: props.offset,
    })
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get one Socrata row by row identifier.',
  requireAuth: true,
  props: { datasetId: datasetIdProp, rowId: Property.ShortText({ displayName: 'Row Identifier', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, 'GET', datasetPath(props.datasetId, props.rowId))
  },
})

const upsertRowsAction = createAction({
  name: 'upsert_rows',
  displayName: 'Upsert Rows',
  description: 'Create or update rows in a Socrata dataset by posting an array of row objects.',
  requireAuth: true,
  props: { datasetId: datasetIdProp, rows: Property.Json({ displayName: 'Rows', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (!Array.isArray(props.rows)) throw new Error('Rows must be an array.')
    return request(context.auth, 'POST', datasetPath(props.datasetId), undefined, props.rows, true)
  },
})

const replaceRecordAction = createAction({
  name: 'replace_record',
  displayName: 'Replace Record',
  description: 'Replace one Socrata row by row identifier.',
  requireAuth: true,
  props: { datasetId: datasetIdProp, rowId: Property.ShortText({ displayName: 'Row Identifier', required: true }), row: Property.Json({ displayName: 'Row', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, 'PUT', datasetPath(props.datasetId, props.rowId), undefined, props.row, true)
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete one Socrata row by row identifier.',
  requireAuth: true,
  props: { datasetId: datasetIdProp, rowId: Property.ShortText({ displayName: 'Row Identifier', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return request(context.auth, 'DELETE', datasetPath(props.datasetId, props.rowId), undefined, undefined, true)
  },
})

const changedRowsTrigger = createTrigger({
  name: 'changed_rows',
  displayName: 'Changed Rows',
  description: 'Poll a Socrata dataset for rows whose :updated_at system field is newer than the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { datasetId: datasetIdProp, baseWhere: Property.LongText({ displayName: 'Base Where', required: false }), limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }) },
  sampleData: { ':id': 'row-id', ':updated_at': '2026-01-01T00:00:00.000' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.put('lastPoll', undefined)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const previous = (await context.store.get('lastPoll') as string | undefined) ?? new Date().toISOString()
    await context.store.put('lastPoll', new Date().toISOString())
    const where = `(${props.baseWhere || 'true'}) AND :updated_at > '${previous}'`
    const data = await request(context.auth, 'GET', datasetPath(props.datasetId), { $where: where, $order: ':updated_at ASC', $limit: props.limit ?? 100 })
    return Array.isArray(data) ? data : []
  },
})

export const socrata = createPiece({
  displayName: 'Socrata',
  description: 'Query and manage Socrata open-data datasets with SODA and SoQL.',
  logoUrl: 'https://weavz.io/integrations/socrata.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [queryRowsAction, getRecordAction, upsertRowsAction, replaceRecordAction, deleteRecordAction],
  triggers: [changedRowsTrigger],
})
