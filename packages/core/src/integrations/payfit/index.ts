import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

type PayfitAuth = {
  apiKey: string
  companyId: string
}

const BASE_URL = 'https://partner-api.payfit.com'
const INTROSPECT_URL = 'https://oauth.payfit.com/introspect'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonRecord): JsonRecord {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function encodeSegment(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function appendQuery(url: URL, query: JsonRecord = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function boundedNumber(value: unknown, fallback: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

function requireConfirmation(value: unknown, action: string): void {
  if (value !== true) throw new Error(`Confirm ${action} before running this action.`)
}

function payfitAuth(auth: unknown): PayfitAuth {
  const props = customAuthProps<PayfitAuth>(auth, 'PayFit authentication')
  if (!props.apiKey || !props.companyId) throw new Error('PayFit API key and company ID are required.')
  return props
}

function extractItems(value: unknown, keys: string[]): JsonRecord[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const record = value as JsonRecord
  for (const key of keys) {
    const nested = record[key]
    if (Array.isArray(nested)) return nested.filter((item): item is JsonRecord => !!item && typeof item === 'object' && !Array.isArray(item))
  }
  return []
}

function timestampOf(item: JsonRecord, fields: string[]): string | null {
  for (const field of fields) {
    const value = item[field]
    if (typeof value === 'string' && value) return value
  }
  return null
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

async function payfitRequest<T = unknown>(
  auth: PayfitAuth,
  path: string,
  options: { method?: string; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.apiKey}`,
    Accept: 'application/json',
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`PayFit API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data as T
}

const introspectTokenAction = createAction({
  name: 'introspect_token',
  displayName: 'Introspect Token',
  description: 'Return the PayFit token introspection payload, including company_id when available.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = payfitAuth(context.auth)
    const response = await fetch(INTROSPECT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ token: auth.apiKey }),
    })
    const data = await readResponse(response)
    if (!response.ok) {
      throw new Error(`PayFit introspection error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
    }
    return data
  },
})

const listCollaboratorsAction = createAction({
  name: 'list_collaborators',
  displayName: 'List Collaborators',
  description: 'List PayFit collaborators for the configured company.',
  requireAuth: true,
  props: {
    nextPageToken: Property.ShortText({ displayName: 'Next Page Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 10 }),
    includeInProgressContracts: Property.Checkbox({ displayName: 'Include In-Progress Contracts', required: false, defaultValue: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
  },
  async run(context) {
    const auth = payfitAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payfitRequest(auth, `/companies/${encodeSegment(auth.companyId)}/collaborators`, {
      query: compact({
        nextPageToken: props.nextPageToken,
        maxResults: boundedNumber(props.maxResults, 10, 50),
        includeInProgressContracts: props.includeInProgressContracts,
        email: props.email,
      }),
    })
  },
})

const getCollaboratorAction = createAction({
  name: 'get_collaborator',
  displayName: 'Get Collaborator',
  description: 'Get one PayFit collaborator by ID.',
  requireAuth: true,
  props: {
    collaboratorId: Property.ShortText({ displayName: 'Collaborator ID', required: true }),
  },
  async run(context) {
    const auth = payfitAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payfitRequest(auth, `/companies/${encodeSegment(auth.companyId)}/collaborators/${encodeSegment(props.collaboratorId)}`)
  },
})

const createCollaboratorAction = createAction({
  name: 'create_collaborator',
  displayName: 'Create Collaborator',
  description: 'Create a PayFit collaborator from a JSON body accepted by the API.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Collaborator Body', required: true }),
  },
  async run(context) {
    const auth = payfitAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payfitRequest(auth, `/companies/${encodeSegment(auth.companyId)}/collaborators`, {
      method: 'POST',
      body: props.body as JsonRecord,
    })
  },
})

const listContractsAction = createAction({
  name: 'list_contracts',
  displayName: 'List Contracts',
  description: 'List PayFit contracts for the configured company.',
  requireAuth: true,
  props: {
    nextPageToken: Property.ShortText({ displayName: 'Next Page Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 10 }),
    collaboratorId: Property.ShortText({ displayName: 'Collaborator ID', required: false }),
  },
  async run(context) {
    const auth = payfitAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payfitRequest(auth, `/companies/${encodeSegment(auth.companyId)}/contracts`, {
      query: compact({
        nextPageToken: props.nextPageToken,
        maxResults: boundedNumber(props.maxResults, 10, 50),
        collaboratorId: props.collaboratorId,
      }),
    })
  },
})

const createContractAction = createAction({
  name: 'create_contract',
  displayName: 'Create Contract',
  description: 'Create a PayFit contract from a JSON body accepted by the API.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Contract Body', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Contract Creation', required: true, defaultValue: false }),
  },
  async run(context) {
    const auth = payfitAuth(context.auth)
    const props = context.propsValue as JsonRecord
    requireConfirmation(props.confirm, 'contract creation')
    return payfitRequest(auth, `/companies/${encodeSegment(auth.companyId)}/contracts`, {
      method: 'POST',
      body: props.body as JsonRecord,
    })
  },
})

const listAbsencesAction = createAction({
  name: 'list_absences',
  displayName: 'List Absences',
  description: 'List PayFit absences for the configured company.',
  requireAuth: true,
  props: {
    nextPageToken: Property.ShortText({ displayName: 'Next Page Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 10 }),
    fromDate: Property.ShortText({ displayName: 'From Date', description: 'Optional YYYY-MM-DD start date when supported by the API.', required: false }),
    toDate: Property.ShortText({ displayName: 'To Date', description: 'Optional YYYY-MM-DD end date when supported by the API.', required: false }),
  },
  async run(context) {
    const auth = payfitAuth(context.auth)
    const props = context.propsValue as JsonRecord
    return payfitRequest(auth, `/companies/${encodeSegment(auth.companyId)}/absences`, {
      query: compact({
        nextPageToken: props.nextPageToken,
        maxResults: boundedNumber(props.maxResults, 10, 50),
        fromDate: props.fromDate,
        toDate: props.toDate,
      }),
    })
  },
})

const getPayrollStatusAction = createAction({
  name: 'get_payroll_status',
  displayName: 'Get Payroll Status',
  description: 'Get PayFit payroll status for the configured company.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = payfitAuth(context.auth)
    return payfitRequest(auth, `/companies/${encodeSegment(auth.companyId)}/payroll-status`)
  },
})

const collaboratorCreatedTrigger = createTrigger({
  name: 'collaborator_created',
  displayName: 'Collaborator Created',
  description: 'Poll PayFit for collaborators created since the previous check.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {},
  async onEnable(context) {
    await context.store.put('payfit_collaborator_created_last_poll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('payfit_collaborator_created_last_poll')
  },
  async run(context) {
    const auth = payfitAuth(context.auth)
    const lastPoll = (await context.store.get<string>('payfit_collaborator_created_last_poll')) ?? new Date(0).toISOString()
    const now = new Date().toISOString()
    const response = await payfitRequest(auth, `/companies/${encodeSegment(auth.companyId)}/collaborators`, {
      query: { maxResults: 50 },
    })
    const collaborators = extractItems(response, ['collaborators']).filter((collaborator) => {
      const timestamp = timestampOf(collaborator, ['createdAt', 'created_at'])
      return !!timestamp && timestamp > lastPoll
    })
    await context.store.put('payfit_collaborator_created_last_poll', now)
    return collaborators
  },
})

export const payfit = createPiece({
  displayName: 'PayFit',
  description: 'Collaborator, contract, absence, and payroll status operations from PayFit',
  logoUrl: 'https://weavz.io/integrations/payfit.svg',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.CustomAuth({
    displayName: 'PayFit API Key',
    description: 'Customer API key and company ID from PayFit.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      companyId: Property.ShortText({ displayName: 'Company ID', description: 'Company ID returned by PayFit token introspection.', required: true }),
    },
  }),
  actions: [
    introspectTokenAction,
    listCollaboratorsAction,
    getCollaboratorAction,
    createCollaboratorAction,
    listContractsAction,
    createContractAction,
    listAbsencesAction,
    getPayrollStatusAction,
  ],
  triggers: [collaboratorCreatedTrigger],
})
