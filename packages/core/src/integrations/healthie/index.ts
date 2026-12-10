import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HealthieAuth = {
  apiKey: string
  authorizationShard?: string
  apiVersion?: string
}

const GRAPHQL_URL = 'https://api.gethealthie.com/graphql'
const DEFAULT_API_VERSION = '2026-01-01'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown, fieldName: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${fieldName} must be valid JSON.`)
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${fieldName} must be a JSON object.`)
}

function getAuth(auth: unknown): HealthieAuth {
  const props = customAuthProps<HealthieAuth>(auth, 'Healthie authentication')
  if (!props.apiKey) throw new Error('Healthie API key is required.')
  return props
}

function compact(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function csvList(value: unknown): string[] | undefined {
  if (!hasValue(value)) return undefined
  return String(value).split(/[\n,]/).map(item => item.trim()).filter(Boolean)
}

function responseFields(includeSensitive?: boolean): string {
  const base = `
    id
    first_name
    last_name
    email
    active
    archived_at
    created_at
    updated_at
  `
  return includeSensitive ? `${base}
    dob
    phone_number
    additional_record_identifier
    metadata
  ` : base
}

const appointmentFields = `
  id
  user_id
  provider_name
  provider { id first_name last_name email }
  appointment_type_id
  appointment_location_id
  contact_type
  date
  start
  end
  pm_status
  confirmed
  cancellation_reason
  created_at
  updated_at
`

const taskFields = `
  id
  content
  client_id
  user_id
  complete
  completed_at
  due_date
  priority
  hidden
  created_at
  updated_at
`

async function healthieGraphql(auth: HealthieAuth, query: string, variables?: JsonObject) {
  const headers: Record<string, string> = {
    Authorization: `Basic ${auth.apiKey.trim().replace(/^Basic\s+/i, '')}`,
    AuthorizationSource: 'API',
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Healthie-Version': auth.apiVersion || DEFAULT_API_VERSION,
  }
  if (auth.authorizationShard) headers.AuthorizationShard = auth.authorizationShard
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables: variables ?? {} }),
  })
  const text = await response.text()
  const body = text ? JSON.parse(text) : {}
  if (!response.ok || body.errors?.length) {
    throw new Error(`Healthie GraphQL error (${response.status}): ${text || response.statusText}`)
  }
  return body
}

function contextAuth(context: { auth: unknown }): HealthieAuth {
  return getAuth(context.auth)
}

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'Search Healthie clients with bounded pagination and narrow default fields.',
  requireAuth: true,
  props: {
    keywords: Property.ShortText({ displayName: 'Keywords', description: 'Search by name, email, DOB, record identifier, or other indexed fields.', required: false }),
    activeStatus: Property.StaticDropdown({
      displayName: 'Active Status',
      required: false,
      options: { options: [{ label: 'Active', value: 'active' }, { label: 'Archived', value: 'archived' }] },
    }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: false }),
    groupId: Property.ShortText({ displayName: 'Group ID', required: false }),
    tagIds: Property.LongText({ displayName: 'Tag IDs', description: 'Comma- or newline-separated Healthie tag IDs.', required: false }),
    includeSensitiveFields: Property.Checkbox({ displayName: 'Include Sensitive Fields', required: false, defaultValue: false }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      keywords?: string
      activeStatus?: string
      providerId?: string
      groupId?: string
      tagIds?: string
      includeSensitiveFields?: boolean
      offset?: number
      pageSize?: number
      after?: string
    }
    return healthieGraphql(contextAuth(context), `query ListClients($keywords: String, $active_status: String, $provider_id: String, $group_id: String, $tag_ids: [ID], $offset: Int, $page_size: Int, $should_paginate: Boolean, $after: Cursor) {
      users(keywords: $keywords, active_status: $active_status, provider_id: $provider_id, group_id: $group_id, tag_ids: $tag_ids, show_all_by_default: false, offset: $offset, page_size: $page_size, should_paginate: $should_paginate, after: $after) {
        ${responseFields(props.includeSensitiveFields)}
        cursor
      }
    }`, compact({
      keywords: props.keywords,
      active_status: props.activeStatus,
      provider_id: props.providerId,
      group_id: props.groupId,
      tag_ids: csvList(props.tagIds),
      offset: Math.max(0, Number(props.offset ?? 0)),
      page_size: Math.min(Math.max(Number(props.pageSize ?? 25), 1), 100),
      should_paginate: true,
      after: props.after,
    }))
  },
})

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get one Healthie client by ID.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    includeSensitiveFields: Property.Checkbox({ displayName: 'Include Sensitive Fields', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId: string; includeSensitiveFields?: boolean }
    return healthieGraphql(contextAuth(context), `query GetClient($id: ID) {
      users(id: $id, from_superadmin: false, show_all_by_default: false, page_size: 1, should_paginate: true) {
        ${responseFields(props.includeSensitiveFields)}
      }
    }`, { id: props.clientId })
  },
})

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a Healthie client using the official createClient mutation.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    additionalInput: Property.Json({ displayName: 'Additional CreateClientInput Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      firstName: string
      lastName: string
      email: string
      phoneNumber?: string
      dateOfBirth?: string
      additionalInput?: unknown
    }
    return healthieGraphql(contextAuth(context), `mutation CreateClient($input: createClientInput!) {
      createClient(input: $input) {
        user { ${responseFields(true)} }
        messages { field message }
      }
    }`, {
      input: {
        first_name: props.firstName,
        last_name: props.lastName,
        email: props.email,
        phone_number: props.phoneNumber,
        dob: props.dateOfBirth,
        ...(objectValue(props.additionalInput, 'Additional CreateClientInput Fields') ?? {}),
      },
    })
  },
})

const updateClientAction = createAction({
  name: 'update_client',
  displayName: 'Update Client',
  description: 'Update a Healthie client using the official updateClient mutation.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: false }),
    additionalInput: Property.Json({ displayName: 'Additional UpdateClientInput Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      clientId: string
      firstName?: string
      lastName?: string
      email?: string
      phoneNumber?: string
      additionalInput?: unknown
    }
    return healthieGraphql(contextAuth(context), `mutation UpdateClient($input: updateClientInput!) {
      updateClient(input: $input) {
        user { ${responseFields(true)} }
        messages { field message }
      }
    }`, {
      input: compact({
        id: props.clientId,
        first_name: props.firstName,
        last_name: props.lastName,
        email: props.email,
        phone_number: props.phoneNumber,
        ...(objectValue(props.additionalInput, 'Additional UpdateClientInput Fields') ?? {}),
      }),
    })
  },
})

const archiveClientAction = createAction({
  name: 'archive_client',
  displayName: 'Archive Client',
  description: 'Archive a Healthie client via the updateClient lifecycle mutation.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    additionalInput: Property.Json({ displayName: 'Additional UpdateClientInput Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId: string; additionalInput?: unknown }
    return healthieGraphql(contextAuth(context), `mutation ArchiveClient($input: updateClientInput!) {
      updateClient(input: $input) {
        user { id active archived_at updated_at }
        messages { field message }
      }
    }`, {
      input: {
        id: props.clientId,
        active: false,
        active_status: 'archived',
        ...(objectValue(props.additionalInput, 'Additional UpdateClientInput Fields') ?? {}),
      },
    })
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List Healthie appointments with date, client, provider, status, and type filters.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    specificDay: Property.ShortText({ displayName: 'Specific Day', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: false }),
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: false }),
    status: Property.ShortText({ displayName: 'Appointment Status', required: false }),
    includeDeleted: Property.Checkbox({ displayName: 'Include Deleted', required: false, defaultValue: false }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      startDate?: string
      endDate?: string
      specificDay?: string
      clientId?: string
      providerId?: string
      appointmentTypeId?: string
      status?: string
      includeDeleted?: boolean
      offset?: number
      pageSize?: number
      after?: string
    }
    return healthieGraphql(contextAuth(context), `query ListAppointments($startDate: String, $endDate: String, $specificDay: String, $user_id: ID, $provider_id: ID, $filter_by_appointment_type_id: ID, $filter_by_appointment_status: String, $with_all_statuses: Boolean, $offset: Int, $page_size: Int, $should_paginate: Boolean, $after: Cursor) {
      appointments(startDate: $startDate, endDate: $endDate, specificDay: $specificDay, user_id: $user_id, provider_id: $provider_id, filter_by_appointment_type_id: $filter_by_appointment_type_id, filter_by_appointment_status: $filter_by_appointment_status, with_all_statuses: $with_all_statuses, offset: $offset, page_size: $page_size, should_paginate: $should_paginate, after: $after) {
        ${appointmentFields}
        cursor
      }
    }`, compact({
      startDate: props.startDate,
      endDate: props.endDate,
      specificDay: props.specificDay,
      user_id: props.clientId,
      provider_id: props.providerId,
      filter_by_appointment_type_id: props.appointmentTypeId,
      filter_by_appointment_status: props.status,
      with_all_statuses: props.includeDeleted === true ? true : undefined,
      offset: Math.max(0, Number(props.offset ?? 0)),
      page_size: Math.min(Math.max(Number(props.pageSize ?? 50), 1), 500),
      should_paginate: true,
      after: props.after,
    }))
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Get one Healthie appointment by ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    includeDeleted: Property.Checkbox({ displayName: 'Include Deleted', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string; includeDeleted?: boolean }
    return healthieGraphql(contextAuth(context), `query GetAppointment($id: ID, $include_deleted: Boolean) {
      appointment(id: $id, include_deleted: $include_deleted) {
        ${appointmentFields}
      }
    }`, { id: props.appointmentId, include_deleted: props.includeDeleted === true })
  },
})

function appointmentInput(props: JsonObject): JsonObject {
  return compact({
    id: props.appointmentId,
    user_id: props.clientId,
    provider_id: props.providerId,
    appointment_type_id: props.appointmentTypeId,
    appointment_location_id: props.appointmentLocationId,
    contact_type: props.contactType,
    start: props.start,
    end: props.end,
    date: props.date,
    notes: props.notes,
    pm_status: props.status,
    ...(objectValue(props.additionalInput, 'Additional Appointment Input Fields') ?? {}),
  })
}

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a Healthie appointment using the official createAppointment mutation.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: true }),
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: true }),
    appointmentLocationId: Property.ShortText({ displayName: 'Appointment Location ID', required: false }),
    contactType: Property.ShortText({ displayName: 'Contact Type', required: false }),
    start: Property.ShortText({ displayName: 'Start', description: 'Provider-supported date/time value.', required: true }),
    end: Property.ShortText({ displayName: 'End', description: 'Provider-supported date/time value.', required: false }),
    date: Property.ShortText({ displayName: 'Date', description: 'Provider-supported date value.', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    additionalInput: Property.Json({ displayName: 'Additional CreateAppointmentInput Fields', required: false }),
  },
  async run(context) {
    return healthieGraphql(contextAuth(context), `mutation CreateAppointment($input: createAppointmentInput!) {
      createAppointment(input: $input) {
        appointment { ${appointmentFields} }
        messages { field message }
      }
    }`, { input: appointmentInput(context.propsValue as unknown as JsonObject) })
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update, reschedule, confirm, cancel, or mark status on a Healthie appointment using updateAppointment.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: false }),
    appointmentTypeId: Property.ShortText({ displayName: 'Appointment Type ID', required: false }),
    appointmentLocationId: Property.ShortText({ displayName: 'Appointment Location ID', required: false }),
    contactType: Property.ShortText({ displayName: 'Contact Type', required: false }),
    start: Property.ShortText({ displayName: 'Start', required: false }),
    end: Property.ShortText({ displayName: 'End', required: false }),
    date: Property.ShortText({ displayName: 'Date', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Provider-supported PM status, including cancellation/no-show values when enabled in Healthie.', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    additionalInput: Property.Json({ displayName: 'Additional UpdateAppointmentInput Fields', required: false }),
  },
  async run(context) {
    return healthieGraphql(contextAuth(context), `mutation UpdateAppointment($input: updateAppointmentInput!) {
      updateAppointment(input: $input) {
        appointment { ${appointmentFields} }
        messages { field message }
      }
    }`, { input: appointmentInput(context.propsValue as unknown as JsonObject) })
  },
})

const deleteAppointmentAction = createAction({
  name: 'delete_appointment',
  displayName: 'Delete Appointment',
  description: 'Delete a Healthie appointment using the official deleteAppointment mutation.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    additionalInput: Property.Json({ displayName: 'Additional DeleteAppointmentInput Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string; additionalInput?: unknown }
    return healthieGraphql(contextAuth(context), `mutation DeleteAppointment($input: deleteAppointmentInput!) {
      deleteAppointment(input: $input) {
        appointment { id deleted_at updated_at }
        messages { field message }
      }
    }`, { input: { id: props.appointmentId, ...(objectValue(props.additionalInput, 'Additional DeleteAppointmentInput Fields') ?? {}) } })
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Healthie tasks by client, assignee, completion, and search filters.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    assigneeIds: Property.LongText({ displayName: 'Assignee IDs', required: false }),
    completedStatus: Property.ShortText({ displayName: 'Completed Status', required: false }),
    keywords: Property.ShortText({ displayName: 'Keywords', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      clientId?: string
      assigneeIds?: string
      completedStatus?: string
      keywords?: string
      offset?: number
      perPage?: number
      after?: string
    }
    return healthieGraphql(contextAuth(context), `query ListTasks($client_id: String, $assignees: [ID], $completed_status: String, $keywords: String, $offset: Int, $per_page: Int, $after: Cursor) {
      tasks(client_id: $client_id, assignees: $assignees, completed_status: $completed_status, keywords: $keywords, offset: $offset, per_page: $per_page, after: $after) {
        ${taskFields}
        cursor
      }
    }`, compact({
      client_id: props.clientId,
      assignees: csvList(props.assigneeIds),
      completed_status: props.completedStatus,
      keywords: props.keywords,
      offset: Math.max(0, Number(props.offset ?? 0)),
      per_page: Math.min(Math.max(Number(props.perPage ?? 50), 1), 100),
      after: props.after,
    }))
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Healthie task using the official createTask mutation.',
  requireAuth: true,
  props: {
    content: Property.LongText({ displayName: 'Content', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    userId: Property.ShortText({ displayName: 'Assignee User ID', required: false }),
    dueDate: Property.ShortText({ displayName: 'Due Date', required: false }),
    priority: Property.ShortText({ displayName: 'Priority', required: false }),
    additionalInput: Property.Json({ displayName: 'Additional CreateTaskInput Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { content: string; clientId?: string; userId?: string; dueDate?: string; priority?: string; additionalInput?: unknown }
    return healthieGraphql(contextAuth(context), `mutation CreateTask($input: createTaskInput!) {
      createTask(input: $input) {
        task { ${taskFields} }
        messages { field message }
      }
    }`, { input: compact({ content: props.content, client_id: props.clientId, user_id: props.userId, due_date: props.dueDate, priority: props.priority, ...(objectValue(props.additionalInput, 'Additional CreateTaskInput Fields') ?? {}) }) })
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update or complete a Healthie task using the official updateTask mutation.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    content: Property.LongText({ displayName: 'Content', required: false }),
    complete: Property.Checkbox({ displayName: 'Complete', required: false }),
    hidden: Property.Checkbox({ displayName: 'Hidden', required: false }),
    dueDate: Property.ShortText({ displayName: 'Due Date', required: false }),
    additionalInput: Property.Json({ displayName: 'Additional UpdateTaskInput Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { taskId: string; content?: string; complete?: boolean; hidden?: boolean; dueDate?: string; additionalInput?: unknown }
    return healthieGraphql(contextAuth(context), `mutation UpdateTask($input: updateTaskInput!) {
      updateTask(input: $input) {
        task { ${taskFields} }
        messages { field message }
      }
    }`, { input: compact({ id: props.taskId, content: props.content, complete: props.complete, hidden: props.hidden, due_date: props.dueDate, ...(objectValue(props.additionalInput, 'Additional UpdateTaskInput Fields') ?? {}) }) })
  },
})

const listFormAnswerGroupsAction = createAction({
  name: 'list_form_answer_groups',
  displayName: 'List Form Answer Groups',
  description: 'List Healthie filled form metadata with explicit client or date filters.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    formId: Property.ShortText({ displayName: 'Form ID', required: false }),
    createdAfter: Property.ShortText({ displayName: 'Created After', required: false }),
    createdBefore: Property.ShortText({ displayName: 'Created Before', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId?: string; formId?: string; createdAfter?: string; createdBefore?: string; offset?: number; pageSize?: number }
    return healthieGraphql(contextAuth(context), `query ListFormAnswerGroups($user_id: ID, $custom_module_form_id: ID, $created_at_start: String, $created_at_end: String, $offset: Int, $page_size: Int) {
      formAnswerGroups(user_id: $user_id, custom_module_form_id: $custom_module_form_id, created_at_start: $created_at_start, created_at_end: $created_at_end, offset: $offset, page_size: $page_size) {
        id
        user_id
        custom_module_form_id
        created_at
        updated_at
        finished
      }
    }`, compact({
      user_id: props.clientId,
      custom_module_form_id: props.formId,
      created_at_start: props.createdAfter,
      created_at_end: props.createdBefore,
      offset: Math.max(0, Number(props.offset ?? 0)),
      page_size: Math.min(Math.max(Number(props.pageSize ?? 25), 1), 100),
    }))
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Healthie webhook endpoint/subscription using official webhook input fields.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    eventTypes: Property.LongText({ displayName: 'Event Types', description: 'Comma- or newline-separated event types such as appointment.created.', required: true }),
    additionalInput: Property.Json({ displayName: 'Additional CreateWebhookInput Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { url: string; eventTypes: string; additionalInput?: unknown }
    return healthieGraphql(contextAuth(context), `mutation CreateWebhook($input: createWebhookInput!) {
      createWebhook(input: $input) {
        webhook { id url created_at updated_at }
        messages { field message }
      }
    }`, { input: { url: props.url, event_types: csvList(props.eventTypes), ...(objectValue(props.additionalInput, 'Additional CreateWebhookInput Fields') ?? {}) } })
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete or disable a Healthie webhook endpoint/subscription by ID.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    additionalInput: Property.Json({ displayName: 'Additional DeleteWebhookInput Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { webhookId: string; additionalInput?: unknown }
    return healthieGraphql(contextAuth(context), `mutation DeleteWebhook($input: deleteWebhookInput!) {
      deleteWebhook(input: $input) {
        webhook { id }
        messages { field message }
      }
    }`, { input: { id: props.webhookId, ...(objectValue(props.additionalInput, 'Additional DeleteWebhookInput Fields') ?? {}) } })
  },
})

function headerValue(headers: unknown, name: string): string | undefined {
  const record = headers && typeof headers === 'object' && !Array.isArray(headers) ? headers as Record<string, unknown> : {}
  const found = Object.entries(record).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return typeof found?.[1] === 'string' ? found[1] : undefined
}

function payloadBody(context: { payload: unknown }): JsonObject {
  const payload = context.payload as { body?: unknown } | undefined
  const body = payload?.body ?? context.payload
  return body && typeof body === 'object' && !Array.isArray(body) ? body as JsonObject : { body }
}

function rawBody(context: { payload: unknown }, body: JsonObject): string {
  const payload = context.payload as { rawBody?: unknown; raw?: unknown } | undefined
  if (typeof payload?.rawBody === 'string') return payload.rawBody
  if (typeof payload?.raw === 'string') return payload.raw
  return JSON.stringify(body)
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i += 1) result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return result === 0
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))))
}

async function verifyWebhookSignature(context: { payload: unknown }, secret: string, body: JsonObject, path?: string, query?: string): Promise<boolean | undefined> {
  const payload = context.payload as { headers?: unknown; method?: unknown; path?: unknown; query?: unknown } | undefined
  const headers = payload?.headers
  const contentDigest = headerValue(headers, 'content-digest')?.split('=').pop()
  const signature = headerValue(headers, 'signature')?.split('=').pop()
  const contentType = headerValue(headers, 'content-type') ?? 'application/json'
  const method = typeof payload?.method === 'string' ? payload.method : 'post'
  const requestPath = path || (typeof payload?.path === 'string' ? payload.path : undefined)
  const requestQuery = query ?? (typeof payload?.query === 'string' ? payload.query : '')
  if (!contentDigest || !signature || !requestPath) return undefined
  const raw = rawBody(context, body)
  const signed = `${method.toLowerCase()} ${requestPath} ${requestQuery || ''} ${contentDigest} ${contentType} ${raw.length}`
  return safeEqual(await hmacHex(secret, signed), signature)
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive Healthie webhooks after creating a webhook in Healthie. Optionally verifies the documented HMAC signature when request path data is available.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventTypes: Property.LongText({ displayName: 'Event Types', description: 'Optional comma- or newline-separated event types to allow.', required: false }),
    webhookSecret: Property.ShortText({ displayName: 'Webhook Secret', required: false }),
    webhookPath: Property.ShortText({ displayName: 'Webhook Request Path', description: 'Path portion of the Weavz webhook URL, required for signature verification when the runtime does not expose it.', required: false }),
    webhookQuery: Property.ShortText({ displayName: 'Webhook Query String', required: false }),
    requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', required: false, defaultValue: false }),
  },
  sampleData: {
    resource_id: '123',
    resource_id_type: 'Appointment',
    event_type: 'appointment.updated',
    changed_fields: ['pm_status_last_changed_by_id', 'last_updated_by_id'],
  },
  async onEnable(context) {
    await context.store.put('healthieWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('healthieWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventTypes?: string; webhookSecret?: string; webhookPath?: string; webhookQuery?: string; requireValidSignature?: boolean }
    const body = payloadBody(context)
    const eventType = String(body.event_type ?? body.event ?? '')
    const allowed = csvList(props.eventTypes)
    if (allowed?.length && !allowed.includes(eventType)) return []
    const verified = props.webhookSecret ? await verifyWebhookSignature(context, props.webhookSecret, body, props.webhookPath, props.webhookQuery) : undefined
    if (props.requireValidSignature && verified !== true) return []
    const payload = context.payload as { headers?: unknown } | undefined
    return [{
      ...body,
      _healthie_event: eventType || undefined,
      _signature_header_present: Boolean(headerValue(payload?.headers, 'signature')),
      ...(verified !== undefined ? { _signature_verified: verified } : {}),
    }]
  },
})

export const healthie = createPiece({
  displayName: 'Healthie',
  description: 'Healthie GraphQL API for client, appointment, task, form, and webhook lifecycle workflows.',
  logoUrl: 'https://weavz.io/integrations/healthie.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Healthie API Key',
    description: 'Healthie API key authentication using Authorization: Basic plus AuthorizationSource: API.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      authorizationShard: Property.ShortText({ displayName: 'Authorization Shard', description: 'Optional AuthorizationShard value for sharded Healthie accounts.', required: false }),
      apiVersion: Property.ShortText({ displayName: 'API Version', required: false, defaultValue: DEFAULT_API_VERSION }),
    },
  }),
  actions: [
    listClientsAction,
    getClientAction,
    createClientAction,
    updateClientAction,
    archiveClientAction,
    listAppointmentsAction,
    getAppointmentAction,
    createAppointmentAction,
    updateAppointmentAction,
    deleteAppointmentAction,
    listTasksAction,
    createTaskAction,
    updateTaskAction,
    listFormAnswerGroupsAction,
    createWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
