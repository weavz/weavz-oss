import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.wodify.com/v1'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'
const DELETE_CONFIRMATION = 'DELETE'

function cleanBody(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function appendQuery(path: string, query: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${path}?${queryString}` : path
}

async function wodifyRequest(apiKey: string, path: string, method: HttpMethod = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Wodify API error (${response.status}): ${text || response.statusText}`)
  return data
}

function itemsFromResponse(response: unknown): unknown[] {
  if (Array.isArray(response)) return response
  if (!response || typeof response !== 'object') return []
  const data = response as Record<string, unknown>
  for (const key of ['data', 'items', 'results', 'records', 'clients', 'leads', 'memberships', 'classes', 'reservations', 'sign_ins', 'invoices']) {
    const value = data[key]
    if (Array.isArray(value)) return value
  }
  return []
}

function latestTimestamp(records: unknown[], fallback: string): string {
  let latest = fallback
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const value = record as Record<string, unknown>
    const candidate = value.updated_on_datetime ?? value.updated_on ?? value.created_on_datetime ?? value.created_on
    if (typeof candidate === 'string' && candidate > latest) latest = candidate
  }
  return latest
}

function searchAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      q: Property.ShortText({ displayName: 'Search Query', description: "Wodify search query, for example email|contains|'example.com'.", required: true }),
      sort: Property.ShortText({ displayName: 'Sort', description: 'Sort field, for example desc_updated_on.', required: false }),
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      page_size: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 100 }),
    },
    async run(context) {
      const props = context.propsValue as unknown as { q: string; sort?: string; page?: number; page_size?: number }
      return wodifyRequest(context.auth as unknown as string, appendQuery(path, props))
    },
  })
}

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create a Wodify lead.',
  requireAuth: true,
  props: {
    first_name: Property.ShortText({ displayName: 'First Name', required: true }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    location_id: Property.Number({ displayName: 'Location ID', required: false }),
    lead_source_id: Property.Number({ displayName: 'Lead Source ID', required: false }),
    lead_status_id: Property.Number({ displayName: 'Lead Status ID', required: false }),
    lead_owner_id: Property.Number({ displayName: 'Lead Owner ID', required: false }),
    customFields: Property.Json({ displayName: 'Additional Fields', description: 'Additional Wodify lead fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const { customFields, ...lead } = props
    return wodifyRequest(context.auth as unknown as string, '/leads', 'POST', cleanBody({ ...(customFields as Record<string, unknown> | undefined), ...lead }))
  },
})

const updateLeadAction = createAction({
  name: 'update_lead',
  displayName: 'Update Lead',
  description: 'Update a Wodify lead. Omitted fields are ignored.',
  requireAuth: true,
  props: {
    leadId: Property.Number({ displayName: 'Lead ID', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    lead_status_id: Property.Number({ displayName: 'Lead Status ID', required: false }),
    lead_owner_id: Property.Number({ displayName: 'Lead Owner ID', required: false }),
    customFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { leadId, customFields, ...lead } = context.propsValue as Record<string, unknown>
    return wodifyRequest(context.auth as unknown as string, `/leads/${encodeURIComponent(String(leadId))}`, 'PUT', cleanBody({ ...(customFields as Record<string, unknown> | undefined), ...lead }))
  },
})

const convertLeadToClientAction = createAction({
  name: 'convert_lead_to_client',
  displayName: 'Convert Lead To Client',
  description: 'Convert a Wodify lead into a client.',
  requireAuth: true,
  props: {
    leadId: Property.Number({ displayName: 'Lead ID', required: true }),
    clientFields: Property.Json({ displayName: 'Client Fields', description: 'Optional fields to apply during conversion.', required: false }),
  },
  async run(context) {
    const { leadId, clientFields } = context.propsValue as unknown as { leadId: number; clientFields?: Record<string, unknown> }
    return wodifyRequest(context.auth as unknown as string, `/leads/${encodeURIComponent(String(leadId))}/convert`, 'POST', clientFields)
  },
})

const deleteLeadAction = createAction({
  name: 'delete_lead',
  displayName: 'Delete Lead',
  description: 'Delete a Wodify lead by ID.',
  requireAuth: true,
  props: {
    leadId: Property.Number({ displayName: 'Lead ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to delete the lead.`, required: true }),
  },
  async run(context) {
    const { leadId, confirmation } = context.propsValue as unknown as { leadId: number; confirmation: string }
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this Wodify lead.`)
    return wodifyRequest(context.auth as unknown as string, `/leads/${encodeURIComponent(String(leadId))}`, 'DELETE')
  },
})

function tagsAction(name: string, displayName: string, description: string, objectType: 'leads' | 'clients', method: 'PUT' | 'DELETE') {
  const idProp = objectType === 'leads' ? 'leadId' : 'clientId'
  const idLabel = objectType === 'leads' ? 'Lead ID' : 'Client ID'
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      [idProp]: Property.Number({ displayName: idLabel, required: true }),
      tags: Property.Json({ displayName: 'Tags', description: 'Wodify tag request body.', required: true }),
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      return wodifyRequest(context.auth as unknown as string, `/${objectType}/${encodeURIComponent(String(props[idProp]))}/tags`, method, props.tags as Record<string, unknown>)
    },
  })
}

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a Wodify client.',
  requireAuth: true,
  props: {
    first_name: Property.ShortText({ displayName: 'First Name', required: true }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    location_id: Property.Number({ displayName: 'Location ID', required: false }),
    client_status_id: Property.Number({ displayName: 'Client Status ID', required: false }),
    customFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { customFields, ...client } = context.propsValue as Record<string, unknown>
    return wodifyRequest(context.auth as unknown as string, '/clients', 'POST', cleanBody({ ...(customFields as Record<string, unknown> | undefined), ...client }))
  },
})

const updateClientAction = createAction({
  name: 'update_client',
  displayName: 'Update Client',
  description: 'Update a Wodify client. Omitted fields are ignored.',
  requireAuth: true,
  props: {
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
    first_name: Property.ShortText({ displayName: 'First Name', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    client_status_id: Property.Number({ displayName: 'Client Status ID', required: false }),
    customFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { clientId, customFields, ...client } = context.propsValue as Record<string, unknown>
    return wodifyRequest(context.auth as unknown as string, `/clients/${encodeURIComponent(String(clientId))}`, 'PUT', cleanBody({ ...(customFields as Record<string, unknown> | undefined), ...client }))
  },
})

const changeClientStatusAction = createAction({
  name: 'change_client_status',
  displayName: 'Change Client Status',
  description: 'Suspend, deactivate, reactivate, or reinstate a Wodify client.',
  requireAuth: true,
  props: {
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
    statusAction: Property.StaticDropdown({
      displayName: 'Status Action',
      required: true,
      options: { options: [
        { label: 'Suspend', value: 'suspend' },
        { label: 'Deactivate', value: 'deactivate' },
        { label: 'Reactivate', value: 'reactivate' },
        { label: 'Reinstate', value: 'reinstate' },
      ] },
    }),
  },
  async run(context) {
    const { clientId, statusAction } = context.propsValue as unknown as { clientId: number; statusAction: string }
    return wodifyRequest(context.auth as unknown as string, `/clients/${encodeURIComponent(String(clientId))}/${statusAction}`, 'PUT')
  },
})

const createMembershipAction = createAction({
  name: 'create_membership',
  displayName: 'Create Membership',
  description: 'Create a membership for a client from a Wodify membership template.',
  requireAuth: true,
  props: {
    client_id: Property.Number({ displayName: 'Client ID', required: true }),
    membership_template_id: Property.Number({ displayName: 'Membership Template ID', required: true }),
    location_of_sale_id: Property.Number({ displayName: 'Location Of Sale ID', required: false }),
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    payment_plan: Property.Json({ displayName: 'Payment Plan', description: 'Wodify payment_plan object.', required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { additionalFields, ...membership } = context.propsValue as Record<string, unknown>
    return wodifyRequest(context.auth as unknown as string, '/memberships', 'POST', cleanBody({ ...(additionalFields as Record<string, unknown> | undefined), ...membership }))
  },
})

const updateMembershipAction = createAction({
  name: 'update_membership',
  displayName: 'Update Membership',
  description: 'Update a Wodify client membership. Omitted fields are ignored by Wodify.',
  requireAuth: true,
  props: {
    membershipId: Property.Number({ displayName: 'Membership ID', required: true }),
    membership: Property.Json({ displayName: 'Membership Fields', description: 'Wodify membership update request body.', required: true }),
  },
  async run(context) {
    const { membershipId, membership } = context.propsValue as unknown as { membershipId: number; membership: Record<string, unknown> }
    return wodifyRequest(context.auth as unknown as string, `/memberships/${encodeURIComponent(String(membershipId))}`, 'PUT', membership)
  },
})

const deleteMembershipAction = createAction({
  name: 'delete_membership',
  displayName: 'Delete Membership',
  description: 'Delete a Wodify client membership by ID.',
  requireAuth: true,
  props: {
    membershipId: Property.Number({ displayName: 'Membership ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to delete the membership.`, required: true }),
  },
  async run(context) {
    const { membershipId, confirmation } = context.propsValue as unknown as { membershipId: number; confirmation: string }
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this Wodify membership.`)
    return wodifyRequest(context.auth as unknown as string, `/memberships/${encodeURIComponent(String(membershipId))}`, 'DELETE')
  },
})

const membershipStatusAction = createAction({
  name: 'change_membership_status',
  displayName: 'Change Membership Status',
  description: 'Deactivate, stop auto-renew, resume auto-renew, or generate the next Wodify membership.',
  requireAuth: true,
  props: {
    membershipId: Property.Number({ displayName: 'Membership ID', required: true }),
    statusAction: Property.StaticDropdown({
      displayName: 'Status Action',
      required: true,
      options: { options: [
        { label: 'Deactivate', value: 'deactivate' },
        { label: 'Stop Auto-renew', value: 'stop-auto-renew' },
        { label: 'Resume Auto-renew', value: 'resume-auto-renew' },
        { label: 'Generate Next Membership', value: 'generate-next-membership' },
      ] },
    }),
  },
  async run(context) {
    const { membershipId, statusAction } = context.propsValue as unknown as { membershipId: number; statusAction: string }
    return wodifyRequest(context.auth as unknown as string, `/memberships/${encodeURIComponent(String(membershipId))}/${statusAction}`, statusAction === 'generate-next-membership' ? 'POST' : 'PUT')
  },
})

const scheduleMembershipDeactivationAction = createAction({
  name: 'schedule_membership_deactivation',
  displayName: 'Schedule Membership Deactivation',
  description: 'Schedule a future deactivation date for a Wodify membership.',
  requireAuth: true,
  props: {
    membershipId: Property.Number({ displayName: 'Membership ID', required: true }),
    deactivation_date: Property.ShortText({ displayName: 'Deactivation Date', description: 'YYYY-MM-DD.', required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { membershipId, additionalFields, ...body } = context.propsValue as Record<string, unknown>
    return wodifyRequest(context.auth as unknown as string, `/memberships/${encodeURIComponent(String(membershipId))}/schedule-deactivation`, 'PUT', cleanBody({ ...(additionalFields as Record<string, unknown> | undefined), ...body }))
  },
})

const unscheduleMembershipDeactivationAction = createAction({
  name: 'unschedule_membership_deactivation',
  displayName: 'Unschedule Membership Deactivation',
  description: 'Remove a scheduled deactivation from a Wodify membership.',
  requireAuth: true,
  props: {
    membershipId: Property.Number({ displayName: 'Membership ID', required: true }),
  },
  async run(context) {
    const { membershipId } = context.propsValue as unknown as { membershipId: number }
    return wodifyRequest(context.auth as unknown as string, `/memberships/${encodeURIComponent(String(membershipId))}/unschedule-deactivation`, 'PUT')
  },
})

const createMembershipHoldAction = createAction({
  name: 'create_membership_hold',
  displayName: 'Create Membership Hold',
  description: 'Create a hold on a Wodify membership.',
  requireAuth: true,
  props: {
    membershipId: Property.Number({ displayName: 'Membership ID', required: true }),
    start_date: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    end_date: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    hold_reason_id: Property.Number({ displayName: 'Hold Reason ID', required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { membershipId, additionalFields, ...body } = context.propsValue as Record<string, unknown>
    return wodifyRequest(context.auth as unknown as string, `/memberships/${encodeURIComponent(String(membershipId))}/holds`, 'POST', cleanBody({ ...(additionalFields as Record<string, unknown> | undefined), ...body }))
  },
})

const updateMembershipHoldAction = createAction({
  name: 'update_membership_hold',
  displayName: 'Update Membership Hold',
  description: 'Update a hold on a Wodify membership.',
  requireAuth: true,
  props: {
    membershipId: Property.Number({ displayName: 'Membership ID', required: true }),
    holdId: Property.Number({ displayName: 'Hold ID', required: true }),
    hold: Property.Json({ displayName: 'Hold Fields', description: 'Wodify membership hold update request body.', required: true }),
  },
  async run(context) {
    const { membershipId, holdId, hold } = context.propsValue as unknown as { membershipId: number; holdId: number; hold: Record<string, unknown> }
    return wodifyRequest(context.auth as unknown as string, `/memberships/${encodeURIComponent(String(membershipId))}/holds/${encodeURIComponent(String(holdId))}`, 'PUT', hold)
  },
})

const deleteMembershipHoldAction = createAction({
  name: 'delete_membership_hold',
  displayName: 'Delete Membership Hold',
  description: 'Delete a hold from a Wodify membership.',
  requireAuth: true,
  props: {
    membershipId: Property.Number({ displayName: 'Membership ID', required: true }),
    holdId: Property.Number({ displayName: 'Hold ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to delete the hold.`, required: true }),
  },
  async run(context) {
    const { membershipId, holdId, confirmation } = context.propsValue as unknown as { membershipId: number; holdId: number; confirmation: string }
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this Wodify membership hold.`)
    return wodifyRequest(context.auth as unknown as string, `/memberships/${encodeURIComponent(String(membershipId))}/holds/${encodeURIComponent(String(holdId))}`, 'DELETE')
  },
})

const listClassesAction = createAction({
  name: 'list_classes',
  displayName: 'List Classes',
  description: 'List Wodify classes.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
  },
  async run(context) {
    return wodifyRequest(context.auth as unknown as string, appendQuery('/classes', context.propsValue as Record<string, unknown>))
  },
})

const reserveClassAction = createAction({
  name: 'reserve_class_for_client',
  displayName: 'Reserve Class For Client',
  description: 'Create a class reservation for a Wodify client.',
  requireAuth: true,
  props: {
    classId: Property.Number({ displayName: 'Class ID', required: true }),
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { classId, clientId } = context.propsValue as unknown as { classId: number; clientId: number }
    return wodifyRequest(context.auth as unknown as string, `/classes/${encodeURIComponent(String(classId))}/clients/${encodeURIComponent(String(clientId))}/reserve`, 'POST')
  },
})

const cancelClassReservationAction = createAction({
  name: 'cancel_class_reservation',
  displayName: 'Cancel Class Reservation',
  description: 'Cancel a class reservation for a Wodify client.',
  requireAuth: true,
  props: {
    classId: Property.Number({ displayName: 'Class ID', required: true }),
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { classId, clientId } = context.propsValue as unknown as { classId: number; clientId: number }
    return wodifyRequest(context.auth as unknown as string, `/classes/${encodeURIComponent(String(classId))}/clients/${encodeURIComponent(String(clientId))}/cancel-reservation`, 'PUT')
  },
})

const signClientIntoClassAction = createAction({
  name: 'sign_client_into_class',
  displayName: 'Sign Client Into Class',
  description: 'Sign a Wodify client into a class.',
  requireAuth: true,
  props: {
    classId: Property.Number({ displayName: 'Class ID', required: true }),
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { classId, clientId } = context.propsValue as unknown as { classId: number; clientId: number }
    return wodifyRequest(context.auth as unknown as string, `/classes/${encodeURIComponent(String(classId))}/clients/${encodeURIComponent(String(clientId))}/sign-in`, 'POST')
  },
})

const listEmployeesAction = createAction({
  name: 'list_employees',
  displayName: 'List Employees',
  description: 'List Wodify employees.',
  requireAuth: true,
  props: {},
  async run(context) {
    return wodifyRequest(context.auth as unknown as string, '/customers/employees')
  },
})

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List Wodify locations.',
  requireAuth: true,
  props: {},
  async run(context) {
    return wodifyRequest(context.auth as unknown as string, '/customers/locations')
  },
})

const sendClientSmsAction = createAction({
  name: 'send_client_sms',
  displayName: 'Send Client SMS',
  description: 'Send an SMS message to a Wodify client.',
  requireAuth: true,
  props: {
    send_from_group_phone_number_id: Property.Number({ displayName: 'From Group Phone Number ID', required: true }),
    send_to_client_id: Property.Number({ displayName: 'Client ID', required: true }),
    body: Property.LongText({ displayName: 'Message', required: true }),
  },
  async run(context) {
    return wodifyRequest(context.auth as unknown as string, '/communications/send_sms/client', 'POST', context.propsValue as Record<string, unknown>)
  },
})

const listGroupPhoneNumbersAction = createAction({
  name: 'list_group_phone_numbers',
  displayName: 'List Group Phone Numbers',
  description: 'List Wodify group phone numbers available for SMS sending.',
  requireAuth: true,
  props: {},
  async run(context) {
    return wodifyRequest(context.auth as unknown as string, '/communications/group_phone_numbers')
  },
})

const sendClientEmailAction = createAction({
  name: 'send_client_email',
  displayName: 'Send Client Email',
  description: 'Send an email through Wodify communications.',
  requireAuth: true,
  props: {
    from_email: Property.ShortText({ displayName: 'From Email', required: true }),
    to_email: Property.ShortText({ displayName: 'To Email', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    cc: Property.Json({ displayName: 'CC', description: 'Optional array of CC email addresses.', required: false }),
    bcc: Property.Json({ displayName: 'BCC', description: 'Optional array of BCC email addresses.', required: false }),
    attachments: Property.Json({ displayName: 'Attachments', description: 'Optional Wodify email attachments array.', required: false }),
  },
  async run(context) {
    return wodifyRequest(context.auth as unknown as string, '/communications/emails', 'POST', cleanBody(context.propsValue as Record<string, unknown>))
  },
})

const sendClientInAppChatAction = createAction({
  name: 'send_client_in_app_chat',
  displayName: 'Send Client In-App Chat',
  description: 'Send an in-app chat message to a Wodify client.',
  requireAuth: true,
  props: {
    send_from: Property.Json({ displayName: 'Send From', description: 'Wodify sender object.', required: true }),
    send_to: Property.Json({ displayName: 'Send To', description: 'Array of Wodify client recipient objects.', required: true }),
    chat_body: Property.LongText({ displayName: 'Chat Body', required: true }),
    chat_name: Property.ShortText({ displayName: 'Chat Name', required: false }),
  },
  async run(context) {
    return wodifyRequest(context.auth as unknown as string, '/communications/send_inappchat/client', 'POST', cleanBody(context.propsValue as Record<string, unknown>))
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Wodify task.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    due_date: Property.ShortText({ displayName: 'Due Date', description: 'YYYY-MM-DD.', required: false }),
    assigned_to_id: Property.Number({ displayName: 'Assigned To ID', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const { additionalFields, ...task } = context.propsValue as Record<string, unknown>
    return wodifyRequest(context.auth as unknown as string, '/communications/tasks', 'POST', cleanBody({ ...(additionalFields as Record<string, unknown> | undefined), ...task }))
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update a Wodify communications task.',
  requireAuth: true,
  props: {
    taskId: Property.Number({ displayName: 'Task ID', required: true }),
    task: Property.Json({ displayName: 'Task Fields', description: 'Wodify task update request body.', required: true }),
  },
  async run(context) {
    const { taskId, task } = context.propsValue as unknown as { taskId: number; task: Record<string, unknown> }
    return wodifyRequest(context.auth as unknown as string, `/communications/tasks/${encodeURIComponent(String(taskId))}`, 'PUT', task)
  },
})

const deleteTaskAction = createAction({
  name: 'delete_task',
  displayName: 'Delete Task',
  description: 'Delete a Wodify communications task.',
  requireAuth: true,
  props: {
    taskId: Property.Number({ displayName: 'Task ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${DELETE_CONFIRMATION} to delete the task.`, required: true }),
  },
  async run(context) {
    const { taskId, confirmation } = context.propsValue as unknown as { taskId: number; confirmation: string }
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to delete this Wodify task.`)
    return wodifyRequest(context.auth as unknown as string, `/communications/tasks/${encodeURIComponent(String(taskId))}`, 'DELETE')
  },
})

const changeTaskCompletionAction = createAction({
  name: 'change_task_completion',
  displayName: 'Change Task Completion',
  description: 'Mark a Wodify task complete or incomplete.',
  requireAuth: true,
  props: {
    taskId: Property.Number({ displayName: 'Task ID', required: true }),
    completionAction: Property.StaticDropdown({
      displayName: 'Completion Action',
      required: true,
      options: { options: [
        { label: 'Mark Complete', value: 'mark-complete' },
        { label: 'Mark Incomplete', value: 'mark-incomplete' },
      ] },
    }),
  },
  async run(context) {
    const { taskId, completionAction } = context.propsValue as unknown as { taskId: number; completionAction: string }
    return wodifyRequest(context.auth as unknown as string, `/communications/tasks/${encodeURIComponent(String(taskId))}/${completionAction}`, 'PUT')
  },
})

function pollingTrigger(name: string, displayName: string, description: string, path: string, timestampField: string, sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      await context.store.put('lastPollIso', new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete('lastPollIso')
    },
    async run(context) {
      const lastPollIso = ((await context.store.get('lastPollIso')) as string | null) ?? new Date().toISOString()
      const query = `${timestampField}|gte|${lastPollIso}`
      const response = await wodifyRequest(context.auth as unknown as string, appendQuery(path, { q: query, sort: `desc_${timestampField}`, page: 1, page_size: 100 }))
      const records = itemsFromResponse(response)
      await context.store.put('lastPollIso', latestTimestamp(records, new Date().toISOString()))
      return records
    },
  })
}

export const wodify = createPiece({
  displayName: 'Wodify',
  description: 'Gym and studio management for leads, clients, memberships, classes, reservations, and communications.',
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Wodify API key from Digital Presence > Web Integrations > API Keys.',
    required: true,
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: 'https://weavz.io/integrations/wodify.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    createLeadAction,
    searchAction('search_leads', 'Search Leads', 'Search Wodify leads.', '/leads/search'),
    updateLeadAction,
    tagsAction('add_lead_tags', 'Add Lead Tags', 'Add tags to a Wodify lead.', 'leads', 'PUT'),
    tagsAction('delete_lead_tags', 'Delete Lead Tags', 'Remove tags from a Wodify lead.', 'leads', 'DELETE'),
    convertLeadToClientAction,
    deleteLeadAction,
    createClientAction,
    searchAction('search_clients', 'Search Clients', 'Search Wodify clients.', '/clients/search'),
    updateClientAction,
    tagsAction('add_client_tags', 'Add Client Tags', 'Add tags to a Wodify client.', 'clients', 'PUT'),
    tagsAction('delete_client_tags', 'Delete Client Tags', 'Remove tags from a Wodify client.', 'clients', 'DELETE'),
    changeClientStatusAction,
    createMembershipAction,
    searchAction('search_memberships', 'Search Memberships', 'Search Wodify memberships.', '/memberships/search'),
    updateMembershipAction,
    membershipStatusAction,
    scheduleMembershipDeactivationAction,
    unscheduleMembershipDeactivationAction,
    createMembershipHoldAction,
    updateMembershipHoldAction,
    deleteMembershipHoldAction,
    deleteMembershipAction,
    listClassesAction,
    searchAction('search_classes', 'Search Classes', 'Search Wodify classes.', '/classes/search'),
    reserveClassAction,
    cancelClassReservationAction,
    signClientIntoClassAction,
    searchAction('search_client_reservations', 'Search Client Reservations', 'Search Wodify client class reservations.', '/classes/reservations/clients/search'),
    searchAction('search_client_sign_ins', 'Search Client Sign-ins', 'Search Wodify client class sign-ins.', '/classes/sign-ins/clients/search'),
    searchAction('search_invoices', 'Search Invoices', 'Search Wodify invoices.', '/financials/invoices/search'),
    listEmployeesAction,
    listLocationsAction,
    listGroupPhoneNumbersAction,
    sendClientSmsAction,
    sendClientEmailAction,
    sendClientInAppChatAction,
    createTaskAction,
    updateTaskAction,
    changeTaskCompletionAction,
    deleteTaskAction,
  ],
  triggers: [
    pollingTrigger('new_or_updated_lead', 'New Or Updated Lead', 'Triggers when Wodify leads are created or updated.', '/leads/search', 'updated_on', { id: 123, email: 'lead@example.com', updated_on: '2026-06-21T12:00:00Z' }),
    pollingTrigger('new_or_updated_client', 'New Or Updated Client', 'Triggers when Wodify clients are created or updated.', '/clients/search', 'updated_on', { id: 456, email: 'client@example.com', updated_on: '2026-06-21T12:00:00Z' }),
    pollingTrigger('new_client_reservation', 'New Client Reservation', 'Triggers when Wodify client class reservations are created.', '/classes/reservations/clients/search', 'created_on', { reservation_id: 789, client_id: 456, class_id: 123 }),
    pollingTrigger('new_client_sign_in', 'New Client Sign-in', 'Triggers when Wodify client class sign-ins are created.', '/classes/sign-ins/clients/search', 'created_on', { id: 987, client_id: 456, class_id: 123 }),
  ],
})
