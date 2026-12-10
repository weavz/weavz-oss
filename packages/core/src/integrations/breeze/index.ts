import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type BreezeAuth = { subdomain: string; apiKey: string }
type ResolvedBreezeAuth = { baseUrl: string; apiKey: string }

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function authProps(auth: unknown): ResolvedBreezeAuth {
  const props = customAuthProps<BreezeAuth>(auth, 'Breeze authentication')
  if (!props.subdomain || !props.apiKey) throw new Error('Breeze subdomain and API key are required.')
  const rawSite = props.subdomain.trim()

  if (/^https?:\/\//i.test(rawSite)) {
    const baseUrl = normalizePublicHttpsServiceUrl(rawSite, 'Breeze site URL')
    const url = new URL(baseUrl)
    if (!url.hostname.toLowerCase().endsWith('.breezechms.com')) {
      throw new Error('Breeze site URL must use a breezechms.com host.')
    }
    if (url.pathname.replace(/\/+$/, '')) {
      throw new Error('Breeze site URL must not include a path.')
    }
    return { baseUrl: url.origin, apiKey: props.apiKey }
  }

  if (!/^[a-z0-9-]+$/i.test(rawSite)) {
    throw new Error('Breeze subdomain must contain only letters, numbers, and hyphens.')
  }
  return { baseUrl: `https://${rawSite.toLowerCase()}.breezechms.com`, apiKey: props.apiKey }
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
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

async function breezeRequest(auth: unknown, path: string, query: JsonObject = {}) {
  const resolved = authProps(auth)
  const url = new URL(`${resolved.baseUrl}/api${path}`)
  appendQuery(url, { ...query, key: resolved.apiKey })
  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Breeze API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listPeopleAction = createAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'List people from Breeze with optional details, filters, and pagination.',
  requireAuth: true,
  props: {
    details: Property.Checkbox({ displayName: 'Include Details', required: false }),
    filterJson: Property.Json({ displayName: 'Filter JSON', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { details?: boolean; filterJson?: JsonObject; limit?: number; offset?: number }
    return breezeRequest(context.auth, '/people', { details: props.details ? 1 : undefined, filter_json: props.filterJson, limit: props.limit, offset: props.offset })
  },
})
const showPersonAction = createAction({
  name: 'show_person',
  displayName: 'Show Person',
  description: 'Retrieve one Breeze person by ID.',
  requireAuth: true,
  props: {
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
    details: Property.Checkbox({ displayName: 'Include Details', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: string; details?: boolean }
    return breezeRequest(context.auth, `/people/${encodeURIComponent(props.personId)}`, { details: props.details ? 1 : 0 })
  },
})
const addPersonAction = createAction({
  name: 'add_person',
  displayName: 'Add Person',
  description: 'Add a new person in Breeze.',
  requireAuth: true,
  props: {
    first: Property.ShortText({ displayName: 'First Name', required: true }),
    last: Property.ShortText({ displayName: 'Last Name', required: true }),
    fieldsJson: Property.Json({ displayName: 'Fields JSON', description: 'Additional profile fields to update.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { first: string; last: string; fieldsJson?: JsonObject }
    return breezeRequest(context.auth, '/people/add', { first: props.first, last: props.last, fields_json: props.fieldsJson })
  },
})
const updatePersonAction = createAction({
  name: 'update_person',
  displayName: 'Update Person',
  description: 'Update a Breeze person using fields_json.',
  requireAuth: true,
  props: {
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
    fieldsJson: Property.Json({ displayName: 'Fields JSON', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personId: string; fieldsJson: JsonObject }
    return breezeRequest(context.auth, '/people/update', { person_id: props.personId, fields_json: props.fieldsJson })
  },
})
const deletePersonAction = createAction({
  name: 'delete_person',
  displayName: 'Delete Person',
  description: 'Delete a Breeze person by ID.',
  requireAuth: true,
  props: { personId: Property.ShortText({ displayName: 'Person ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { personId: string }
    return breezeRequest(context.auth, '/people/delete', { person_id: props.personId })
  },
})
const listProfileFieldsAction = createAction({
  name: 'list_profile_fields',
  displayName: 'List Profile Fields',
  description: 'List Breeze profile fields used for filters and updates.',
  requireAuth: true,
  props: {},
  async run(context) {
    return breezeRequest(context.auth, '/profile')
  },
})
const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List Breeze tags, optionally within a folder.',
  requireAuth: true,
  props: { folderId: Property.ShortText({ displayName: 'Folder ID', required: false }) },
  async run(context) {
    const props = context.propsValue as { folderId?: string }
    return breezeRequest(context.auth, '/tags/list_tags', { folder_id: props.folderId })
  },
})
const addTagAction = createAction({
  name: 'add_tag',
  displayName: 'Add Tag',
  description: 'Create a Breeze tag.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { name: string; folderId?: string }
    return breezeRequest(context.auth, '/tags/add_tag', { name: props.name, folder_id: props.folderId })
  },
})
const assignTagAction = createAction({
  name: 'assign_tag',
  displayName: 'Assign Tag',
  description: 'Assign a Breeze tag to a person.',
  requireAuth: true,
  props: {
    tagId: Property.ShortText({ displayName: 'Tag ID', required: true }),
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { tagId: string; personId: string }
    return breezeRequest(context.auth, '/tags/assign', { tag_id: props.tagId, person_id: props.personId })
  },
})
const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Breeze events.',
  requireAuth: true,
  props: {
    start: Property.ShortText({ displayName: 'Start Date', required: false }),
    end: Property.ShortText({ displayName: 'End Date', required: false }),
    calendarId: Property.ShortText({ displayName: 'Calendar ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return breezeRequest(context.auth, '/events', { start: props.start, end: props.end, calendar_id: props.calendarId })
  },
})
const addAttendanceAction = createAction({
  name: 'add_attendance_record',
  displayName: 'Add Attendance Record',
  description: 'Add an attendance record for a Breeze event.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string; personId: string }
    return breezeRequest(context.auth, '/events/attendance/add', { event_id: props.eventId, person_id: props.personId })
  },
})
const listFormEntriesAction = createAction({
  name: 'list_form_entries',
  displayName: 'List Form Entries',
  description: 'List entries submitted to a Breeze form.',
  requireAuth: true,
  props: { formId: Property.ShortText({ displayName: 'Form ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { formId: string }
    return breezeRequest(context.auth, '/forms/list_entries', { form_id: props.formId })
  },
})

export const breeze = createPiece({
  displayName: 'Breeze',
  description: 'Church management software for people, tags, events, attendance, forms, and volunteer operations.',
  logoUrl: 'https://weavz.io/integrations/breeze.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.CustomAuth({
    displayName: 'Breeze API Key',
    description: 'Breeze subdomain and API key from Manage Account > API Key.',
    required: true,
    props: {
      subdomain: Property.ShortText({ displayName: 'Subdomain or Site URL', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [
    listPeopleAction,
    showPersonAction,
    addPersonAction,
    updatePersonAction,
    deletePersonAction,
    listProfileFieldsAction,
    listTagsAction,
    addTagAction,
    assignTagAction,
    listEventsAction,
    addAttendanceAction,
    listFormEntriesAction,
  ],
  triggers: [],
})
