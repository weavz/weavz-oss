import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type ComplyAdvantageAuth = { apiKey: string; region?: string }

function baseUrl(region?: string): string {
  if (region === 'us') return 'https://api.us.complyadvantage.com'
  if (region === 'apac') return 'https://api.ap.complyadvantage.com'
  return 'https://api.complyadvantage.com'
}

function auth(context: { auth: unknown }): ComplyAdvantageAuth {
  const auth = customAuthProps<ComplyAdvantageAuth>(context.auth, 'ComplyAdvantage authentication')
  if (!auth.apiKey) throw new Error('ComplyAdvantage API key is required.')
  return auth
}

async function complyRequest(auth: ComplyAdvantageAuth, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(`${baseUrl(auth.region)}${path}`, {
    method,
    headers: {
      Authorization: `Token ${auth.apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`ComplyAdvantage API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const createSearch = createAction({
  name: 'create_search',
  displayName: 'Create Screening Search',
  description: 'Screen a person, company, organization, vessel, or aircraft for sanctions, PEP, warnings, and adverse media.',
  requireAuth: true,
  props: {
    searchTerm: Property.ShortText({ displayName: 'Search Term', required: true }),
    entityType: Property.StaticDropdown({
      displayName: 'Entity Type',
      required: true,
      defaultValue: 'person',
      options: { options: [
        { label: 'Person', value: 'person' },
        { label: 'Company', value: 'company' },
        { label: 'Organisation', value: 'organisation' },
        { label: 'Vessel', value: 'vessel' },
        { label: 'Aircraft', value: 'aircraft' },
      ] },
    }),
    types: Property.Json({ displayName: 'Screening Types', description: 'Array such as ["sanction","pep","warning","adverse-media"].', required: true }),
    birthYear: Property.ShortText({ displayName: 'Birth Year', required: false }),
    countryCodes: Property.Json({ displayName: 'Country Codes', description: 'Optional array of country codes.', required: false }),
    fuzziness: Property.Number({ displayName: 'Fuzziness', required: false }),
    searchProfile: Property.ShortText({ displayName: 'Search Profile Slug', required: false }),
    tags: Property.Json({ displayName: 'Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return complyRequest(auth(context), '/searches', 'POST', {
      search_term: props.searchTerm,
      filters: {
        entity_type: props.entityType,
        types: props.types,
        ...(props.birthYear ? { birth_year: props.birthYear } : {}),
        ...(props.countryCodes ? { country_codes: props.countryCodes } : {}),
        ...(props.fuzziness !== undefined ? { fuzziness: props.fuzziness } : {}),
      },
      ...(props.searchProfile ? { search_profile: props.searchProfile } : {}),
      ...(props.tags ? { tags: props.tags } : {}),
    })
  },
})

const getSearch = createAction({
  name: 'get_search',
  displayName: 'Get Search',
  description: 'Retrieve a screening search and its matches by ID.',
  requireAuth: true,
  props: { searchId: Property.ShortText({ displayName: 'Search ID', required: true }) },
  async run(context) {
    return complyRequest(auth(context), `/searches/${encodeURIComponent((context.propsValue as { searchId: string }).searchId)}`)
  },
})

const updateSearch = createAction({
  name: 'update_search',
  displayName: 'Update Search',
  description: 'Update screening search fields such as tags, assignee, or match status using official ComplyAdvantage fields.',
  requireAuth: true,
  props: {
    searchId: Property.ShortText({ displayName: 'Search ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { searchId: string; fields: unknown }
    return complyRequest(auth(context), `/searches/${encodeURIComponent(props.searchId)}`, 'PATCH', props.fields)
  },
})

const listCases = createAction({
  name: 'list_cases',
  displayName: 'List Cases',
  description: 'List compliance cases with optional narrow filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    assigneeId: Property.ShortText({ displayName: 'Assignee ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { status?: string; assigneeId?: string; limit?: number; offset?: number }
    const params = new URLSearchParams()
    if (props.status) params.set('status', props.status)
    if (props.assigneeId) params.set('assignee_id', props.assigneeId)
    params.set('limit', String(Math.min(Math.max(props.limit ?? 50, 1), 100)))
    params.set('offset', String(Math.max(props.offset ?? 0, 0)))
    return complyRequest(auth(context), `/cases?${params}`)
  },
})

const getCase = createAction({
  name: 'get_case',
  displayName: 'Get Case',
  description: 'Retrieve a specific compliance case by ID.',
  requireAuth: true,
  props: { caseId: Property.ShortText({ displayName: 'Case ID', required: true }) },
  async run(context) {
    return complyRequest(auth(context), `/cases/${encodeURIComponent((context.propsValue as { caseId: string }).caseId)}`)
  },
})

const updateCase = createAction({
  name: 'update_case',
  displayName: 'Update Case',
  description: 'Update or transition a compliance case using official case fields.',
  requireAuth: true,
  props: {
    caseId: Property.ShortText({ displayName: 'Case ID', required: true }),
    fields: Property.Json({ displayName: 'Fields', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { caseId: string; fields: unknown; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update must be checked.')
    return complyRequest(auth(context), `/cases/${encodeURIComponent(props.caseId)}`, 'PATCH', props.fields)
  },
})

const webhookEvent = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive ComplyAdvantage search and monitored-search webhook events configured in ComplyAdvantage.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: { event_type: 'search_status_updated', search_id: 123 },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [(context.payload as { body?: unknown })?.body ?? context.payload]
  },
})

export const complyadvantage = createPiece({
  displayName: 'ComplyAdvantage',
  description: 'AML screening, sanctions/adverse-media searches, monitoring signals, and compliance case workflows.',
  logoUrl: 'https://weavz.io/integrations/complyadvantage.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'ComplyAdvantage API Key',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: true,
        defaultValue: 'eu',
        options: { options: [{ label: 'EU', value: 'eu' }, { label: 'US', value: 'us' }, { label: 'APAC', value: 'apac' }] },
      }),
    },
  }),
  actions: [createSearch, getSearch, updateSearch, listCases, getCase, updateCase],
  triggers: [webhookEvent],
})
