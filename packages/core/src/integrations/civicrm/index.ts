import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type CiviAuth = { apiBaseUrl: string; apiKey: string }

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function authProps(auth: unknown): CiviAuth {
  const props = customAuthProps<CiviAuth>(auth, 'CiviCRM authentication')
  if (!props.apiBaseUrl || !props.apiKey) throw new Error('CiviCRM API base URL and API key are required.')
  return { apiBaseUrl: normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'CiviCRM APIv4 base URL'), apiKey: props.apiKey }
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function civicrmRequest(auth: unknown, entity: string, action: string, params: JsonObject = {}, method = 'POST') {
  const resolved = authProps(auth)
  const url = new URL(`${resolved.apiBaseUrl}/${encodeURIComponent(entity)}/${encodeURIComponent(action)}`)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${resolved.apiKey}`,
    'X-Civi-Auth': `Bearer ${resolved.apiKey}`,
    'X-Requested-With': 'XMLHttpRequest',
  }
  const init: RequestInit = { method, headers }
  if (method === 'GET') {
    url.searchParams.set('params', JSON.stringify(params))
  } else {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(params)
  }
  const response = await fetch(url.toString(), init)
  const data = await parseResponse(response)
  if (!response.ok || (isRecord(data) && data.error_message)) throw new Error(`CiviCRM API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function entityGetAction(name: string, displayName: string, entity: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      where: Property.Json({ displayName: 'Where', description: 'APIv4 where clauses.', required: false }),
      select: Property.Json({ displayName: 'Select', description: 'APIv4 select fields.', required: false }),
      orderBy: Property.Json({ displayName: 'Order By', required: false }),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
      offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return civicrmRequest(context.auth, entity, 'get', {
        where: props.where,
        select: props.select,
        orderBy: props.orderBy,
        limit: props.limit,
        offset: props.offset,
      })
    },
  })
}

function entityMutationAction(name: string, displayName: string, entity: string, action: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      records: Property.Json({ displayName: 'Records', description: 'APIv4 records/values payload for the action.', required: true }),
      where: Property.Json({ displayName: 'Where', description: 'Optional APIv4 where clauses for update/delete actions.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { records?: unknown; where?: unknown }
      return civicrmRequest(context.auth, entity, action, { records: props.records, where: props.where })
    },
  })
}

const getContactsAction = entityGetAction('get_contacts', 'Get Contacts', 'Contact', 'Read CiviCRM contacts with APIv4 query parameters.')
const saveContactAction = entityMutationAction('save_contact', 'Save Contact', 'Contact', 'save', 'Create or update CiviCRM contacts.')
const deleteContactAction = entityMutationAction('delete_contact', 'Delete Contact', 'Contact', 'delete', 'Delete CiviCRM contacts matching explicit APIv4 criteria.')
const getContributionsAction = entityGetAction('get_contributions', 'Get Contributions', 'Contribution', 'Read CiviCRM contributions/donations.')
const saveContributionAction = entityMutationAction('save_contribution', 'Save Contribution', 'Contribution', 'save', 'Create or update CiviCRM contributions.')
const getEventsAction = entityGetAction('get_events', 'Get Events', 'Event', 'Read CiviCRM events.')
const saveEventAction = entityMutationAction('save_event', 'Save Event', 'Event', 'save', 'Create or update CiviCRM events.')
const getParticipantsAction = entityGetAction('get_participants', 'Get Participants', 'Participant', 'Read event participants/registrations.')
const saveParticipantAction = entityMutationAction('save_participant', 'Save Participant', 'Participant', 'save', 'Create or update event participants.')
const getMembershipsAction = entityGetAction('get_memberships', 'Get Memberships', 'Membership', 'Read CiviCRM memberships.')
const saveActivityAction = entityMutationAction('save_activity', 'Save Activity', 'Activity', 'save', 'Create or update CiviCRM activities/notes/tasks.')

const apiV4CallAction = createAction({
  name: 'api_v4_call',
  displayName: 'APIv4 Call',
  description: 'Call a specific CiviCRM APIv4 entity/action with explicit parameters.',
  requireAuth: true,
  props: {
    entity: Property.ShortText({ displayName: 'Entity', required: true }),
    action: Property.ShortText({ displayName: 'Action', required: true }),
    params: Property.Json({ displayName: 'Params', required: false }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'POST',
      options: { options: [{ label: 'POST', value: 'POST' }, { label: 'GET', value: 'GET' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { entity: string; action: string; params?: JsonObject; method: string }
    return civicrmRequest(context.auth, props.entity, props.action, isRecord(props.params) ? props.params : {}, props.method)
  },
})

const newContributionTrigger = createTrigger({
  name: 'new_contribution',
  displayName: 'New Contribution',
  description: 'Triggers when CiviCRM contributions have receive_date after the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }) },
  sampleData: { id: 123, total_amount: '50.00', receive_date: '2026-06-22 00:00:00' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as { limit?: number }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const result = await civicrmRequest(context.auth, 'Contribution', 'get', {
      where: [['receive_date', '>', lastPoll]],
      orderBy: { receive_date: 'ASC' },
      limit: props.limit ?? 25,
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return isRecord(result) && Array.isArray(result.values) ? result.values : []
  },
})

export const civicrm = createPiece({
  displayName: 'CiviCRM',
  description: 'Open-source constituent relationship management for nonprofit contacts, contributions, memberships, events, and activities.',
  logoUrl: 'https://weavz.io/integrations/civicrm.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.CustomAuth({
    displayName: 'CiviCRM APIv4 AuthX',
    description: 'Use an APIv4 endpoint base URL and AuthX API key. Example base URL: https://example.org/civicrm/ajax/api4',
    required: true,
    props: {
      apiBaseUrl: Property.ShortText({ displayName: 'APIv4 Base URL', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [
    getContactsAction,
    saveContactAction,
    deleteContactAction,
    getContributionsAction,
    saveContributionAction,
    getEventsAction,
    saveEventAction,
    getParticipantsAction,
    saveParticipantAction,
    getMembershipsAction,
    saveActivityAction,
    apiV4CallAction,
  ],
  triggers: [newContributionTrigger],
})
