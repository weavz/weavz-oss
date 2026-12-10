import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type ElationAuthProps = { apiBaseUrl?: string }
type QueryValue = string | number | boolean | undefined | null
type PieceProperty =
  | ReturnType<typeof Property.ShortText>
  | ReturnType<typeof Property.Number>
  | ReturnType<typeof Property.Checkbox>
  | ReturnType<typeof Property.StaticDropdown>

const DEFAULT_BASE_URL = 'https://sandbox.elationemr.com/api/2.0'

const elationAuth = PieceAuth.OAuth2({
  displayName: 'Elation Health OAuth2',
  description: 'Use an Elation Health API v2 OAuth client configured for the client credentials grant.',
  required: true,
  props: {
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Elation API v2 base URL. Use the sandbox URL for testing or your approved production Elation API base URL.',
      required: true,
      defaultValue: DEFAULT_BASE_URL,
    }),
  },
  authUrl: '{apiBaseUrl}/oauth2/token/',
  tokenUrl: '{apiBaseUrl}/oauth2/token/',
  scope: [],
})
;(elationAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(elationAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

function normalizeElationBaseUrl(value: string | undefined): string {
  const raw = (value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  const url = new URL(raw)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.elationemr.com')) {
    throw new Error('Use an HTTPS Elation API base URL on an elationemr.com host.')
  }
  if (url.pathname === '' || url.pathname === '/') {
    url.pathname = '/api/2.0'
  }
  return url.toString().replace(/\/+$/, '')
}

function elationAuthValue(authInput: unknown, apiBaseUrlOverride?: string): { accessToken: string; apiBaseUrl: string } {
  const authProps = authInput && typeof authInput === 'object' && 'props' in authInput
    ? (authInput as { props?: ElationAuthProps }).props
    : {}
  return {
    accessToken: oauthAccessToken(authInput, 'Elation Health OAuth access token'),
    apiBaseUrl: normalizeElationBaseUrl(apiBaseUrlOverride ?? authProps?.apiBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (!hasValue(value)) return undefined
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`)
  }
  return parsed as Record<string, unknown>
}

function appendQuery(url: string, query?: Record<string, QueryValue>): string {
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${url}?${queryString}` : url
}

function pathId(value: string | number, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  return encodeURIComponent(String(value))
}

function boundedLimit(value: unknown, fallback = 50): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(1, Math.min(100, Math.trunc(parsed)))
}

async function elationRequest(
  authInput: unknown,
  apiBaseUrl: string | undefined,
  path: string,
  options: {
    method?: string
    query?: Record<string, QueryValue>
    body?: Record<string, unknown>
  } = {},
) {
  const method = options.method ?? 'GET'
  const auth = elationAuthValue(authInput, apiBaseUrl)
  const response = await fetch(appendQuery(`${auth.apiBaseUrl}${path}`, options.query), {
    method,
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Elation Health API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

function listAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  filters?: Record<string, PieceProperty>
  query: (props: Record<string, unknown>) => Record<string, QueryValue>
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      ...(config.filters ?? {}),
      limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
      offset: Property.Number({ displayName: 'Offset', required: false }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return elationRequest(context.auth, props.apiBaseUrl as string | undefined, config.path, {
        query: {
          ...config.query(props),
          limit: boundedLimit(props.limit),
          offset: props.offset as number | undefined,
        },
      })
    },
  })
}

function getAction(config: { name: string; displayName: string; description: string; path: string; idProp: string; idLabel: string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idProp]: Property.ShortText({ displayName: config.idLabel, required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return elationRequest(
        context.auth,
        props.apiBaseUrl as string | undefined,
        `${config.path}/${pathId(props[config.idProp] as string | number, config.idLabel)}/`,
      )
    },
  })
}

function createJsonAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  bodyLabel: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      body: Property.Json({
        displayName: config.bodyLabel,
        description: 'JSON body matching the Elation Health API v2 schema for this resource.',
        required: true,
      }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return elationRequest(context.auth, props.apiBaseUrl as string | undefined, config.path, {
        method: 'POST',
        body: parseJsonObject(props.body, config.bodyLabel) ?? {},
      })
    },
  })
}

function patchJsonAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  idProp: string
  idLabel: string
  bodyLabel: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idProp]: Property.ShortText({ displayName: config.idLabel, required: true }),
      body: Property.Json({
        displayName: config.bodyLabel,
        description: 'Partial JSON body matching the Elation Health API v2 schema for this resource.',
        required: true,
      }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return elationRequest(
        context.auth,
        props.apiBaseUrl as string | undefined,
        `${config.path}/${pathId(props[config.idProp] as string | number, config.idLabel)}/`,
        {
          method: 'PATCH',
          body: parseJsonObject(props.body, config.bodyLabel) ?? {},
        },
      )
    },
  })
}

function deleteAction(config: { name: string; displayName: string; description: string; path: string; idProp: string; idLabel: string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idProp]: Property.ShortText({ displayName: config.idLabel, required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return elationRequest(
        context.auth,
        props.apiBaseUrl as string | undefined,
        `${config.path}/${pathId(props[config.idProp] as string | number, config.idLabel)}/`,
        { method: 'DELETE' },
      )
    },
  })
}

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const match = Object.entries(headers as Record<string, unknown>).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return match ? String(match[1]) : undefined
}

const listPatientsAction = listAction({
  name: 'list_patients',
  displayName: 'List Patients',
  description: 'List Elation Health patient records with supported filters.',
  path: '/patients/',
  filters: {
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    physician: Property.Number({ displayName: 'Physician ID', required: false }),
  },
  query: (props) => ({
    first_name: props.firstName as string | undefined,
    last_name: props.lastName as string | undefined,
    date_of_birth: props.dateOfBirth as string | undefined,
    physician: props.physician as number | undefined,
  }),
})

const getPatientAction = getAction({
  name: 'get_patient',
  displayName: 'Get Patient',
  description: 'Retrieve an Elation Health patient by ID.',
  path: '/patients',
  idProp: 'patientId',
  idLabel: 'Patient ID',
})

const createPatientAction = createJsonAction({
  name: 'create_patient',
  displayName: 'Create Patient',
  description: 'Create an Elation Health patient record.',
  path: '/patients/',
  bodyLabel: 'Patient Body',
})

const updatePatientAction = patchJsonAction({
  name: 'update_patient',
  displayName: 'Update Patient',
  description: 'Update an Elation Health patient record.',
  path: '/patients',
  idProp: 'patientId',
  idLabel: 'Patient ID',
  bodyLabel: 'Patient Update Body',
})

const deletePatientAction = deleteAction({
  name: 'delete_patient',
  displayName: 'Delete Patient',
  description: 'Delete an Elation Health patient record when permitted by the API and tenant policy.',
  path: '/patients',
  idProp: 'patientId',
  idLabel: 'Patient ID',
})

const listAppointmentsAction = listAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List Elation Health appointments.',
  path: '/appointments/',
  filters: {
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    physician: Property.ShortText({ displayName: 'Physician', description: 'Physician filter value accepted by Elation.', required: false }),
    practice: Property.Number({ displayName: 'Practice ID', required: false }),
    fromDate: Property.ShortText({ displayName: 'From Date', description: 'Date-time accepted by Elation.', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', description: 'Date-time accepted by Elation.', required: false }),
    timeSlotType: Property.StaticDropdown({
      displayName: 'Time Slot Type',
      required: false,
      options: { options: [
        { label: 'Appointment', value: 'appointment' },
        { label: 'Appointment Slot', value: 'appointment_slot' },
        { label: 'Event', value: 'event' },
      ] },
    }),
  },
  query: (props) => ({
    patient: props.patient as number | undefined,
    physician: props.physician as string | undefined,
    practice: props.practice as number | undefined,
    from_date: props.fromDate as string | undefined,
    to_date: props.toDate as string | undefined,
    time_slot_type: props.timeSlotType as string | undefined,
  }),
})

const getAppointmentAction = getAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Retrieve an Elation Health appointment by ID.',
  path: '/appointments',
  idProp: 'appointmentId',
  idLabel: 'Appointment ID',
})

const createAppointmentAction = createJsonAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create an Elation Health appointment.',
  path: '/appointments/',
  bodyLabel: 'Appointment Body',
})

const updateAppointmentAction = patchJsonAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update or cancel an Elation Health appointment by sending the documented appointment fields/status.',
  path: '/appointments',
  idProp: 'appointmentId',
  idLabel: 'Appointment ID',
  bodyLabel: 'Appointment Update Body',
})

const deleteAppointmentAction = deleteAction({
  name: 'delete_appointment',
  displayName: 'Delete Appointment',
  description: 'Delete an Elation Health appointment when permitted by the API and tenant policy.',
  path: '/appointments',
  idProp: 'appointmentId',
  idLabel: 'Appointment ID',
})

const listPhysiciansAction = listAction({
  name: 'list_physicians',
  displayName: 'List Physicians',
  description: 'List Elation Health physicians.',
  path: '/physicians/',
  query: () => ({}),
})

const getPhysicianAction = getAction({
  name: 'get_physician',
  displayName: 'Get Physician',
  description: 'Retrieve an Elation Health physician by ID.',
  path: '/physicians',
  idProp: 'physicianId',
  idLabel: 'Physician ID',
})

const updatePhysicianAction = patchJsonAction({
  name: 'update_physician',
  displayName: 'Update Physician',
  description: 'Update supported Elation Health physician fields.',
  path: '/physicians',
  idProp: 'physicianId',
  idLabel: 'Physician ID',
  bodyLabel: 'Physician Update Body',
})

const listServiceLocationsAction = listAction({
  name: 'list_service_locations',
  displayName: 'List Service Locations',
  description: 'List Elation Health service locations.',
  path: '/service_locations/',
  query: () => ({}),
})

const getServiceLocationAction = getAction({
  name: 'get_service_location',
  displayName: 'Get Service Location',
  description: 'Retrieve an Elation Health service location by ID.',
  path: '/service_locations',
  idProp: 'serviceLocationId',
  idLabel: 'Service Location ID',
})

const createServiceLocationAction = createJsonAction({
  name: 'create_service_location',
  displayName: 'Create Service Location',
  description: 'Create an Elation Health service location.',
  path: '/service_locations/',
  bodyLabel: 'Service Location Body',
})

const updateServiceLocationAction = patchJsonAction({
  name: 'update_service_location',
  displayName: 'Update Service Location',
  description: 'Update an Elation Health service location.',
  path: '/service_locations',
  idProp: 'serviceLocationId',
  idLabel: 'Service Location ID',
  bodyLabel: 'Service Location Update Body',
})

const deleteServiceLocationAction = deleteAction({
  name: 'delete_service_location',
  displayName: 'Delete Service Location',
  description: 'Delete an Elation Health service location when permitted by the API and tenant policy.',
  path: '/service_locations',
  idProp: 'serviceLocationId',
  idLabel: 'Service Location ID',
})

const listMessageThreadsAction = listAction({
  name: 'list_message_threads',
  displayName: 'List Message Threads',
  description: 'List Elation Health message threads.',
  path: '/message_threads/',
  filters: {
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    subject: Property.ShortText({ displayName: 'Subject Contains', required: false }),
  },
  query: (props) => ({
    patient: props.patient as number | undefined,
    subject: props.subject as string | undefined,
  }),
})

const getMessageThreadAction = getAction({
  name: 'get_message_thread',
  displayName: 'Get Message Thread',
  description: 'Retrieve an Elation Health message thread by ID.',
  path: '/message_threads',
  idProp: 'threadId',
  idLabel: 'Thread ID',
})

const createMessageThreadAction = createJsonAction({
  name: 'create_message_thread',
  displayName: 'Create Message Thread',
  description: 'Create an Elation Health message thread.',
  path: '/message_threads/',
  bodyLabel: 'Message Thread Body',
})

const deleteMessageThreadAction = deleteAction({
  name: 'delete_message_thread',
  displayName: 'Delete Message Thread',
  description: 'Delete an Elation Health message thread when permitted by the API and tenant policy.',
  path: '/message_threads',
  idProp: 'threadId',
  idLabel: 'Thread ID',
})

const listThreadMessagesAction = listAction({
  name: 'list_thread_messages',
  displayName: 'List Thread Messages',
  description: 'List Elation Health messages within threads.',
  path: '/thread_messages/',
  filters: {
    thread: Property.Number({ displayName: 'Thread ID', required: false }),
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
  },
  query: (props) => ({
    thread: props.thread as number | undefined,
    patient: props.patient as number | undefined,
  }),
})

const getThreadMessageAction = getAction({
  name: 'get_thread_message',
  displayName: 'Get Thread Message',
  description: 'Retrieve an Elation Health thread message by ID.',
  path: '/thread_messages',
  idProp: 'messageId',
  idLabel: 'Message ID',
})

const createThreadMessageAction = createAction({
  name: 'create_thread_message',
  displayName: 'Create Thread Message',
  description: 'Create a message in an existing Elation Health thread.',
  requireAuth: true,
  props: {
    thread: Property.Number({ displayName: 'Thread ID', required: true }),
    sender: Property.Number({ displayName: 'Sender ID', required: true }),
    body: Property.LongText({ displayName: 'Message Body', required: true }),
    sendDate: Property.ShortText({ displayName: 'Send Date', description: 'Timestamp accepted by Elation.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { apiBaseUrl?: string; thread: number; sender: number; body: string; sendDate?: string }
    return elationRequest(context.auth, props.apiBaseUrl, '/thread_messages/', {
      method: 'POST',
      body: cleanObject({
        thread: props.thread,
        sender: props.sender,
        body: props.body,
        send_date: props.sendDate,
      }),
    })
  },
})

const deleteThreadMessageAction = deleteAction({
  name: 'delete_thread_message',
  displayName: 'Delete Thread Message',
  description: 'Delete an Elation Health thread message when permitted by the API and tenant policy.',
  path: '/thread_messages',
  idProp: 'messageId',
  idLabel: 'Message ID',
})

const listClinicalDocumentsAction = listAction({
  name: 'list_clinical_documents',
  displayName: 'List Clinical Documents',
  description: 'List Elation Health clinical documents.',
  path: '/clinical_documents/',
  filters: {
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    physician: Property.Number({ displayName: 'Physician ID', required: false }),
  },
  query: (props) => ({
    patient: props.patient as number | undefined,
    physician: props.physician as number | undefined,
  }),
})

const getClinicalDocumentAction = getAction({
  name: 'get_clinical_document',
  displayName: 'Get Clinical Document',
  description: 'Retrieve an Elation Health clinical document by ID.',
  path: '/clinical_documents',
  idProp: 'clinicalDocumentId',
  idLabel: 'Clinical Document ID',
})

const createClinicalDocumentAction = createJsonAction({
  name: 'create_clinical_document',
  displayName: 'Create Clinical Document',
  description: 'Create an Elation Health clinical document.',
  path: '/clinical_documents/',
  bodyLabel: 'Clinical Document Body',
})

const listEventSubscriptionsAction = listAction({
  name: 'list_event_subscriptions',
  displayName: 'List Event Subscriptions',
  description: 'List Elation Health webhook event subscriptions for the connected app.',
  path: '/app/subscriptions/',
  filters: {
    resource: Property.ShortText({ displayName: 'Resource', description: 'Elation webhook resource name, for example patients or appointments.', required: false }),
  },
  query: (props) => ({
    resource: props.resource as string | undefined,
  }),
})

const getEventSubscriptionAction = getAction({
  name: 'get_event_subscription',
  displayName: 'Get Event Subscription',
  description: 'Retrieve an Elation Health webhook event subscription by ID.',
  path: '/app/subscriptions',
  idProp: 'subscriptionId',
  idLabel: 'Subscription ID',
})

const createEventSubscriptionAction = createAction({
  name: 'create_event_subscription',
  displayName: 'Create Event Subscription',
  description: 'Register an Elation Health webhook event subscription to a caller-supplied HTTPS endpoint.',
  requireAuth: true,
  props: {
    resource: Property.ShortText({
      displayName: 'Resource',
      description: 'Elation webhook resource, for example patients, appointments, clinical_documents, message_threads, or thread_messages.',
      required: true,
    }),
    target: Property.ShortText({ displayName: 'Target URL', description: 'HTTPS webhook endpoint Elation should call.', required: true }),
    properties: Property.Json({
      displayName: 'Properties',
      description: 'Optional resource-specific subscription properties.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { apiBaseUrl?: string; resource: string; target: string; properties?: unknown }
    return elationRequest(context.auth, props.apiBaseUrl, '/app/subscriptions/', {
      method: 'POST',
      body: cleanObject({
        resource: props.resource,
        target: props.target,
        properties: parseJsonObject(props.properties, 'Properties'),
      }),
    })
  },
})

const deleteEventSubscriptionAction = deleteAction({
  name: 'delete_event_subscription',
  displayName: 'Delete Event Subscription',
  description: 'Delete an Elation Health webhook event subscription.',
  path: '/app/subscriptions',
  idProp: 'subscriptionId',
  idLabel: 'Subscription ID',
})

const eventReceivedTrigger = createTrigger({
  name: 'event_received',
  displayName: 'Event Received',
  description: 'Receive Elation Health webhook events for one resource via an app subscription.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    resource: Property.ShortText({
      displayName: 'Resource',
      description: 'Elation webhook resource, for example patients, appointments, clinical_documents, message_threads, or thread_messages.',
      required: true,
    }),
    properties: Property.Json({
      displayName: 'Properties',
      description: 'Optional resource-specific subscription properties.',
      required: false,
    }),
  },
  async onEnable(context) {
    const props = context.propsValue as unknown as { apiBaseUrl?: string; resource: string; properties?: unknown }
    const response = await elationRequest(context.auth, props.apiBaseUrl, '/app/subscriptions/', {
      method: 'POST',
      body: cleanObject({
        resource: props.resource,
        target: context.webhookUrl,
        properties: parseJsonObject(props.properties, 'Properties'),
      }),
    }) as Record<string, unknown> | null
    await context.store.put('elationHealthSubscriptionId', response?.id ?? response?.subscription_id)
    await context.store.put('elationHealthSigningPubKey', response?.signing_pub_key)
  },
  async onDisable(context) {
    const props = context.propsValue as unknown as { apiBaseUrl?: string }
    const subscriptionId = await context.store.get('elationHealthSubscriptionId') as string | number | null
    if (!subscriptionId) return
    await elationRequest(
      context.auth,
      props.apiBaseUrl,
      `/app/subscriptions/${pathId(subscriptionId, 'Subscription ID')}/`,
      { method: 'DELETE' },
    )
  },
  async run(context) {
    const signingPubKey = await context.store.get('elationHealthSigningPubKey')
    return [{
      ...(context.payload.body as Record<string, unknown>),
      _elation_signature_header_present: Boolean(headerValue(context.payload.headers, 'El8-Ed25519-Signature')),
      _elation_signature_verified: false,
      _elation_signing_pub_key_stored: Boolean(signingPubKey),
    }]
  },
  sampleData: {
    resource: 'patients',
    action: 'updated',
    id: 12345,
  },
})

export const elationHealth = createPiece({
  displayName: 'Elation Health',
  description: 'Elation Health API v2 actions for patients, appointments, physicians, messages, clinical documents, and webhook subscriptions.',
  logoUrl: 'https://weavz.io/integrations/elation-health.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: elationAuth,
  actions: [
    listPatientsAction,
    getPatientAction,
    createPatientAction,
    updatePatientAction,
    deletePatientAction,
    listAppointmentsAction,
    getAppointmentAction,
    createAppointmentAction,
    updateAppointmentAction,
    deleteAppointmentAction,
    listPhysiciansAction,
    getPhysicianAction,
    updatePhysicianAction,
    listServiceLocationsAction,
    getServiceLocationAction,
    createServiceLocationAction,
    updateServiceLocationAction,
    deleteServiceLocationAction,
    listMessageThreadsAction,
    getMessageThreadAction,
    createMessageThreadAction,
    deleteMessageThreadAction,
    listThreadMessagesAction,
    getThreadMessageAction,
    createThreadMessageAction,
    deleteThreadMessageAction,
    listClinicalDocumentsAction,
    getClinicalDocumentAction,
    createClinicalDocumentAction,
    listEventSubscriptionsAction,
    getEventSubscriptionAction,
    createEventSubscriptionAction,
    deleteEventSubscriptionAction,
  ],
  triggers: [eventReceivedTrigger],
})
