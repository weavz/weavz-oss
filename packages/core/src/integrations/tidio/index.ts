import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.tidio.com'

type TidioAuth = {
  openapiClientId: string
  openapiClientSecret: string
}

function compactObject(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  )
}

function jsonObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function arrayValue(value: unknown): unknown[] | undefined {
  return Array.isArray(value) && value.length > 0 ? value : undefined
}

async function tidioRequest(
  auth: TidioAuth,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
  queryParams?: Record<string, unknown>,
) {
  const params = new URLSearchParams()
  if (queryParams) {
    for (const [key, value] of Object.entries(queryParams)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
    }
  }
  const query = params.toString()
  const response = await fetch(`${BASE_URL}${path}${query ? `?${query}` : ''}`, {
    method,
    headers: {
      'X-Tidio-Openapi-Client-Id': auth.openapiClientId,
      'X-Tidio-Openapi-Client-Secret': auth.openapiClientSecret,
      Accept: 'application/json; version=1',
      'Content-Type': 'application/json; version=1',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Tidio API error (${response.status}): ${text || response.statusText}`)
  return data ?? { status: response.status }
}

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Return authenticated Tidio project information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return tidioRequest(context.auth as unknown as TidioAuth, '/project')
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List Tidio contacts with optional cursor pagination.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, '/contacts', 'GET', undefined, { cursor })
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a Tidio contact by contact ID.',
  requireAuth: true,
  props: {
    contact_id: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contact_id } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, `/contacts/${encodeURIComponent(String(contact_id))}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a Tidio contact. At least one of email, first name, last name, or phone is required by Tidio.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    distinct_id: Property.ShortText({ displayName: 'Distinct ID', required: false }),
    properties: Property.Json({ displayName: 'Properties', description: 'Object of custom contact properties.', required: false }),
  },
  async run(context) {
    const { email, phone, first_name, last_name, distinct_id, properties } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, '/contacts', 'POST', compactObject({
      email,
      phone,
      first_name,
      last_name,
      distinct_id,
      properties: jsonObject(properties),
    }))
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update properties on an existing Tidio contact.',
  requireAuth: true,
  props: {
    contact_id: Property.ShortText({ displayName: 'Contact ID', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    properties: Property.Json({ displayName: 'Properties', required: false }),
  },
  async run(context) {
    const { contact_id, email, phone, first_name, last_name, properties } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, `/contacts/${encodeURIComponent(String(contact_id))}`, 'PATCH', compactObject({
      email,
      phone,
      first_name,
      last_name,
      properties: jsonObject(properties),
    }))
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Permanently delete a Tidio contact by exact contact ID.',
  requireAuth: true,
  props: {
    contact_id: Property.ShortText({ displayName: 'Contact ID', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the contact ID, for example: DELETE 2b4d...', required: true }),
  },
  async run(context) {
    const { contact_id, confirm } = context.propsValue as any
    const expected = `DELETE ${contact_id}`
    if (confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    await tidioRequest(context.auth as unknown as TidioAuth, `/contacts/${encodeURIComponent(String(contact_id))}`, 'DELETE')
    return { success: true, deleted: contact_id }
  },
})

const listTicketsAction = createAction({
  name: 'list_tickets',
  displayName: 'List Tickets',
  description: 'List Tidio tickets without message bodies.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, '/tickets', 'GET', undefined, { cursor })
  },
})

const getTicketAction = createAction({
  name: 'get_ticket',
  displayName: 'Get Ticket',
  description: 'Get Tidio ticket details including messages.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
  },
  async run(context) {
    const { ticket_id } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, `/tickets/${ticket_id}`)
  },
})

const createTicketAsContactAction = createAction({
  name: 'create_ticket_as_contact',
  displayName: 'Create Ticket As Contact',
  description: 'Create a Tidio ticket on behalf of a contact.',
  requireAuth: true,
  props: {
    contact_email: Property.ShortText({ displayName: 'Contact Email', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    message_content: Property.LongText({ displayName: 'Message Content', required: true }),
    assigned_department_id: Property.ShortText({ displayName: 'Assigned Department ID', required: false }),
    custom_channel_id: Property.ShortText({ displayName: 'Custom Channel ID', required: false }),
    tag_ids: Property.Array({ displayName: 'Tag IDs', required: false }),
    custom_fields: Property.Json({ displayName: 'Custom Fields', description: 'Array of { id, value } custom field entries.', required: false }),
  },
  async run(context) {
    const { contact_email, subject, message_content, assigned_department_id, custom_channel_id, tag_ids, custom_fields } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, '/tickets/as-contact', 'POST', compactObject({
      contact_email,
      subject,
      message_content,
      assigned_department_id,
      custom_channel_id,
      tag_ids: arrayValue(tag_ids),
      custom_fields: arrayValue(custom_fields),
    }))
  },
})

const updateTicketAction = createAction({
  name: 'update_ticket',
  displayName: 'Update Ticket',
  description: 'Update a Tidio ticket status, priority, assignment, tags, or custom fields.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Open', value: 'open' },
        { label: 'Pending', value: 'pending' },
        { label: 'Solved', value: 'solved' },
      ] },
    }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [
        { label: 'Low', value: 'low' },
        { label: 'Normal', value: 'normal' },
        { label: 'Urgent', value: 'urgent' },
      ] },
    }),
    assigned_operator_id: Property.ShortText({ displayName: 'Assigned Operator ID', required: false }),
    assigned_department_id: Property.ShortText({ displayName: 'Assigned Department ID', required: false }),
    tag_ids: Property.Array({ displayName: 'Tag IDs', description: 'Replaces the full ticket tag set when supplied.', required: false }),
    custom_fields: Property.Json({ displayName: 'Custom Fields', description: 'Array of { id, value } custom field entries.', required: false }),
  },
  async run(context) {
    const { ticket_id, status, priority, assigned_operator_id, assigned_department_id, tag_ids, custom_fields } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, `/tickets/${ticket_id}`, 'PATCH', compactObject({
      status,
      priority,
      assigned_operator: assigned_operator_id ? { id: assigned_operator_id } : undefined,
      assigned_department: assigned_department_id ? { id: assigned_department_id } : undefined,
      tag_ids: arrayValue(tag_ids),
      custom_fields: arrayValue(custom_fields),
    }))
  },
})

const replyToTicketAction = createAction({
  name: 'reply_to_ticket',
  displayName: 'Reply To Ticket',
  description: 'Reply to a Tidio ticket as an operator or contact.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    author_type: Property.StaticDropdown({
      displayName: 'Author Type',
      required: true,
      defaultValue: 'operator',
      options: { options: [
        { label: 'Operator', value: 'operator' },
        { label: 'Contact', value: 'contact' },
      ] },
    }),
    content: Property.LongText({ displayName: 'Content', required: true }),
    operator_id: Property.ShortText({ displayName: 'Operator ID', required: false }),
    message_type: Property.StaticDropdown({
      displayName: 'Message Type',
      required: false,
      defaultValue: 'public',
      options: { options: [
        { label: 'Public', value: 'public' },
        { label: 'Internal', value: 'internal' },
      ] },
    }),
  },
  async run(context) {
    const { ticket_id, author_type, content, operator_id, message_type } = context.propsValue as any
    return tidioRequest(context.auth as unknown as TidioAuth, `/tickets/${ticket_id}/reply`, 'POST', compactObject({
      author_type,
      content,
      operator_id,
      message_type,
    }))
  },
})

const deleteTicketAction = createAction({
  name: 'delete_ticket',
  displayName: 'Delete Ticket',
  description: 'Permanently delete a Tidio ticket by exact ticket ID.',
  requireAuth: true,
  props: {
    ticket_id: Property.Number({ displayName: 'Ticket ID', required: true }),
    confirm: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the ticket ID, for example: DELETE 10000.', required: true }),
  },
  async run(context) {
    const { ticket_id, confirm } = context.propsValue as any
    const expected = `DELETE ${ticket_id}`
    if (confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    await tidioRequest(context.auth as unknown as TidioAuth, `/tickets/${ticket_id}`, 'DELETE')
    return { success: true, deleted: ticket_id }
  },
})

const listOperatorsAction = createAction({
  name: 'list_operators',
  displayName: 'List Operators',
  description: 'List Tidio operators.',
  requireAuth: true,
  props: {},
  async run(context) {
    return tidioRequest(context.auth as unknown as TidioAuth, '/operators')
  },
})

const listDepartmentsAction = createAction({
  name: 'list_departments',
  displayName: 'List Departments',
  description: 'List Tidio departments.',
  requireAuth: true,
  props: {},
  async run(context) {
    return tidioRequest(context.auth as unknown as TidioAuth, '/departments')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a Tidio OpenAPI request with the configured credentials.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path beginning with /, for example /tickets.', required: true }),
    query_params: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, query_params, body } = context.propsValue as any
    if (!String(path).startsWith('/') || String(path).includes('://')) {
      throw new Error('Path must be a relative Tidio OpenAPI path such as /tickets')
    }
    return tidioRequest(context.auth as unknown as TidioAuth, String(path), method, jsonObject(body), jsonObject(query_params))
  },
})

export const tidio = createPiece({
  displayName: 'Tidio',
  description: 'Tidio contacts, tickets, operators, and customer communication workflows',
  logoUrl: 'https://weavz.io/integrations/tidio.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Tidio OpenAPI Credentials',
    description: 'Tidio OpenAPI client ID and client secret from Developer > OpenAPI.',
    required: true,
    props: {
      openapiClientId: Property.ShortText({
        displayName: 'OpenAPI Client ID',
        description: 'Value prefixed with ci_ from Tidio Developer > OpenAPI.',
        required: true,
      }),
      openapiClientSecret: PieceAuth.SecretText({
        displayName: 'OpenAPI Client Secret',
        description: 'Value prefixed with cs_ from Tidio Developer > OpenAPI.',
        required: true,
      }),
    },
  }),
  actions: [
    getProjectAction,
    listContactsAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    listTicketsAction,
    getTicketAction,
    createTicketAsContactAction,
    updateTicketAction,
    replyToTicketAction,
    deleteTicketAction,
    listOperatorsAction,
    listDepartmentsAction,
    customApiCallAction,
  ],
  triggers: [],
})
