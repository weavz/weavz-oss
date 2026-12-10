import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

function addParams(params: URLSearchParams, props: JsonRecord, keys: string[]) {
  for (const key of keys) {
    const value = props[key]
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
}

async function request(auth: unknown, path: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.trustcloud.ai${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'TrustCloud API key')}`,
      'x-trustcloud-api-version': '1',
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`TrustCloud API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const paging = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
}

function listAction(name: string, displayName: string, path: string, description: string, extraProps: Record<string, unknown> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { ...paging, ...extraProps },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const params = new URLSearchParams()
      addParams(params, props, Object.keys(props))
      return request(context.auth, `${path}?${params}`)
    },
  })
}

function getAction(name: string, displayName: string, path: string, idLabel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: idLabel, required: true }) },
    async run(context) {
      return request(context.auth, `${path}/${encodeURIComponent((context.propsValue as { id: string }).id)}`)
    },
  })
}

const getControlTests = createAction({
  name: 'get_control_tests',
  displayName: 'Get Control Tests',
  description: 'Retrieve tests associated with a TrustCloud control.',
  requireAuth: true,
  props: { controlId: Property.ShortText({ displayName: 'Control ID', required: true }) },
  async run(context) {
    return request(context.auth, `/controls/${encodeURIComponent((context.propsValue as { controlId: string }).controlId)}/tests`)
  },
})

const getVendorSystems = createAction({
  name: 'get_vendor_systems',
  displayName: 'Get Vendor Systems',
  description: 'Retrieve systems associated with a TrustCloud vendor.',
  requireAuth: true,
  props: { vendorId: Property.ShortText({ displayName: 'Vendor ID', required: true }) },
  async run(context) {
    return request(context.auth, `/vendors/${encodeURIComponent((context.propsValue as { vendorId: string }).vendorId)}/systems`)
  },
})

const submitLinkEvidence = createAction({
  name: 'submit_link_evidence',
  displayName: 'Submit Link Evidence',
  description: 'Submit URL evidence to a TrustCloud test.',
  requireAuth: true,
  props: {
    testId: Property.ShortText({ displayName: 'Test ID', required: true }),
    url: Property.ShortText({ displayName: 'Evidence URL', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    evidenceDate: Property.ShortText({ displayName: 'Evidence Date', description: 'Use the date format expected by TrustCloud, such as YYYY/MM/DD.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { testId: string }
    return request(context.auth, `/tests/${encodeURIComponent(props.testId)}/evidence`, {
      method: 'POST',
      body: JSON.stringify({ type: 'link', url: props.url, description: props.description, evidenceDate: props.evidenceDate }),
    })
  },
})

const completeTest = createAction({
  name: 'complete_test',
  displayName: 'Complete Test',
  description: 'Execute a TrustCloud test attestation with pass/fail answer and optional comment.',
  requireAuth: true,
  props: {
    testId: Property.ShortText({ displayName: 'Test ID', required: true }),
    answer: Property.StaticDropdown({ displayName: 'Answer', required: true, options: { options: [{ label: 'Pass', value: 'yes' }, { label: 'Fail', value: 'no' }] } }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
    confirmComplete: Property.Checkbox({ displayName: 'Confirm Complete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { testId: string; confirmComplete?: boolean }
    if (props.confirmComplete !== true) throw new Error('Confirm Complete must be checked.')
    return request(context.auth, `/tests/${encodeURIComponent(props.testId)}/execute`, {
      method: 'POST',
      body: JSON.stringify({ answer: props.answer, comment: props.comment }),
    })
  },
})

const testsWithEvidenceDue = createTrigger({
  name: 'tests_with_evidence_due',
  displayName: 'Tests With Evidence Due',
  description: 'Poll TrustCloud tests filtered by evidence status/due date.',
  type: TriggerStrategy.POLLING,
  props: {
    evidenceStatus: Property.StaticDropdown({
      displayName: 'Evidence Status',
      required: false,
      defaultValue: 'due',
      options: { options: ['missing', 'due', 'outdated', 'up_to_date', 'not_required'].map(value => ({ label: value, value })) },
    }),
    evidenceDueByDate: Property.ShortText({ displayName: 'Evidence Due By Date', description: 'YYYY-MM-DD', required: false }),
    evidenceDueByDays: Property.Number({ displayName: 'Evidence Due By Days', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  sampleData: { id: 'test-id', evidenceStatus: 'due' },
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
    addParams(params, props, ['evidenceStatus', 'evidenceDueByDate', 'evidenceDueByDays', 'limit', 'page'])
    const result = await request(context.auth, `/tests?${params}`) as unknown
    return Array.isArray(result) ? result : Array.isArray((result as { data?: unknown[] }).data) ? (result as { data: unknown[] }).data : []
  },
})

export const trustcloud = createPiece({
  displayName: 'TrustCloud',
  description: 'Trust program APIs for controls, tests, evidence, vendors, systems, policies, and inventories.',
  logoUrl: 'https://weavz.io/integrations/trustcloud.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'TrustCloud API Key',
    description: 'TrustCloud JWT/API key used as a Bearer token.',
    required: true,
  }),
  actions: [
    listAction('list_controls', 'List Controls', '/controls', 'List TrustCloud controls.'),
    getAction('get_control', 'Get Control', '/controls', 'Control ID', 'Get a TrustCloud control by ID.'),
    getControlTests,
    listAction('list_tests', 'List Tests', '/tests', 'List TrustCloud tests with evidence and status filters.', {
      evidenceStatus: Property.StaticDropdown({ displayName: 'Evidence Status', required: false, options: { options: ['missing', 'due', 'outdated', 'up_to_date', 'not_required'].map(value => ({ label: value, value })) } }),
      testStatus: Property.StaticDropdown({ displayName: 'Test Status', required: false, options: { options: ['available', 'in_progress', 'excluded'].map(value => ({ label: value, value })) } }),
      evidenceDueByDate: Property.ShortText({ displayName: 'Evidence Due By Date', required: false }),
      evidenceDueByDays: Property.Number({ displayName: 'Evidence Due By Days', required: false }),
    }),
    getAction('get_test', 'Get Test', '/tests', 'Test ID', 'Get a TrustCloud test by ID.'),
    submitLinkEvidence,
    completeTest,
    listAction('list_vendors', 'List Vendors', '/vendors', 'List TrustCloud vendors.'),
    getAction('get_vendor', 'Get Vendor', '/vendors', 'Vendor ID', 'Get a TrustCloud vendor by ID.'),
    getVendorSystems,
    listAction('list_systems', 'List Systems', '/systems', 'List TrustCloud systems.'),
    listAction('list_policies', 'List Policies', '/policies', 'List TrustCloud policies.'),
    listAction('list_inventories', 'List Inventories', '/inventories', 'List TrustCloud inventories.'),
  ],
  triggers: [testsWithEvidenceDue],
})
