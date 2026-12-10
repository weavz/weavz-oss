import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type BoulevardAuth = {
  apiKey: string
  secretKey: string
  businessId: string
  adminApiUrl?: string
}

type JsonObject = Record<string, unknown>

const DEFAULT_ADMIN_API_URL = 'https://sandbox.joinblvd.com/api/2020-01/admin'

function encodeBase64(value: string): string {
  if (typeof btoa === 'function') return btoa(value)
  const bytes = new TextEncoder().encode(value)
  return bytesToBase64(bytes)
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa !== 'function') {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
    let output = ''
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i]
      const b = bytes[i + 1]
      const c = bytes[i + 2]
      output += chars[a >> 2]
      output += chars[((a & 3) << 4) | ((b ?? 0) >> 4)]
      output += i + 1 < bytes.length ? chars[((b & 15) << 2) | ((c ?? 0) >> 6)] : '='
      output += i + 2 < bytes.length ? chars[(c ?? 0) & 63] : '='
    }
    return output
  }
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/\./g, '+').replace(/_/g, '/').replace(/-/g, '=')
  const binary = atob(normalized)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function cleanAdminApiUrl(value?: string): string {
  return (value?.trim() || DEFAULT_ADMIN_API_URL).replace(/\/+$/, '')
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ''))
}

function getAuth(auth: unknown): BoulevardAuth {
  const props = customAuthProps<BoulevardAuth>(auth, 'Boulevard authentication')
  if (!props.apiKey?.trim() || !props.secretKey?.trim() || !props.businessId?.trim()) {
    throw new Error('Boulevard API key, secret key, and business ID are required.')
  }
  return {
    apiKey: props.apiKey.trim(),
    secretKey: props.secretKey.trim(),
    businessId: props.businessId.trim(),
    adminApiUrl: cleanAdminApiUrl(props.adminApiUrl),
  }
}

async function boulevardAuthorization(auth: BoulevardAuth): Promise<string> {
  const timestamp = Math.floor(Date.now() / 1000)
  const payload = `blvd-admin-v1${auth.businessId}${timestamp}`
  const key = await crypto.subtle.importKey('raw', base64ToBytes(auth.secretKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)))
  const token = `${bytesToBase64(signature)}${payload}`
  return `Basic ${encodeBase64(`${auth.apiKey}:${token}`)}`
}

async function boulevardGraphql(auth: BoulevardAuth, query: string, variables?: JsonObject): Promise<unknown> {
  const response = await fetch(cleanAdminApiUrl(auth.adminApiUrl), {
    method: 'POST',
    headers: {
      Authorization: await boulevardAuthorization(auth),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok || data.errors) throw new Error(`Boulevard Admin GraphQL error (${response.status}): ${text || response.statusText}`)
  return data
}

const locationFields = `
  id
  name
  tz
`

const clientFields = `
  id
  email
  name
  mobilePhone
  active
  externalId
`

const appointmentFields = `
  id
  startAt
  endAt
  createdAt
  updatedAt
  cancelledAt
`

const appointmentCancellationReasons = [
  { label: 'Client Cancel', value: 'CLIENT_CANCEL' },
  { label: 'Client Late Cancel', value: 'CLIENT_LATE_CANCEL' },
  { label: 'Merged', value: 'MERGED' },
  { label: 'Mistake', value: 'MISTAKE' },
  { label: 'No Show', value: 'NO_SHOW' },
  { label: 'Offboarded', value: 'OFFBOARDED' },
  { label: 'Staff Cancel', value: 'STAFF_CANCEL' },
  { label: 'Voided', value: 'VOIDED' },
]

const appointmentStates = [
  { label: 'Active', value: 'ACTIVE' },
  { label: 'Arrived', value: 'ARRIVED' },
  { label: 'Booked', value: 'BOOKED' },
  { label: 'Confirmed', value: 'CONFIRMED' },
]

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List Boulevard business locations using the Admin GraphQL API.',
  requireAuth: true,
  props: {
    first: Property.Number({ displayName: 'First', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const { first, after } = context.propsValue as { first?: number; after?: string }
    return boulevardGraphql(getAuth(context.auth), `query ListLocations($first: Int, $after: String) {
      locations(first: $first, after: $after) {
        edges { cursor node { ${locationFields} } }
        pageInfo { hasNextPage endCursor }
      }
    }`, { first, after })
  },
})

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'List Boulevard clients with optional field-based search query.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Boulevard client connection query, such as email or mobile phone search.', required: false }),
    first: Property.Number({ displayName: 'First', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { query?: string; first?: number; after?: string }
    return boulevardGraphql(getAuth(context.auth), `query ListClients($query: String, $first: Int, $after: String) {
      clients(query: $query, first: $first, after: $after) {
        edges { cursor node { ${clientFields} } }
        pageInfo { hasNextPage endCursor }
      }
    }`, props)
  },
})

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get a Boulevard client by GraphQL ID.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { clientId } = context.propsValue as { clientId: string }
    return boulevardGraphql(getAuth(context.auth), `query GetClient($id: ID!) {
      client(id: $id) {
        ${clientFields}
        firstName
        lastName
        dob
        notes
      }
    }`, { id: clientId })
  },
})

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a Boulevard client with profile identifiers and contact fields.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    pronoun: Property.ShortText({ displayName: 'Pronoun', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { firstName?: string; lastName?: string; email?: string; mobilePhone?: string; dateOfBirth?: string; pronoun?: string; externalId?: string }
    return boulevardGraphql(getAuth(context.auth), `mutation CreateClient($input: CreateClientInput!) {
      createClient(input: $input) {
        client { ${clientFields} firstName lastName dob pronoun }
      }
    }`, { input: compactObject({ firstName: props.firstName, lastName: props.lastName, email: props.email, mobilePhone: props.mobilePhone, dob: props.dateOfBirth, pronoun: props.pronoun, externalId: props.externalId }) })
  },
})

const updateClientAction = createAction({
  name: 'update_client',
  displayName: 'Update Client',
  description: 'Update a Boulevard client. Requires the exact client ID and only sends provided fields.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    pronoun: Property.ShortText({ displayName: 'Pronoun', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Optional Boulevard CustomFieldInput array.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { clientId: string; firstName?: string; lastName?: string; email?: string; mobilePhone?: string; dateOfBirth?: string; pronoun?: string; externalId?: string; customFields?: unknown }
    return boulevardGraphql(getAuth(context.auth), `mutation UpdateClient($input: UpdateClientInput!) {
      updateClient(input: $input) {
        client { ${clientFields} firstName lastName dob pronoun }
      }
    }`, { input: compactObject({ id: props.clientId, firstName: props.firstName, lastName: props.lastName, email: props.email, mobilePhone: props.mobilePhone, dob: props.dateOfBirth, pronoun: props.pronoun, externalId: props.externalId, customFields: props.customFields }) })
  },
})

const createClientNoteAction = createAction({
  name: 'create_client_note',
  displayName: 'Create Client Note',
  description: 'Create a Boulevard note on a specific client.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    text: Property.LongText({ displayName: 'Note Text', required: true }),
  },
  async run(context) {
    const { clientId, text } = context.propsValue as { clientId: string; text: string }
    return boulevardGraphql(getAuth(context.auth), `mutation CreateClientNote($input: CreateClientNoteInput!) {
      createClientNote(input: $input) {
        note { id text }
      }
    }`, { input: { clientId, text } })
  },
})

const updateClientMarketingSettingsAction = createAction({
  name: 'update_client_marketing_settings',
  displayName: 'Update Client Marketing Settings',
  description: 'Update email, SMS, and push marketing settings for one Boulevard client and reminder type.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    type: Property.ShortText({ displayName: 'Reminder Type', description: 'Boulevard ReminderType enum value.', required: true }),
    email: Property.Checkbox({ displayName: 'Email Enabled', required: false }),
    sms: Property.Checkbox({ displayName: 'SMS Enabled', required: false }),
    push: Property.Checkbox({ displayName: 'Push Enabled', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { clientId: string; type: string; email?: boolean; sms?: boolean; push?: boolean }
    return boulevardGraphql(getAuth(context.auth), `mutation UpdateClientMarketingSettings($input: UpdateClientMarketingSettingsInput!) {
      updateClientMarketingSettings(input: $input) {
        marketingSetting { type email sms push }
      }
    }`, { input: compactObject({ id: props.clientId, type: props.type, email: props.email, sms: props.sms, push: props.push }) })
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List Boulevard appointments for a location.',
  requireAuth: true,
  props: {
    locationId: Property.ShortText({ displayName: 'Location ID', required: true }),
    first: Property.Number({ displayName: 'First', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { locationId: string; first?: number; after?: string }
    return boulevardGraphql(getAuth(context.auth), `query ListAppointments($locationId: ID!, $first: Int, $after: String) {
      appointments(locationId: $locationId, first: $first, after: $after) {
        edges { cursor node { ${appointmentFields} client { id name email mobilePhone } location { id name } } }
        pageInfo { hasNextPage endCursor }
      }
    }`, props)
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Get a Boulevard appointment by GraphQL ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const { appointmentId } = context.propsValue as { appointmentId: string }
    return boulevardGraphql(getAuth(context.auth), `query GetAppointment($id: ID!) {
      appointment(id: $id) {
        ${appointmentFields}
        client { ${clientFields} }
        location { ${locationFields} }
      }
    }`, { id: appointmentId })
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update Boulevard appointment notes, custom fields, or state for a specific appointment ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    state: Property.StaticDropdown({ displayName: 'State', required: false, options: { options: appointmentStates } }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Optional Boulevard CustomFieldInput array.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { appointmentId: string; notes?: string; state?: string; customFields?: unknown }
    return boulevardGraphql(getAuth(context.auth), `mutation UpdateAppointment($input: UpdateAppointmentInput!) {
      updateAppointment(input: $input) {
        appointment { ${appointmentFields} }
      }
    }`, { input: compactObject({ id: props.appointmentId, notes: props.notes, state: props.state, customFields: props.customFields }) })
  },
})

const confirmAppointmentAction = createAction({
  name: 'confirm_appointment',
  displayName: 'Confirm Appointment',
  description: 'Confirm a Boulevard appointment and update its state to confirmed.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const { appointmentId } = context.propsValue as { appointmentId: string }
    return boulevardGraphql(getAuth(context.auth), `mutation ConfirmAppointment($input: ConfirmAppointmentInput!) {
      confirmAppointment(input: $input) {
        appointment { ${appointmentFields} }
      }
    }`, { input: { id: appointmentId } })
  },
})

const cancelAppointmentAction = createAction({
  name: 'cancel_appointment',
  displayName: 'Cancel Appointment',
  description: 'Cancel a Boulevard appointment by exact appointment ID. This changes the appointment state to canceled.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    reason: Property.StaticDropdown({ displayName: 'Cancellation Reason', required: true, options: { options: appointmentCancellationReasons } }),
    notifyClient: Property.Checkbox({ displayName: 'Notify Client', required: false }),
    notes: Property.LongText({ displayName: 'Cancellation Notes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { appointmentId: string; reason: string; notifyClient?: boolean; notes?: string }
    return boulevardGraphql(getAuth(context.auth), `mutation CancelAppointment($input: CancelAppointmentInput!) {
      cancelAppointment(input: $input) {
        appointment { ${appointmentFields} }
      }
    }`, { input: compactObject({ id: props.appointmentId, reason: props.reason, notifyClient: props.notifyClient, notes: props.notes }) })
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List Boulevard services.',
  requireAuth: true,
  props: {
    first: Property.Number({ displayName: 'First', required: false, defaultValue: 50 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { first?: number; after?: string }
    return boulevardGraphql(getAuth(context.auth), `query ListServices($first: Int, $after: String) {
      services(first: $first, after: $after) {
        edges { cursor node { id name description duration } }
        pageInfo { hasNextPage endCursor }
      }
    }`, props)
  },
})

const createReportExportAction = createAction({
  name: 'create_report_export',
  displayName: 'Create Report Export',
  description: 'Create a Boulevard report export for a configured report ID.',
  requireAuth: true,
  props: {
    reportId: Property.ShortText({ displayName: 'Report ID', required: true }),
    parameters: Property.Json({ displayName: 'Parameters', description: 'Report-specific GraphQL input parameters.', required: false }),
  },
  async run(context) {
    const { reportId, parameters } = context.propsValue as { reportId: string; parameters?: JsonObject }
    return boulevardGraphql(getAuth(context.auth), `mutation CreateReportExport($input: CreateReportExportInput!) {
      createReportExport(input: $input) {
        reportExport { id status url createdAt }
      }
    }`, { input: compactObject({ reportId, parameters }) })
  },
})

const createAccountCreditAdjustmentAction = createAction({
  name: 'create_account_credit_adjustment',
  displayName: 'Create Account Credit Adjustment',
  description: 'Debit or credit a Boulevard client account balance. Positive balance delta credits; negative debits.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    locationId: Property.ShortText({ displayName: 'Location ID', required: true }),
    staffId: Property.ShortText({ displayName: 'Staff ID', required: true }),
    balanceDelta: Property.Number({ displayName: 'Balance Delta', description: 'Integer amount in Boulevard minor units; positive credits and negative debits.', required: true }),
    adjustmentReason: Property.ShortText({ displayName: 'Adjustment Reason', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { clientId: string; locationId: string; staffId: string; balanceDelta: number; adjustmentReason?: string }
    return boulevardGraphql(getAuth(context.auth), `mutation CreateAccountCreditAdjustment($input: CreateAccountCreditAdjustmentInput!) {
      createAccountCreditAdjustment(input: $input) {
        client { ${clientFields} }
      }
    }`, { input: compactObject({ id: props.clientId, locationId: props.locationId, staffId: props.staffId, balanceDelta: props.balanceDelta, adjustmentReason: props.adjustmentReason }) })
  },
})

const createGiftCardAction = createAction({
  name: 'create_gift_card',
  displayName: 'Create Gift Card',
  description: 'Create a Boulevard gift card and initial balance order.',
  requireAuth: true,
  props: {
    code: Property.ShortText({ displayName: 'Gift Card Code', required: true }),
    amount: Property.Number({ displayName: 'Initial Amount', description: 'Amount in Boulevard money units/minor units as configured by their API.', required: true }),
    locationId: Property.ShortText({ displayName: 'Location ID', required: true }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    note: Property.LongText({ displayName: 'Order Note', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { code: string; amount: number; locationId: string; clientId?: string; note?: string }
    return boulevardGraphql(getAuth(context.auth), `mutation CreateGiftCard($input: CreateGiftCardInput!) {
      createGiftCard(input: $input) {
        giftCard { id code }
      }
    }`, { input: compactObject({ code: props.code, amount: props.amount, locationId: props.locationId, clientId: props.clientId, note: props.note }) })
  },
})

const createGiftCardBalanceAdjustmentAction = createAction({
  name: 'create_gift_card_balance_adjustment',
  displayName: 'Create Gift Card Balance Adjustment',
  description: 'Debit or credit a Boulevard gift card balance. Use an idempotency key to deduplicate retries.',
  requireAuth: true,
  props: {
    giftCardId: Property.ShortText({ displayName: 'Gift Card ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', description: 'Positive credits the card; negative debits it.', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', description: 'Boulevard deduplicates repeated requests with the same key.', required: false }),
    adjustmentReason: Property.ShortText({ displayName: 'Adjustment Reason', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    productId: Property.ShortText({ displayName: 'Product ID', description: 'Required by Boulevard when debiting against a product.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { giftCardId: string; amount: number; idempotencyKey?: string; adjustmentReason?: string; note?: string; productId?: string }
    return boulevardGraphql(getAuth(context.auth), `mutation CreateGiftCardBalanceAdjustment($input: CreateGiftCardBalanceAdjustmentInput!) {
      createGiftCardBalanceAdjustment(input: $input) {
        giftCard { id code }
      }
    }`, { input: compactObject({ giftCardId: props.giftCardId, amount: props.amount, idempotencyKey: props.idempotencyKey, adjustmentReason: props.adjustmentReason, note: props.note, productId: props.productId }) })
  },
})

function webhookTrigger(name: string, displayName: string, description: string, sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData,
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      return [context.payload.body]
    },
  })
}

const appointmentCreatedTrigger = webhookTrigger(
  'appointment_created',
  'Appointment Created',
  'Receives a Boulevard appointment created webhook. Create the subscription in Boulevard using this trigger URL.',
  { eventType: 'appointment.created', businessId: 'business-id', appointmentId: 'appointment-id' },
)

const appointmentCanceledTrigger = webhookTrigger(
  'appointment_canceled',
  'Appointment Canceled',
  'Receives a Boulevard appointment canceled webhook. Create the subscription in Boulevard using this trigger URL.',
  { eventType: 'appointment.canceled', businessId: 'business-id', appointmentId: 'appointment-id' },
)

const clientCreatedTrigger = webhookTrigger(
  'client_created',
  'Client Created',
  'Receives a Boulevard client created webhook. Create the subscription in Boulevard using this trigger URL.',
  { eventType: 'client.created', businessId: 'business-id', clientId: 'client-id' },
)

export const boulevard = createPiece({
  displayName: 'Boulevard',
  description: 'Salon and med-spa client, appointment, location, service, report export, and webhook operations through Boulevard Admin API.',
  logoUrl: 'https://weavz.io/integrations/boulevard.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Boulevard Admin API',
    description: 'Boulevard Admin API app key, secret key, and business ID. The secret key is used only to sign Boulevard requests.',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Application Key', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
      businessId: Property.ShortText({ displayName: 'Business ID', required: true }),
      adminApiUrl: Property.ShortText({ displayName: 'Admin API URL', required: false, defaultValue: DEFAULT_ADMIN_API_URL }),
    },
  }),
  actions: [
    listLocationsAction,
    listClientsAction,
    getClientAction,
    createClientAction,
    updateClientAction,
    createClientNoteAction,
    updateClientMarketingSettingsAction,
    listAppointmentsAction,
    getAppointmentAction,
    updateAppointmentAction,
    confirmAppointmentAction,
    cancelAppointmentAction,
    listServicesAction,
    createReportExportAction,
    createAccountCreditAdjustmentAction,
    createGiftCardAction,
    createGiftCardBalanceAdjustmentAction,
  ],
  triggers: [appointmentCreatedTrigger, appointmentCanceledTrigger, clientCreatedTrigger],
})
