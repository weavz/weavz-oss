import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type SecureframeAuth = { apiKey: string; apiSecret: string; region?: 'us' | 'uk' }
type JsonRecord = Record<string, unknown>

function auth(context: { auth: unknown }): SecureframeAuth {
  const props = customAuthProps<SecureframeAuth>(context.auth, 'Secureframe API key and secret')
  if (!props.apiKey?.trim() || !props.apiSecret?.trim()) throw new Error('Secureframe API key and secret are required.')
  return { apiKey: props.apiKey.trim(), apiSecret: props.apiSecret.trim(), region: props.region === 'uk' ? 'uk' : 'us' }
}

function baseUrl(value: SecureframeAuth) {
  return value.region === 'uk' ? 'https://api-uk.secureframe.com' : 'https://api.secureframe.com'
}

function addParams(params: URLSearchParams, props: JsonRecord, names: string[]) {
  for (const name of names) {
    const value = props[name]
    if (value !== undefined && value !== null && value !== '') params.set(name, String(value))
  }
}

async function request(value: SecureframeAuth, path: string, init: RequestInit = {}) {
  const response = await fetch(`${baseUrl(value)}${path}`, {
    ...init,
    headers: {
      Authorization: `${value.apiKey} ${value.apiSecret}`,
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Secureframe API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const pagedProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
  q: Property.ShortText({ displayName: 'Lucene Search', required: false }),
  relationships: Property.Checkbox({ displayName: 'Include Relationships', required: false, defaultValue: false }),
}

function listAction(name: string, displayName: string, resource: string, description: string, includeDescription?: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...pagedProps,
      include: Property.ShortText({ displayName: 'Include', description: includeDescription ?? 'Comma-delimited relationships to include.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const params = new URLSearchParams()
      addParams(params, props, ['page', 'per_page', 'q', 'include'])
      if (props.relationships) params.set('relationships', 'true')
      return request(auth(context), `/${resource}?${params}`)
    },
  })
}

function getAction(name: string, displayName: string, resource: string, description: string, includeDescription?: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'ID', required: true }),
      include: Property.ShortText({ displayName: 'Include', description: includeDescription ?? 'Comma-delimited relationships to include.', required: false }),
      relationships: Property.Checkbox({ displayName: 'Include Relationships', required: false, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord & { id: string }
      const params = new URLSearchParams()
      addParams(params, props, ['include'])
      if (props.relationships) params.set('relationships', 'true')
      return request(auth(context), `/${resource}/${encodeURIComponent(props.id)}?${params}`)
    },
  })
}

const uploadTestEvidence = createAction({
  name: 'upload_test_evidence',
  displayName: 'Upload Test Evidence',
  description: 'Upload a file as evidence to a Secureframe test using the official multipart evidence endpoint.',
  requireAuth: true,
  props: {
    testId: Property.ShortText({ displayName: 'Test ID', required: true }),
    file: Property.File({ displayName: 'Evidence File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    activity_completion: Property.ShortText({ displayName: 'Activity Completion Date', description: 'Optional YYYY-MM-DD date.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { testId: string; filename?: string; activity_completion?: string }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename ?? 'evidence' })
    const form = new FormData()
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), props.filename ?? resolved.filename ?? 'evidence')
    const params = new URLSearchParams()
    if (props.activity_completion) params.set('activity_completion', props.activity_completion)
    return request(auth(context), `/tests/${encodeURIComponent(props.testId)}/evidences?${params}`, { method: 'POST', body: form })
  },
})

const updateTest = createAction({
  name: 'update_test',
  displayName: 'Update Test',
  description: 'Enable, disable, or update due dates/justification for a Secureframe test.',
  requireAuth: true,
  props: {
    testId: Property.ShortText({ displayName: 'Test ID', required: true }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: false }),
    disabled_justification: Property.LongText({ displayName: 'Disabled Justification', required: false }),
    next_due_date: Property.ShortText({ displayName: 'Next Due Date', description: 'ISO-8601 datetime.', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { testId: string; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked.')
    const params = new URLSearchParams()
    addParams(params, props, ['disabled_justification', 'next_due_date'])
    if (props.enabled !== undefined) params.set('enabled', String(props.enabled))
    return request(auth(context), `/tests/${encodeURIComponent(props.testId)}?${params}`, { method: 'PUT' })
  },
})

const archiveTprmVendor = createAction({
  name: 'archive_tprm_vendor',
  displayName: 'Archive TPRM Vendor',
  description: 'Archive a Third Party Risk Management vendor by ID.',
  requireAuth: true,
  props: {
    vendorId: Property.ShortText({ displayName: 'Vendor ID', required: true }),
    confirmArchive: Property.Checkbox({ displayName: 'Confirm Archive', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { vendorId: string; confirmArchive?: boolean }
    if (props.confirmArchive !== true) throw new Error('Confirm Archive must be checked.')
    return request(auth(context), `/tprm/vendors/${encodeURIComponent(props.vendorId)}/archive`, { method: 'PUT' })
  },
})

const updateTrustCenterRequest = createAction({
  name: 'update_trust_center_request',
  displayName: 'Update Trust Center Request',
  description: 'Approve/reject Secureframe Trust Center resource requests and send an optional custom response.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
    approve_all_resources: Property.Checkbox({ displayName: 'Approve All Resources', required: false }),
    approved_trust_center_resource_request_ids: Property.Json({ displayName: 'Approved Resource Request IDs', description: 'Array of resource request UUIDs. Empty array rejects the request.', required: false }),
    custom_response: Property.LongText({ displayName: 'Custom Response', required: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { requestId: string; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked.')
    const params = new URLSearchParams()
    if (props.approve_all_resources !== undefined) params.set('approve_all_resources', String(props.approve_all_resources))
    if (Array.isArray(props.approved_trust_center_resource_request_ids)) {
      for (const id of props.approved_trust_center_resource_request_ids) params.append('approved_trust_center_resource_request_ids[]', String(id))
    }
    if (props.custom_response) params.set('custom_response', String(props.custom_response))
    return request(auth(context), `/trust_center_requests/${encodeURIComponent(props.requestId)}?${params}`, { method: 'PUT' })
  },
})

const newTrustCenterRequests = createTrigger({
  name: 'new_trust_center_requests',
  displayName: 'New Trust Center Requests',
  description: 'Poll Secureframe Trust Center requests and emit matching requests. Use a Lucene query such as reviewed:false to narrow events.',
  type: TriggerStrategy.POLLING,
  props: {
    q: Property.ShortText({ displayName: 'Lucene Search', required: false, defaultValue: 'reviewed:false' }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  sampleData: { data: [{ id: 'request-id', type: 'trust_center_request' }] },
  async onEnable(context) {
    await context.store.put('seen', true)
  },
  async onDisable(context) {
    await context.store.delete('seen')
  },
  async run(context) {
    if (!(await context.store.get('seen'))) return []
    const props = context.propsValue as JsonRecord
    const params = new URLSearchParams()
    addParams(params, { ...props, page: 1 }, ['page', 'per_page', 'q'])
    const data = await request(auth(context), `/trust_center_requests?${params}`) as { data?: unknown[] }
    return Array.isArray(data.data) ? data.data : []
  },
})

export const secureframe = createPiece({
  displayName: 'Secureframe',
  description: 'Security compliance controls, risks, tests, evidence, vendors, and Trust Center request workflows.',
  logoUrl: 'https://weavz.io/integrations/secureframe.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Secureframe API Key',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', required: true }),
      region: Property.StaticDropdown({ displayName: 'Region', required: true, defaultValue: 'us', options: { options: [{ label: 'US', value: 'us' }, { label: 'UK', value: 'uk' }] } }),
    },
  }),
  actions: [
    listAction('list_controls', 'List Controls', 'controls', 'List Secureframe controls with optional Lucene filters.', 'author,owner'),
    getAction('get_control', 'Get Control', 'controls', 'Get a Secureframe control by ID.', 'author,owner'),
    listAction('list_risks', 'List Risks', 'risks', 'List Secureframe risks with optional Lucene filters.', 'owner'),
    getAction('get_risk', 'Get Risk', 'risks', 'Get a Secureframe risk by ID.', 'owner'),
    listAction('list_tests', 'List Tests', 'tests', 'List Secureframe tests with optional Lucene filters.', 'enabled_field_updated_by,owner,promoted_by'),
    getAction('get_test', 'Get Test', 'tests', 'Get a Secureframe test by ID.', 'enabled_field_updated_by,owner,promoted_by'),
    uploadTestEvidence,
    updateTest,
    listAction('list_tprm_vendors', 'List TPRM Vendors', 'tprm/vendors', 'List Secureframe Third Party Risk Management vendors.', 'vendor_risk_subassessment_responses'),
    getAction('get_tprm_vendor', 'Get TPRM Vendor', 'tprm/vendors', 'Get a Secureframe Third Party Risk Management vendor by ID.', 'vendor_risk_subassessment_responses'),
    archiveTprmVendor,
    listAction('list_trust_center_requests', 'List Trust Center Requests', 'trust_center_requests', 'List Secureframe Trust Center requests.', 'trust_center_resource_requests'),
    getAction('get_trust_center_request', 'Get Trust Center Request', 'trust_center_requests', 'Get a Secureframe Trust Center request by ID.', 'trust_center_resource_requests'),
    updateTrustCenterRequest,
  ],
  triggers: [newTrustCenterRequests],
})
