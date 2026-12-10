import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.housecallpro.com'

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

type HousecallResource = {
  singular: string
  plural: string
  path: string
  displayName: string
  listName: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
}

const resources = {
  customers: { singular: 'customer', plural: 'customers', path: '/customers', displayName: 'Customer', listName: 'Customers', canCreate: true, canUpdate: true },
  jobs: { singular: 'job', plural: 'jobs', path: '/jobs', displayName: 'Job', listName: 'Jobs', canCreate: true, canUpdate: true },
  estimates: { singular: 'estimate', plural: 'estimates', path: '/estimates', displayName: 'Estimate', listName: 'Estimates', canCreate: true, canUpdate: true },
  leads: { singular: 'lead', plural: 'leads', path: '/leads', displayName: 'Lead', listName: 'Leads', canCreate: true, canUpdate: true },
  employees: { singular: 'employee', plural: 'employees', path: '/employees', displayName: 'Employee', listName: 'Employees' },
  invoices: { singular: 'invoice', plural: 'invoices', path: '/invoices', displayName: 'Invoice', listName: 'Invoices' },
} satisfies Record<string, HousecallResource>

function parseJsonObject(value: unknown, fieldName: string): Record<string, unknown> {
  if (!value) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error(`${fieldName} must be a JSON object`)
  }
  return parsed as Record<string, unknown>
}

function appendQuery(path: string, params: Record<string, unknown>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `${path}?${query}` : path
}

async function housecallRequest(apiKey: string, path: string, method: HttpMethod = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Housecall Pro API error (${response.status}): ${text || response.statusText}`)
  return data
}

function extractRecords(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[]
  if (!result || typeof result !== 'object') return []
  const value = result as Record<string, unknown>
  for (const key of ['data', 'items', 'records', 'results', 'customers', 'jobs', 'estimates', 'leads', 'invoices']) {
    if (Array.isArray(value[key])) return value[key] as Record<string, unknown>[]
  }
  return []
}

function recordTimestamp(record: Record<string, unknown>) {
  for (const key of ['updated_at', 'updatedAt', 'created_at', 'createdAt', 'scheduled_start', 'completed_at']) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

function listResourceAction(resource: HousecallResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.listName}`,
    description: `List Housecall Pro ${resource.listName.toLowerCase()}.`,
    requireAuth: true,
    props: {
      page: Property.Number({ displayName: 'Page', required: false }),
      page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      customer_id: Property.ShortText({ displayName: 'Customer ID', required: false }),
      employee_id: Property.ShortText({ displayName: 'Employee ID', required: false }),
      scheduled_start_min: Property.ShortText({ displayName: 'Scheduled Start Min', description: 'ISO 8601 date-time where supported.', required: false }),
      scheduled_start_max: Property.ShortText({ displayName: 'Scheduled Start Max', description: 'ISO 8601 date-time where supported.', required: false }),
      updated_after: Property.ShortText({ displayName: 'Updated After', description: 'ISO 8601 date-time where supported.', required: false }),
    },
    async run(context) {
      return housecallRequest(context.auth as unknown as string, appendQuery(resource.path, context.propsValue as Record<string, unknown>))
    },
  })
}

function getResourceAction(resource: HousecallResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a Housecall Pro ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      expand: Property.ShortText({ displayName: 'Expand', description: 'Comma-separated expansion fields where supported.', required: false }),
    },
    async run(context) {
      const { id, expand } = context.propsValue as { id: string; expand?: string }
      return housecallRequest(context.auth as unknown as string, appendQuery(`${resource.path}/${id}`, { expand }))
    },
  })
}

function createResourceAction(resource: HousecallResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a Housecall Pro ${resource.displayName.toLowerCase()} using the documented request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', description: `Housecall Pro ${resource.displayName.toLowerCase()} request body.`, required: true }),
    },
    async run(context) {
      return housecallRequest(context.auth as unknown as string, resource.path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: HousecallResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a Housecall Pro ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', description: `Fields to update on the ${resource.displayName.toLowerCase()}.`, required: true }),
    },
    async run(context) {
      const { id, body } = context.propsValue as { id: string; body: unknown }
      return housecallRequest(context.auth as unknown as string, `${resource.path}/${id}`, 'PUT', parseJsonObject(body, 'Body'))
    },
  })
}

function deleteResourceAction(resource: HousecallResource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a Housecall Pro ${resource.displayName.toLowerCase()} by exact ID when the API supports deletion.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
    },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return housecallRequest(context.auth as unknown as string, `${resource.path}/${id}`, 'DELETE')
    },
  })
}

function actionsForResource(resource: HousecallResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
    ...(resource.canDelete ? [deleteResourceAction(resource)] : []),
  ]
}

function pollingTrigger(resource: HousecallResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll Housecall Pro ${resource.listName.toLowerCase()} after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      customer_id: Property.ShortText({ displayName: 'Customer ID', required: false }),
      employee_id: Property.ShortText({ displayName: 'Employee ID', required: false }),
    },
    sampleData: { id: 'job_123', updated_at: '2026-06-21T12:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const result = await housecallRequest(context.auth as unknown as string, appendQuery(resource.path, {
        page_size: 100,
        updated_after: lastPoll,
        customer_id: context.propsValue.customer_id,
        employee_id: context.propsValue.employee_id,
      }))
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTimestamp(record) > since)
    },
  })
}

const listCustomerAddressesAction = createAction({
  name: 'list_customer_addresses',
  displayName: 'List Customer Addresses',
  description: 'List addresses for a Housecall Pro customer.',
  requireAuth: true,
  props: {
    customer_id: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const { customer_id } = context.propsValue as { customer_id: string }
    return housecallRequest(context.auth as unknown as string, `/customers/${customer_id}/addresses`)
  },
})

const createCustomerAddressAction = createAction({
  name: 'create_customer_address',
  displayName: 'Create Customer Address',
  description: 'Create an address for a Housecall Pro customer.',
  requireAuth: true,
  props: {
    customer_id: Property.ShortText({ displayName: 'Customer ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Housecall Pro address request body.', required: true }),
  },
  async run(context) {
    const { customer_id, body } = context.propsValue as { customer_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/customers/${customer_id}/addresses`, 'POST', parseJsonObject(body, 'Body'))
  },
})

const createJobAppointmentAction = createAction({
  name: 'create_job_appointment',
  displayName: 'Create Job Appointment',
  description: 'Create an appointment on a Housecall Pro job.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Housecall Pro job appointment request body.', required: true }),
  },
  async run(context) {
    const { job_id, body } = context.propsValue as { job_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/appointments`, 'POST', parseJsonObject(body, 'Body'))
  },
})

const updateJobAppointmentAction = createAction({
  name: 'update_job_appointment',
  displayName: 'Update Job Appointment',
  description: 'Update a Housecall Pro job appointment by ID.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    appointment_id: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Fields to update on the appointment.', required: true }),
  },
  async run(context) {
    const { job_id, appointment_id, body } = context.propsValue as { job_id: string; appointment_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/appointments/${appointment_id}`, 'PUT', parseJsonObject(body, 'Body'))
  },
})

const deleteJobAppointmentAction = createAction({
  name: 'delete_job_appointment',
  displayName: 'Delete Job Appointment',
  description: 'Delete a Housecall Pro job appointment by exact ID.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    appointment_id: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const { job_id, appointment_id } = context.propsValue as { job_id: string; appointment_id: string }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/appointments/${appointment_id}`, 'DELETE')
  },
})

const addJobNoteAction = createAction({
  name: 'add_job_note',
  displayName: 'Add Job Note',
  description: 'Add a note to a Housecall Pro job.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Housecall Pro job note request body.', required: true }),
  },
  async run(context) {
    const { job_id, body } = context.propsValue as { job_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/notes`, 'POST', parseJsonObject(body, 'Body'))
  },
})

const deleteJobNoteAction = createAction({
  name: 'delete_job_note',
  displayName: 'Delete Job Note',
  description: 'Delete a note from a Housecall Pro job by exact job and note IDs.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    note_id: Property.ShortText({ displayName: 'Note ID', required: true }),
  },
  async run(context) {
    const { job_id, note_id } = context.propsValue as { job_id: string; note_id: string }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/notes/${note_id}`, 'DELETE')
  },
})

const listJobLineItemsAction = createAction({
  name: 'list_job_line_items',
  displayName: 'List Job Line Items',
  description: 'List line items for a Housecall Pro job.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const { job_id } = context.propsValue as { job_id: string }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/line_items`)
  },
})

const addJobLineItemAction = createAction({
  name: 'add_job_line_item',
  displayName: 'Add Job Line Item',
  description: 'Add a line item to a Housecall Pro job.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Housecall Pro line item request body.', required: true }),
  },
  async run(context) {
    const { job_id, body } = context.propsValue as { job_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/line_items`, 'POST', parseJsonObject(body, 'Body'))
  },
})

const updateJobLineItemAction = createAction({
  name: 'update_job_line_item',
  displayName: 'Update Job Line Item',
  description: 'Update a Housecall Pro job line item by exact job and line item IDs.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    line_item_id: Property.ShortText({ displayName: 'Line Item ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Fields to update on the line item.', required: true }),
  },
  async run(context) {
    const { job_id, line_item_id, body } = context.propsValue as { job_id: string; line_item_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/line_items/${line_item_id}`, 'PUT', parseJsonObject(body, 'Body'))
  },
})

const deleteJobLineItemAction = createAction({
  name: 'delete_job_line_item',
  displayName: 'Delete Job Line Item',
  description: 'Delete a Housecall Pro job line item by exact job and line item IDs.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    line_item_id: Property.ShortText({ displayName: 'Line Item ID', required: true }),
  },
  async run(context) {
    const { job_id, line_item_id } = context.propsValue as { job_id: string; line_item_id: string }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/line_items/${line_item_id}`, 'DELETE')
  },
})

const addJobTagAction = createAction({
  name: 'add_job_tag',
  displayName: 'Add Job Tag',
  description: 'Add a tag to a Housecall Pro job.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Tag request body required by Housecall Pro.', required: true }),
  },
  async run(context) {
    const { job_id, body } = context.propsValue as { job_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/tags`, 'POST', parseJsonObject(body, 'Body'))
  },
})

const removeJobTagAction = createAction({
  name: 'remove_job_tag',
  displayName: 'Remove Job Tag',
  description: 'Remove a tag from a Housecall Pro job by exact job and tag IDs.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    tag_id: Property.ShortText({ displayName: 'Tag ID', required: true }),
  },
  async run(context) {
    const { job_id, tag_id } = context.propsValue as { job_id: string; tag_id: string }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/tags/${tag_id}`, 'DELETE')
  },
})

const dispatchJobAction = createAction({
  name: 'dispatch_job_to_employees',
  displayName: 'Dispatch Job to Employees',
  description: 'Dispatch a Housecall Pro job to employees using the documented dispatch request body.',
  requireAuth: true,
  props: {
    job_id: Property.ShortText({ displayName: 'Job ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Dispatch request body, including employee IDs where required.', required: true }),
  },
  async run(context) {
    const { job_id, body } = context.propsValue as { job_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/jobs/${job_id}/dispatch`, 'POST', parseJsonObject(body, 'Body'))
  },
})

const convertLeadAction = createAction({
  name: 'convert_lead',
  displayName: 'Convert Lead',
  description: 'Convert a Housecall Pro lead to an estimate or job using the documented request body.',
  requireAuth: true,
  props: {
    lead_id: Property.ShortText({ displayName: 'Lead ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Lead conversion request body.', required: true }),
  },
  async run(context) {
    const { lead_id, body } = context.propsValue as { lead_id: string; body: unknown }
    return housecallRequest(context.auth as unknown as string, `/leads/${lead_id}/convert`, 'POST', parseJsonObject(body, 'Body'))
  },
})

export const housecallPro = createPiece({
  displayName: 'Housecall Pro',
  description: 'Home-services operations platform for customers, jobs, estimates, leads, invoices, appointments, and field teams',
  logoUrl: 'https://weavz.io/integrations/housecall-pro.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Housecall Pro API key generated by an admin user on a MAX plan.',
    required: true,
  }),
  actions: [
    ...Object.values(resources).flatMap(actionsForResource),
    listCustomerAddressesAction,
    createCustomerAddressAction,
    createJobAppointmentAction,
    updateJobAppointmentAction,
    deleteJobAppointmentAction,
    addJobNoteAction,
    deleteJobNoteAction,
    listJobLineItemsAction,
    addJobLineItemAction,
    updateJobLineItemAction,
    deleteJobLineItemAction,
    addJobTagAction,
    removeJobTagAction,
    dispatchJobAction,
    convertLeadAction,
  ],
  triggers: [
    pollingTrigger(resources.customers),
    pollingTrigger(resources.jobs),
    pollingTrigger(resources.estimates),
    pollingTrigger(resources.leads),
    pollingTrigger(resources.invoices),
  ],
})
