import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type CollectionJson = {
  collection?: {
    href?: string
    links?: Array<{ rel: string; href: string }>
    queries?: Array<{ rel: string; href: string }>
    template?: { data?: Array<{ name: string }> }
    items?: CollectionItem[]
  }
}
type CollectionItem = { href?: string; data?: Array<{ name: string; value: unknown }> }

const API_URL = 'https://apiv3.teamsnap.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function underscore(value: string): string {
  return value.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)
}

function normalizeBody(value: unknown): JsonObject {
  if (!value) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error('Fields must be a JSON object.')
}

function toCollectionTemplate(fields: JsonObject) {
  return {
    template: {
      data: Object.entries(fields)
        .filter(([, value]) => hasValue(value))
        .map(([name, value]) => ({ name: underscore(name), value })),
    },
  }
}

function itemToObject(item: CollectionItem) {
  const out: JsonObject = { href: item.href }
  for (const field of item.data ?? []) out[field.name] = field.value
  return out
}

async function teamsnapRequest(auth: unknown, url: string, init: RequestInit = {}): Promise<CollectionJson> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/vnd.collection+json',
      ...(init.body ? { 'Content-Type': 'application/vnd.collection+json' } : {}),
      Authorization: `Bearer ${oauthAccessToken(auth, 'TeamSnap OAuth access token')}`,
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`TeamSnap API error (${response.status}): ${text || response.statusText}`)
  return data
}

async function collection(auth: unknown, rel: string) {
  const root = await teamsnapRequest(auth, API_URL)
  const schemasHref = root.collection?.links?.find(link => link.rel === 'schemas')?.href
  if (schemasHref) {
    const schemas = await teamsnapRequest(auth, schemasHref)
    const schema = (schemas as unknown as CollectionJson[]).find(entry => entry.collection?.href && root.collection?.links?.some(link => link.rel === rel && link.href === entry.collection?.href))
    if (schema?.collection) return schema.collection
  }
  const href = root.collection?.links?.find(link => link.rel === rel)?.href
  if (!href) throw new Error(`TeamSnap collection not found: ${rel}`)
  return (await teamsnapRequest(auth, href)).collection
}

async function search(auth: unknown, rel: string, params: JsonObject = {}) {
  const coll = await collection(auth, rel)
  const searchHref = coll?.queries?.find(query => query.rel === 'search')?.href ?? coll?.href
  if (!searchHref) throw new Error(`TeamSnap search URL not found for ${rel}.`)
  const url = new URL(searchHref)
  for (const [key, value] of Object.entries(params)) {
    if (hasValue(value)) url.searchParams.set(underscore(key), String(value))
  }
  const data = await teamsnapRequest(auth, url.toString())
  return (data.collection?.items ?? []).map(itemToObject)
}

async function firstItemHref(auth: unknown, rel: string, id: string | number) {
  const items = await search(auth, rel, { id })
  const href = items[0]?.href
  if (typeof href !== 'string') throw new Error(`TeamSnap ${rel} item ${id} was not found.`)
  return href
}

async function createItem(auth: unknown, rel: string, fields: JsonObject) {
  const coll = await collection(auth, rel)
  if (!coll?.href) throw new Error(`TeamSnap create URL not found for ${rel}.`)
  return teamsnapRequest(auth, coll.href, { method: 'POST', body: JSON.stringify(toCollectionTemplate(fields)) })
}

async function updateItem(auth: unknown, rel: string, id: string | number, fields: JsonObject) {
  const href = await firstItemHref(auth, rel, id)
  return teamsnapRequest(auth, href, { method: 'PUT', body: JSON.stringify(toCollectionTemplate(fields)) })
}

async function deleteItem(auth: unknown, rel: string, id: string | number, params: JsonObject = {}) {
  const href = await firstItemHref(auth, rel, id)
  const body = Object.keys(params).length ? JSON.stringify(toCollectionTemplate(params)) : undefined
  return teamsnapRequest(auth, href, { method: 'DELETE', body })
}

const teamId = Property.Number({ displayName: 'Team ID', required: false })
const fields = Property.Json({ displayName: 'Fields', description: 'TeamSnap Collection+JSON fields as a JSON object. Use camelCase or provider snake_case names.', required: true })

function listAction(name: string, displayName: string, rel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      teamId,
      id: Property.Number({ displayName: 'ID', required: false }),
      memberId: Property.Number({ displayName: 'Member ID', required: false }),
      eventId: Property.Number({ displayName: 'Event ID', required: false }),
      contactId: Property.Number({ displayName: 'Contact ID', required: false }),
    },
    async run(context) {
      return search(context.auth, rel, context.propsValue as JsonObject)
    },
  })
}

function createActionFor(name: string, displayName: string, rel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { fields },
    async run(context) {
      const props = context.propsValue as { fields: JsonObject }
      return createItem(context.auth, rel, normalizeBody(props.fields))
    },
  })
}

function updateActionFor(name: string, displayName: string, rel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.Number({ displayName: 'ID', required: true }),
      fields,
    },
    async run(context) {
      const props = context.propsValue as { id: number; fields: JsonObject }
      return updateItem(context.auth, rel, props.id, normalizeBody(props.fields))
    },
  })
}

function deleteActionFor(name: string, displayName: string, rel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.Number({ displayName: 'ID', required: true }),
      include: Property.ShortText({ displayName: 'Include', description: 'Optional TeamSnap delete include value, where supported.', required: false }),
      notify: Property.Checkbox({ displayName: 'Notify Team', required: false }),
      notifyAs: Property.Number({ displayName: 'Notify As Member ID', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject & { id: number }
      const { id, ...params } = props
      return deleteItem(context.auth, rel, id, params)
    },
  })
}

const listTeams = listAction('list_teams', 'List Teams', 'teams', 'List or get TeamSnap teams.')
const createTeam = createActionFor('create_team', 'Create Team', 'teams', 'Create a TeamSnap team.')
const updateTeam = updateActionFor('update_team', 'Update Team', 'teams', 'Update a TeamSnap team.')
const deleteTeam = deleteActionFor('delete_team', 'Delete Team', 'teams', 'Delete a TeamSnap team.')
const listMembers = listAction('list_members', 'List Members', 'members', 'List TeamSnap members by team, member ID, event, or contact.')
const createMember = createActionFor('create_member', 'Create Member', 'members', 'Create a TeamSnap member.')
const updateMember = updateActionFor('update_member', 'Update Member', 'members', 'Update a TeamSnap member.')
const deleteMember = deleteActionFor('delete_member', 'Delete Member', 'members', 'Delete a TeamSnap member.')
const listEvents = listAction('list_events', 'List Events', 'events', 'List TeamSnap games, practices, and other events.')
const createEvent = createActionFor('create_event', 'Create Event', 'events', 'Create a TeamSnap event.')
const updateEvent = updateActionFor('update_event', 'Update Event', 'events', 'Update a TeamSnap event.')
const deleteEvent = deleteActionFor('delete_event', 'Delete Event', 'events', 'Delete a TeamSnap event or repeating event set where supported.')
const listMemberPayments = listAction('list_member_payments', 'List Member Payments', 'memberPayments', 'List TeamSnap member payments.')
const listMemberBalances = listAction('list_member_balances', 'List Member Balances', 'memberBalances', 'List TeamSnap member balances.')
const sendBroadcastEmail = createActionFor('send_broadcast_email', 'Send Broadcast Email', 'broadcastEmails', 'Create/send a TeamSnap broadcast email record.')
const sendBroadcastAlert = createActionFor('send_broadcast_alert', 'Send Broadcast Alert', 'broadcastAlerts', 'Create/send a TeamSnap broadcast alert record.')

const teamsnapAuth = PieceAuth.OAuth2({
  displayName: 'TeamSnap OAuth2',
  description: 'Connect TeamSnap APIv3 with OAuth2. Configure the TeamSnap client as a Weavz OAuth app.',
  authUrl: 'https://auth.teamsnap.com/oauth/authorize',
  tokenUrl: 'https://auth.teamsnap.com/oauth/token',
  scope: [],
  required: true,
} as any)
;(teamsnapAuth as unknown as { authorizationMethod: string }).authorizationMethod = 'BODY'

export const teamsnap = createPiece({
  displayName: 'TeamSnap',
  description: 'Manage TeamSnap APIv3 teams, rosters, events, payments, balances, and team broadcasts through Collection+JSON.',
  logoUrl: 'https://weavz.io/integrations/teamsnap.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: teamsnapAuth,
  actions: [listTeams, createTeam, updateTeam, deleteTeam, listMembers, createMember, updateMember, deleteMember, listEvents, createEvent, updateEvent, deleteEvent, listMemberPayments, listMemberBalances, sendBroadcastEmail, sendBroadcastAlert],
  triggers: [],
})
