import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

const DEFAULT_BASE_URL = 'https://api.nowcerts.com/api'
const DEFAULT_CLIENT_ID = 'ngAuthApp'

type JsonObject = Record<string, unknown>

type NowCertsAuth = {
  accessToken?: string
  username?: string
  password?: string
  clientId?: string
  baseUrl?: string
}

type NowCertsRequestOptions = {
  method?: string
  query?: Record<string, string | number | boolean | undefined>
  body?: JsonObject
}

function normalizeBaseUrl(value?: string) {
  const baseUrl = (value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  if (!baseUrl) return DEFAULT_BASE_URL
  return baseUrl
}

function cleanPath(path: string) {
  return path.startsWith('/') ? path : `/${path}`
}

function compactObject(input: JsonObject) {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function getAccessToken(auth: unknown) {
  const props = customAuthProps<NowCertsAuth>(auth, 'NowCerts authentication')
  const token = props.accessToken?.trim()
  if (token) return token

  const username = props.username?.trim()
  const password = props.password?.trim()
  if (!username || !password) {
    throw new Error('Provide either a NowCerts access token or username and password for the documented token endpoint.')
  }

  const form = new URLSearchParams()
  form.set('grant_type', 'password')
  form.set('username', username)
  form.set('password', password)
  form.set('client_id', props.clientId?.trim() || DEFAULT_CLIENT_ID)

  const response = await fetch(`${normalizeBaseUrl(props.baseUrl)}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  })
  const data = await readResponse(response) as JsonObject | string | null
  if (!response.ok) {
    throw new Error(`NowCerts token error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  if (data && typeof data === 'object' && typeof data.access_token === 'string' && data.access_token.trim()) {
    return data.access_token.trim()
  }
  throw new Error('NowCerts token response did not include access_token.')
}

async function nowcertsRequest(auth: unknown, path: string, options: NowCertsRequestOptions = {}) {
  const props = customAuthProps<NowCertsAuth>(auth, 'NowCerts authentication')
  const url = new URL(`${normalizeBaseUrl(props.baseUrl)}${cleanPath(path)}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      'Authorization': `Bearer ${await getAccessToken(auth)}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`NowCerts API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function listAction(name: string, displayName: string, description: string, path: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...extraProps,
      top: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
      skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
      query: Property.Json({
        displayName: 'Additional Query Parameters',
        description: 'Optional NowCerts query parameters for this endpoint.',
        required: false,
      }),
    },
    async run(context) {
      const props = context.propsValue as unknown as JsonObject
      const query = props.query && typeof props.query === 'object' && !Array.isArray(props.query) ? props.query as JsonObject : {}
      const filters = Object.fromEntries(Object.entries(props).filter(([key]) => !['top', 'skip', 'query'].includes(key)))
      return nowcertsRequest(context.auth, path, {
        query: compactObject({ ...query, ...filters, $top: props.top, $skip: props.skip }) as Record<string, string | number | boolean | undefined>,
      })
    },
  })
}

function bodyAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({
        displayName: 'Body',
        description: 'NowCerts payload for this endpoint.',
        required: true,
      }),
    },
    async run(context) {
      const { body } = context.propsValue as unknown as { body: JsonObject }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Body must be a JSON object.')
      return nowcertsRequest(context.auth, path, { method: 'POST', body })
    },
  })
}

const searchInsuredsAction = createAction({
  name: 'search_insureds',
  displayName: 'Search Insureds',
  description: 'Search insured/customer records by name, email, phone, or other supported NowCerts customer filters.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    query: Property.Json({ displayName: 'Additional Query Parameters', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    const query = props.query && typeof props.query === 'object' && !Array.isArray(props.query) ? props.query as JsonObject : {}
    return nowcertsRequest(context.auth, '/Customers/GetCustomers', {
      query: compactObject({ ...query, Name: props.name, Email: props.email, Phone: props.phone }) as Record<string, string | number | boolean | undefined>,
    })
  },
})

const getInsuredDetailAction = createAction({
  name: 'get_insured_detail',
  displayName: 'Get Insured Detail',
  description: 'Get a detailed NowCerts insured/customer record. Use only when the full record is needed.',
  requireAuth: true,
  props: {
    insuredId: Property.ShortText({ displayName: 'Insured ID', required: true }),
  },
  async run(context) {
    const { insuredId } = context.propsValue as unknown as { insuredId: string }
    return nowcertsRequest(context.auth, '/CustomerDetail', { query: { customerId: insuredId } })
  },
})

const getFileDirectUrlAction = createAction({
  name: 'get_file_direct_url',
  displayName: 'Get File Direct URL',
  description: 'Get a direct NowCerts file URL by file ID.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { fileId } = context.propsValue as unknown as { fileId: string }
    return nowcertsRequest(context.auth, `/Files/GetFileDirectUrl/${encodeURIComponent(fileId)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a NowCerts API endpoint with the connected bearer token.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'API path relative to the configured base URL, for example /CustomersList.',
      required: true,
    }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; query?: JsonObject; body?: JsonObject }
    return nowcertsRequest(context.auth, props.path, {
      method: props.method,
      query: props.query as Record<string, string | number | boolean | undefined> | undefined,
      body: props.body,
    })
  },
})

function nowcertsEventType(body: unknown) {
  if (!body || typeof body !== 'object') return ''
  const record = body as JsonObject
  return String(record.eventType ?? record.EventType ?? record.event_type ?? record.type ?? '').trim()
}

function nowcertsWebhookTrigger(name: string, displayName: string, expectedPrefixes: string[], sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description: `Receive NowCerts webhook payloads for ${expectedPrefixes.join(', ')} events. Configure this trigger URL in NowCerts agency webhook settings.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      setupNote: Property.MarkDown({
        value: 'In NowCerts, add this trigger URL as the agency webhook URL. NowCerts documentation lists event type values such as INSURED_INSERT, POLICY_UPDATE, QUOTE_INSERT, NOTE_INSERT, TASK_UPDATE, and CLAIM_INSERT.',
      }),
    },
    sampleData,
    async onEnable(context) {
      await context.store.put('webhookUrl', context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete('webhookUrl')
    },
    async run(context) {
      const body = context.payload.body
      const eventType = nowcertsEventType(body).toUpperCase()
      if (!eventType || expectedPrefixes.some(prefix => eventType.startsWith(prefix))) return [body]
      return []
    },
  })
}

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive any NowCerts agency webhook payload. Configure this trigger URL in NowCerts agency webhook settings.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }),
    setupNote: Property.MarkDown({
      value: 'In NowCerts, add this trigger URL as the agency webhook URL. Leave the filter empty to receive all documented NowCerts event types.',
    }),
  },
  sampleData: { eventType: 'INSURED_INSERT', id: 'insured_123', timestamp: '2026-06-21T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { eventType?: string }
    const expected = props.eventType?.trim().toUpperCase()
    const actual = nowcertsEventType(context.payload.body).toUpperCase()
    if (!expected || actual === expected) return [context.payload.body]
    return []
  },
})

export const nowcerts = createPiece({
  displayName: 'NowCerts',
  description: 'Insurance agency management for insureds, prospects, policies, quotes, claims, tasks, notes, and agency webhook events.',
  logoUrl: 'https://weavz.io/integrations/nowcerts.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Use a NowCerts bearer token, or connect with username and password through the documented token endpoint. No OAuth client secret is stored in action inputs.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({
        displayName: 'Access Token',
        description: 'Optional NowCerts bearer token. If supplied, username and password are not used.',
        required: false,
      }),
      username: Property.ShortText({
        displayName: 'Username',
        description: 'NowCerts API username for the documented token endpoint.',
        required: false,
      }),
      password: PieceAuth.SecretText({
        displayName: 'Password',
        description: 'NowCerts API password for the documented token endpoint.',
        required: false,
      }),
      clientId: Property.ShortText({
        displayName: 'Client ID',
        description: 'NowCerts token client_id. Defaults to the public client shown in the official Postman collection.',
        required: false,
        defaultValue: DEFAULT_CLIENT_ID,
      }),
      baseUrl: Property.ShortText({
        displayName: 'API Base URL',
        required: false,
        defaultValue: DEFAULT_BASE_URL,
      }),
    },
  }),
  actions: [
    searchInsuredsAction,
    listAction('list_insureds', 'List Insureds', 'List insured/customer records without downloading document bodies.', '/CustomersList'),
    getInsuredDetailAction,
    listAction('list_policies', 'List Policies', 'List policy detail records.', '/PolicyDetailList', {
      insuredId: Property.ShortText({ displayName: 'Insured ID', required: false }),
    }),
    listAction('list_tasks', 'List Tasks', 'List NowCerts tasks.', '/TasksList'),
    listAction('list_notes', 'List Notes', 'List NowCerts notes.', '/NotesList'),
    listAction('list_claims', 'List Claims', 'List NowCerts claim records.', '/ClaimsList'),
    listAction('list_insured_files', 'List Insured Files Metadata', 'List insured file metadata only; use Get File Direct URL when body access is explicitly needed.', '/Insured/GetInsuredFilesList', {
      insuredId: Property.ShortText({ displayName: 'Insured ID', required: false }),
      folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
      isInsuredVisibleFolder: Property.Checkbox({ displayName: 'Insured Visible Folder', required: false }),
    }),
    listAction('list_policy_files', 'List Policy Files Metadata', 'List policy file metadata only; use Get File Direct URL when body access is explicitly needed.', '/Policy/GetPolicyFilesList', {
      insuredId: Property.ShortText({ displayName: 'Insured ID', required: false }),
      policyId: Property.ShortText({ displayName: 'Policy ID', required: false }),
      folderId: Property.ShortText({ displayName: 'Folder ID', required: false }),
    }),
    bodyAction('create_insured', 'Create Insured', 'Create an insured/customer through the NowCerts Zapier API.', '/Zapier/InsertInsured'),
    bodyAction('create_or_update_insured', 'Create Or Update Insured', 'Create or update an insured/customer through the broader NowCerts insured insert endpoint.', '/Insured/Insert'),
    bodyAction('create_prospect', 'Create Prospect', 'Create a prospect through the NowCerts Zapier API.', '/Zapier/InsertProspect'),
    bodyAction('create_policy', 'Create Policy', 'Create a policy through the NowCerts Zapier API.', '/Zapier/InsertPolicy'),
    bodyAction('create_or_update_policy', 'Create Or Update Policy', 'Create or update a policy through the broader NowCerts policy insert endpoint.', '/Policy/Insert'),
    bodyAction('create_quote', 'Create Quote', 'Create a quote through the NowCerts Zapier API.', '/Zapier/InsertQuote'),
    bodyAction('update_quote_stage', 'Update Quote Stage', 'Update a NowCerts quote stage through the documented Zapier endpoint.', '/Zapier/UpdateQuoteStage'),
    bodyAction('create_task', 'Create Task', 'Create a task through the NowCerts Zapier API.', '/Zapier/InsertTask'),
    bodyAction('update_task', 'Update Task', 'Update a task through the NowCerts Zapier API.', '/Zapier/UpdateTask'),
    bodyAction('create_note', 'Create Note', 'Create a note through the NowCerts Zapier API.', '/Zapier/InsertNote'),
    bodyAction('create_claim', 'Create Claim', 'Create a claim through the NowCerts Zapier API.', '/Zapier/InsertClaim'),
    bodyAction('create_auto_loss_claim', 'Create Auto Loss Claim', 'Create an automobile loss claim through the NowCerts Zapier API.', '/Zapier/InsertAutomobileLossClaim'),
    bodyAction('create_general_liability_notice', 'Create General Liability Notice', 'Create a general liability notice through the NowCerts Zapier API.', '/Zapier/InsertGeneralLiabilityNotice'),
    bodyAction('create_property_loss_claim', 'Create Property Loss Claim', 'Create a property loss claim through the NowCerts Zapier API.', '/Zapier/InsertPropertyLossClaim'),
    bodyAction('create_workers_comp_claim', 'Create Workers Compensation Claim', 'Create a workers compensation claim through the NowCerts Zapier API.', '/Zapier/InsertWorkerCompensationClaim'),
    bodyAction('create_service_request_generic', 'Create Generic Service Request', 'Create a generic NowCerts service request.', '/Zapier/InsertServiceRequestsGeneric'),
    bodyAction('create_service_request_policy_change', 'Create Policy Change Service Request', 'Create a NowCerts policy change service request.', '/Zapier/InsertServiceRequestsPolicyChange'),
    bodyAction('create_service_request_add_driver', 'Create Add Driver Service Request', 'Create a NowCerts add-driver service request.', '/Zapier/InsertServiceRequestsAddDriver'),
    bodyAction('create_service_request_remove_driver', 'Create Remove Driver Service Request', 'Create a NowCerts remove-driver service request.', '/Zapier/InsertServiceRequestsRemoveDriver'),
    bodyAction('create_service_request_replace_driver', 'Create Replace Driver Service Request', 'Create a NowCerts replace-driver service request.', '/Zapier/InsertServiceRequestsReplaceDriver'),
    bodyAction('create_service_request_add_vehicle', 'Create Add Vehicle Service Request', 'Create a NowCerts add-vehicle service request.', '/Zapier/InsertServiceRequestsAddVehicle'),
    bodyAction('create_service_request_vehicle_transfer', 'Create Vehicle Transfer Service Request', 'Create a NowCerts vehicle-transfer service request.', '/Zapier/InsertServiceRequestsVehicleTransfer'),
    bodyAction('create_service_request_general', 'Create General Service Request', 'Create a NowCerts general-new service request.', '/Zapier/InsertServiceRequestsGeneralNew'),
    bodyAction('create_pending_cancellation', 'Create Pending Cancellation', 'Create a NowCerts pending cancellation record.', '/PendingCancellation/Insert'),
    bodyAction('record_quick_payment', 'Record Quick Payment', 'Create or update a NowCerts quick payment receipt.', '/Receipt/InsertOrUpdateQuickPayment'),
    bodyAction('record_take_payment', 'Record Take Payment', 'Create or update a NowCerts take-payment receipt.', '/Receipt/InsertOrUpdateTakePayment'),
    bodyAction('insert_policy_direct_billing', 'Insert Policy Direct Billing', 'Insert policy direct billing details in NowCerts.', '/Zapier/InsertPolicyDirectBilling'),
    bodyAction('insert_policy_endorsement_fee', 'Insert Policy Endorsement Fee', 'Insert a policy endorsement fee in NowCerts.', '/PolicyEndorsementFee/InsertPolicyEndorsementFee'),
    bodyAction('insert_agency_commission_payment', 'Insert Agency Commission Payment', 'Insert an agency commission payment in NowCerts.', '/PolicyEndorsementFee/InsertAgencyCommissionPayment'),
    bodyAction('delete_endorsement_records', 'Delete Endorsement Records', 'Delete NowCerts endorsement records using the documented endorsement deletion endpoint.', '/PolicyEndorsementFee/DeleteEndorsementRecords'),
    bodyAction('apply_insured_tags', 'Apply Insured Tags', 'Apply tags to a NowCerts insured/customer record.', '/Zapier/InsertTagApply'),
    bodyAction('remove_insured_tags', 'Remove Insured Tags', 'Remove tags from a NowCerts insured/customer record.', '/Zapier/RemoveInsuredTags'),
    bodyAction('apply_policy_tag', 'Apply Policy Tag', 'Apply a tag to a NowCerts policy.', '/Zapier/InsertPolicyTag'),
    bodyAction('remove_policy_tags', 'Remove Policy Tags', 'Remove tags from a NowCerts policy.', '/Zapier/RemovePolicyTags'),
    getFileDirectUrlAction,
    customApiCallAction,
  ],
  triggers: [
    webhookEventReceivedTrigger,
    nowcertsWebhookTrigger('insured_event', 'Insured Event', ['INSURED_'], { eventType: 'INSURED_INSERT', insuredId: 'insured_123' }),
    nowcertsWebhookTrigger('policy_event', 'Policy Event', ['POLICY_'], { eventType: 'POLICY_UPDATE', policyId: 'policy_123' }),
    nowcertsWebhookTrigger('quote_event', 'Quote Event', ['QUOTE_'], { eventType: 'QUOTE_INSERT', quoteId: 'quote_123' }),
    nowcertsWebhookTrigger('task_event', 'Task Event', ['TASK_'], { eventType: 'TASK_UPDATE', taskId: 'task_123' }),
    nowcertsWebhookTrigger('note_event', 'Note Event', ['NOTE_'], { eventType: 'NOTE_INSERT', noteId: 'note_123' }),
    nowcertsWebhookTrigger('claim_event', 'Claim Event', ['CLAIM_'], { eventType: 'CLAIM_INSERT', claimId: 'claim_123' }),
  ],
})
