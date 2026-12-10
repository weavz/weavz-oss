import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type VagaroAuth = {
  accessToken: string
  region?: string
  webhookVerificationToken?: string
}

type JsonObject = Record<string, unknown>

const DEFAULT_REGION = 'us'

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ''))
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!value) return {}
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function getAuth(auth: unknown): VagaroAuth {
  const props = customAuthProps<VagaroAuth>(auth, 'Vagaro authentication')
  if (!props.accessToken?.trim()) throw new Error('Vagaro access token is required.')
  return {
    accessToken: props.accessToken.trim(),
    region: props.region?.trim() || DEFAULT_REGION,
    webhookVerificationToken: props.webhookVerificationToken?.trim(),
  }
}

async function vagaroRequest(auth: VagaroAuth, path: string, method = 'POST', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`https://api.vagaro.com/${encodeURIComponent(auth.region || DEFAULT_REGION)}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      accessToken: auth.accessToken,
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Vagaro API error (${response.status}): ${text || response.statusText}`)
  return data
}

function withQuery(path: string, params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const record = headers as Record<string, unknown>
  const match = Object.keys(record).find((key) => key.toLowerCase() === name.toLowerCase())
  const value = match ? record[match] : undefined
  return Array.isArray(value) ? String(value[0]) : typeof value === 'string' ? value : undefined
}

function validateWebhook(context: { auth: unknown; payload: { headers?: unknown; body?: unknown } }): unknown[] {
  const auth = getAuth(context.auth)
  if (auth.webhookVerificationToken) {
    const signature = headerValue(context.payload.headers, 'x-vagaro-signature')
    if (signature !== auth.webhookVerificationToken) throw new Error('Invalid Vagaro webhook signature header.')
  }
  return [context.payload.body]
}

const optionalBusinessId = {
  businessId: Property.ShortText({ displayName: 'Business ID', description: 'Optional Vagaro encrypted business/location ID when the endpoint accepts location scoping.', required: false }),
}

const requiredBusinessId = {
  businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
}

const getAccessLevelsAction = createAction({
  name: 'get_access_levels',
  displayName: 'Get Access Levels',
  description: 'Retrieve Vagaro access levels for the authenticated merchant.',
  requireAuth: true,
  props: {},
  async run(context) {
    return vagaroRequest(getAuth(context.auth), '/api/v2/merchants/access-levels', 'GET')
  },
})

const retrieveLocationsAction = createAction({
  name: 'retrieve_locations',
  displayName: 'Retrieve Business Locations',
  description: 'Retrieve Vagaro business locations, optionally scoped to one business ID.',
  requireAuth: true,
  props: optionalBusinessId,
  async run(context) {
    return vagaroRequest(getAuth(context.auth), '/api/v2/locations', 'POST', compactObject(context.propsValue as JsonObject))
  },
})

const updateLocationAction = createAction({
  name: 'update_location',
  displayName: 'Update Business Location',
  description: 'Update a Vagaro business location. Provide the exact request body accepted by Vagaro for this location update.',
  requireAuth: true,
  props: {
    businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
    location: Property.Json({ displayName: 'Location Update Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { businessId: string; location: unknown }
    return vagaroRequest(getAuth(context.auth), '/api/v2/locations', 'PUT', { businessId: props.businessId, ...jsonObject(props.location, 'Location Update Body') })
  },
})

const retrieveCustomerAction = createAction({
  name: 'retrieve_customer',
  displayName: 'Retrieve Customer',
  description: 'Retrieve a Vagaro customer by customer ID and business ID.',
  requireAuth: true,
  props: {
    ...requiredBusinessId,
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    return vagaroRequest(getAuth(context.auth), '/api/v2/customers', 'POST', context.propsValue as JsonObject)
  },
})

const deleteCustomerAction = createAction({
  name: 'delete_customer',
  displayName: 'Delete Customer',
  description: 'Delete a customer from a Vagaro business location by exact customer ID.',
  requireAuth: true,
  props: {
    ...requiredBusinessId,
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { businessId: string; customerId: string }
    return vagaroRequest(getAuth(context.auth), `/api/v2/customers/${encodeURIComponent(props.customerId)}`, 'POST', { businessId: props.businessId })
  },
})

const searchAvailabilityAction = createAction({
  name: 'search_appointment_availability',
  displayName: 'Search Appointment Availability',
  description: 'Search available Vagaro appointment time slots for services and service providers.',
  requireAuth: true,
  props: {
    availabilityRequest: Property.Json({ displayName: 'Availability Request Body', description: 'Vagaro appointment availability request body, including business, service, provider, and date criteria from the V2 docs.', required: true }),
  },
  async run(context) {
    const { availabilityRequest } = context.propsValue as { availabilityRequest: unknown }
    return vagaroRequest(getAuth(context.auth), '/api/v2/appointments/availability', 'POST', jsonObject(availabilityRequest, 'Availability Request Body'))
  },
})

const retrieveAppointmentsAction = createAction({
  name: 'retrieve_appointments',
  displayName: 'Retrieve Appointments',
  description: 'Retrieve Vagaro appointments with the filters accepted by the V2 appointments endpoint.',
  requireAuth: true,
  props: {
    appointmentRequest: Property.Json({ displayName: 'Appointments Request Body', description: 'Vagaro appointments request body, such as business ID, date range, provider, customer, or appointment filters from the V2 docs.', required: true }),
  },
  async run(context) {
    const { appointmentRequest } = context.propsValue as { appointmentRequest: unknown }
    return vagaroRequest(getAuth(context.auth), '/api/v2/appointments', 'POST', jsonObject(appointmentRequest, 'Appointments Request Body'))
  },
})

const retrieveEmployeeAction = createAction({
  name: 'retrieve_employee',
  displayName: 'Retrieve Employee',
  description: 'Retrieve a Vagaro employee/service provider by service provider ID and business ID.',
  requireAuth: true,
  props: {
    ...requiredBusinessId,
    serviceProviderId: Property.ShortText({ displayName: 'Service Provider ID', required: true }),
  },
  async run(context) {
    return vagaroRequest(getAuth(context.auth), '/api/v2/employees', 'POST', context.propsValue as JsonObject)
  },
})

const updateEmployeeAction = createAction({
  name: 'update_employee',
  displayName: 'Update Employee',
  description: 'Update a Vagaro employee/service provider by exact service provider ID.',
  requireAuth: true,
  props: {
    serviceProviderId: Property.ShortText({ displayName: 'Service Provider ID', required: true }),
    employee: Property.Json({ displayName: 'Employee Update Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { serviceProviderId: string; employee: unknown }
    return vagaroRequest(getAuth(context.auth), `/api/v2/employees/${encodeURIComponent(props.serviceProviderId)}`, 'PUT', jsonObject(props.employee, 'Employee Update Body'))
  },
})

const deleteEmployeeAction = createAction({
  name: 'delete_employee',
  displayName: 'Delete Employee',
  description: 'Delete a Vagaro employee/service provider by exact service provider ID.',
  requireAuth: true,
  props: {
    ...requiredBusinessId,
    serviceProviderId: Property.ShortText({ displayName: 'Service Provider ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { businessId: string; serviceProviderId: string }
    return vagaroRequest(getAuth(context.auth), `/api/v2/employees/${encodeURIComponent(props.serviceProviderId)}`, 'POST', { businessId: props.businessId })
  },
})

const retrieveServicesAction = createAction({
  name: 'retrieve_services',
  displayName: 'Retrieve Services',
  description: 'Retrieve services from a Vagaro business location.',
  requireAuth: true,
  props: requiredBusinessId,
  async run(context) {
    return vagaroRequest(getAuth(context.auth), '/api/v2/services', 'POST', context.propsValue as JsonObject)
  },
})

const createPersonalTaskAction = createAction({
  name: 'create_personal_task',
  displayName: 'Create Personal Task',
  description: 'Create a Vagaro personal task that can block online booking for a service provider.',
  requireAuth: true,
  props: {
    ...requiredBusinessId,
    serviceProviderId: Property.ShortText({ displayName: 'Service Provider ID', required: true }),
    personalTaskName: Property.ShortText({ displayName: 'Task Name', required: true }),
    personalTaskComment: Property.LongText({ displayName: 'Task Comment', required: false }),
    personalTaskHexCode: Property.ShortText({ displayName: 'Task Color Hex Code', required: false, defaultValue: '#e5b67f' }),
    blockOnlineBooking: Property.Checkbox({ displayName: 'Block Online Booking', required: false, defaultValue: true }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'Date/time accepted by Vagaro, usually ISO 8601.', required: true }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'Date/time accepted by Vagaro, usually ISO 8601.', required: true }),
    recurrence: Property.Json({ displayName: 'Recurrence', required: false }),
  },
  async run(context) {
    return vagaroRequest(getAuth(context.auth), '/api/v2/personal-tasks/create', 'POST', compactObject(context.propsValue as JsonObject))
  },
})

const retrievePersonalTasksAction = createAction({
  name: 'retrieve_personal_tasks',
  displayName: 'Retrieve Personal Tasks',
  description: 'Retrieve Vagaro personal tasks for a service provider and date range.',
  requireAuth: true,
  props: {
    ...requiredBusinessId,
    serviceProviderId: Property.ShortText({ displayName: 'Service Provider ID', required: true }),
    startTime: Property.ShortText({ displayName: 'Start Time', required: false }),
    endTime: Property.ShortText({ displayName: 'End Time', required: false }),
    personalTaskId: Property.ShortText({ displayName: 'Personal Task ID', required: false }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const props = context.propsValue as { pageNumber?: number; pageSize?: number } & JsonObject
    const body = compactObject({ ...props, pageNumber: undefined, pageSize: undefined })
    return vagaroRequest(getAuth(context.auth), withQuery('/api/v2/personal-tasks/retrieve', { pageNumber: props.pageNumber, pageSize: props.pageSize }), 'POST', body)
  },
})

const updatePersonalTaskAction = createAction({
  name: 'update_personal_task',
  displayName: 'Update Personal Task',
  description: 'Update a Vagaro personal task by exact task ID.',
  requireAuth: true,
  props: {
    personalTaskId: Property.ShortText({ displayName: 'Personal Task ID', required: true }),
    task: Property.Json({ displayName: 'Personal Task Update Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { personalTaskId: string; task: unknown }
    return vagaroRequest(getAuth(context.auth), `/api/v2/personal-tasks/${encodeURIComponent(props.personalTaskId)}`, 'PUT', jsonObject(props.task, 'Personal Task Update Body'))
  },
})

const deletePersonalTaskAction = createAction({
  name: 'delete_personal_task',
  displayName: 'Delete Personal Task',
  description: 'Delete a Vagaro personal task by exact task ID.',
  requireAuth: true,
  props: {
    ...requiredBusinessId,
    personalTaskId: Property.ShortText({ displayName: 'Personal Task ID', required: true }),
    recurring: Property.Checkbox({ displayName: 'Recurring', required: false }),
    appointmentDate: Property.ShortText({ displayName: 'Appointment Date', required: false }),
    editSeries: Property.Checkbox({ displayName: 'Edit Series', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { personalTaskId: string } & JsonObject
    const { personalTaskId, ...body } = props
    return vagaroRequest(getAuth(context.auth), `/api/v2/personal-tasks/delete/${encodeURIComponent(personalTaskId)}`, 'POST', compactObject(body))
  },
})

function manualWebhookTrigger(name: string, displayName: string, description: string, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      return validateWebhook(context)
    },
  })
}

const appointmentWebhookTrigger = manualWebhookTrigger(
  'appointment_event',
  'Appointment Event',
  'Receives Vagaro appointment created, updated, or deleted webhooks. Configure this trigger URL in Vagaro.',
  { id: '254FA623-D2B0-4785-A07D-A1A7059C74FF', type: 'appointment', action: 'created', payload: { appointmentId: 'encrypted-id', bookingStatus: 'Confirmed' } },
)

const customerWebhookTrigger = manualWebhookTrigger(
  'customer_event',
  'Customer Event',
  'Receives Vagaro customer created or updated webhooks. Configure this trigger URL in Vagaro.',
  { id: '254FA623-D2B0-4785-A07D-A1A7059C74FF', type: 'customer', action: 'updated', payload: { customerId: 'encrypted-id', email: 'client@example.com' } },
)

const employeeWebhookTrigger = manualWebhookTrigger(
  'employee_event',
  'Employee Event',
  'Receives Vagaro employee created, updated, or deleted webhooks. Configure this trigger URL in Vagaro.',
  { id: '254FA623-D2B0-4785-A07D-A1A7059C74FF', type: 'employee', action: 'updated', payload: { serviceProviderId: 'encrypted-id', isActive: true } },
)

const transactionWebhookTrigger = manualWebhookTrigger(
  'transaction_event',
  'Transaction Event',
  'Receives Vagaro transaction created webhooks. Configure this trigger URL in Vagaro.',
  { id: '254FA623-D2B0-4785-A07D-A1A7059C74FF', type: 'transaction', action: 'created', payload: { transactionId: 'encrypted-id', amountDue: 0 } },
)

const formResponseWebhookTrigger = manualWebhookTrigger(
  'form_response_event',
  'Form Response Event',
  'Receives Vagaro form response created webhooks. Configure this trigger URL in Vagaro.',
  { id: '254FA623-D2B0-4785-A07D-A1A7059C74FF', type: 'formResponse', action: 'created', payload: { responseId: 'encrypted-id', formTitle: 'Intake form' } },
)

const businessLocationWebhookTrigger = manualWebhookTrigger(
  'business_location_event',
  'Business Location Event',
  'Receives Vagaro business location created, updated, or deleted webhooks. Configure this trigger URL in Vagaro.',
  { id: '254FA623-D2B0-4785-A07D-A1A7059C74FF', type: 'business_location', action: 'updated', payload: { businessId: 'encrypted-id', businessName: 'Vagaro Salon & Spa' } },
)

export const vagaro = createPiece({
  displayName: 'Vagaro',
  description: 'Beauty, wellness, and fitness locations, customers, appointments, employees, services, personal tasks, and webhooks through Vagaro Enterprise Business API V2.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Vagaro Access Token',
    description: 'Vagaro Enterprise Business API V2 access token and region. Generate the token in Vagaro before connecting.',
    required: true,
    props: {
      accessToken: Property.ShortText({ displayName: 'Access Token', required: true }),
      region: Property.ShortText({ displayName: 'Region', description: 'Vagaro API region path segment, such as us.', required: false, defaultValue: DEFAULT_REGION }),
      webhookVerificationToken: Property.ShortText({ displayName: 'Webhook Verification Token', description: 'Optional token from Vagaro webhook details. When set, inbound X-Vagaro-Signature must match.', required: false }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: '',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    getAccessLevelsAction,
    retrieveLocationsAction,
    updateLocationAction,
    retrieveCustomerAction,
    deleteCustomerAction,
    searchAvailabilityAction,
    retrieveAppointmentsAction,
    retrieveEmployeeAction,
    updateEmployeeAction,
    deleteEmployeeAction,
    retrieveServicesAction,
    createPersonalTaskAction,
    retrievePersonalTasksAction,
    updatePersonalTaskAction,
    deletePersonalTaskAction,
  ],
  triggers: [
    appointmentWebhookTrigger,
    customerWebhookTrigger,
    employeeWebhookTrigger,
    transactionWebhookTrigger,
    formResponseWebhookTrigger,
    businessLocationWebhookTrigger,
  ],
})
