import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type MergeAuth = {
  apiKey?: string
  accountToken?: string
  baseUrl?: string
}

const categoryOptions = ['accounting', 'ats', 'crm', 'filestorage', 'hris', 'mktg', 'ticketing']
const defaultBaseUrl = 'https://api.merge.dev/api'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Merge API key. Add an optional linked account token for end-user common-model requests.',
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    accountToken: PieceAuth.SecretText({
      displayName: 'Linked Account Token',
      description: 'Optional X-Account-Token for common-model data operations.',
      required: false,
    }),
    baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: 'https://api.merge.dev/api' }),
  },
  validate: async ({ auth }) => {
    try {
      await mergeRequest(auth, 'GET', '/hris/v1/linked-accounts')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Merge credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<Pick<MergeAuth, 'apiKey' | 'baseUrl'>> & Pick<MergeAuth, 'accountToken'> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: MergeAuth }).props : value as MergeAuth | undefined
  if (!props?.apiKey) throw new Error('Merge API key is required.')
  return {
    apiKey: props.apiKey,
    accountToken: props.accountToken,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Merge API Base URL', defaultBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function queryString(query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function mergeRequest(authValue: unknown, method: string, path: string, query?: Record<string, unknown>, body?: Record<string, unknown>, accountTokenOverride?: string) {
  const auth = getAuth(authValue)
  const accountToken = accountTokenOverride || auth.accountToken
  const response = await fetch(`${auth.baseUrl}${path}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      ...(accountToken ? { 'X-Account-Token': accountToken } : {}),
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Merge API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function categoryDropdown(displayName = 'Category') {
  return Property.StaticDropdown({
    displayName,
    required: true,
    options: { options: categoryOptions.map((value) => ({ label: value, value })) },
  })
}

const listLinkedAccounts = createAction({
  name: 'list_linked_accounts',
  displayName: 'List Linked Accounts',
  description: 'List Merge linked accounts for a unified API category.',
  requireAuth: true,
  props: {
    category: categoryDropdown(),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false }),
  },
  async run(context) {
    const { category, ...query } = context.propsValue as { category: string } & Record<string, unknown>
    return mergeRequest(context.auth, 'GET', `/${category}/v1/linked-accounts`, query)
  },
})

const createLinkToken = createAction({
  name: 'create_link_token',
  displayName: 'Create Link Token',
  description: 'Create a Merge Link token for connecting an end user.',
  requireAuth: true,
  props: {
    category: categoryDropdown(),
    payload: Property.Json({ displayName: 'Link Token Payload', description: 'Body accepted by Merge link-token endpoint.', required: true }),
  },
  async run(context) {
    const { category, payload } = context.propsValue as { category: string; payload: Record<string, unknown> }
    return mergeRequest(context.auth, 'POST', `/${category}/v1/link-token`, undefined, payload)
  },
})

const retrieveAccountToken = createAction({
  name: 'retrieve_account_token',
  displayName: 'Retrieve Account Token',
  description: 'Exchange a Merge public token for a linked account token.',
  requireAuth: true,
  props: {
    category: categoryDropdown(),
    publicToken: Property.ShortText({ displayName: 'Public Token', required: true }),
  },
  async run(context) {
    const { category, publicToken } = context.propsValue as { category: string; publicToken: string }
    return mergeRequest(context.auth, 'GET', `/${category}/v1/account-token/${encodeURIComponent(publicToken)}`)
  },
})

const listRecords = createAction({
  name: 'list_common_model_records',
  displayName: 'List Common Model Records',
  description: 'List records from a Merge common model endpoint such as employees, tickets, contacts, or invoices.',
  requireAuth: true,
  props: {
    category: categoryDropdown(),
    model: Property.ShortText({ displayName: 'Common Model Path', description: 'Plural endpoint path, for example employees, candidates, tickets, contacts, or invoices.', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    page_size: Property.Number({ displayName: 'Page Size', required: false }),
    modified_after: Property.ShortText({ displayName: 'Modified After', required: false }),
  },
  async run(context) {
    const { category, model, ...query } = context.propsValue as { category: string; model: string } & Record<string, unknown>
    return mergeRequest(context.auth, 'GET', `/${category}/v1/${model.replace(/^\/+/, '')}`, query)
  },
})

const getRecord = createAction({
  name: 'get_common_model_record',
  displayName: 'Get Common Model Record',
  description: 'Get a single Merge common model record by ID.',
  requireAuth: true,
  props: {
    category: categoryDropdown(),
    model: Property.ShortText({ displayName: 'Common Model Path', required: true }),
    recordId: Property.ShortText({ displayName: 'Record ID', required: true }),
  },
  async run(context) {
    const { category, model, recordId } = context.propsValue as { category: string; model: string; recordId: string }
    return mergeRequest(context.auth, 'GET', `/${category}/v1/${model.replace(/^\/+/, '')}/${encodeURIComponent(recordId)}`)
  },
})

function recordMutation(name: string, displayName: string, method: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      category: categoryDropdown(),
      model: Property.ShortText({ displayName: 'Common Model Path', required: true }),
      recordId: Property.ShortText({ displayName: 'Record ID', required: method === 'PATCH' || method === 'DELETE' }),
      body: Property.Json({ displayName: 'Request Body', required: method !== 'DELETE' }),
    },
    async run(context) {
      const { category, model, recordId, body } = context.propsValue as {
        category: string
        model: string
        recordId?: string
        body?: Record<string, unknown>
      }
      const path = `/${category}/v1/${model.replace(/^\/+/, '')}${recordId ? `/${encodeURIComponent(recordId)}` : ''}`
      return mergeRequest(context.auth, method, path, undefined, body)
    },
  })
}

export const mergeDev = createPiece({
  displayName: 'Merge.dev',
  description: 'Use Merge linked accounts and common model APIs across HRIS, ATS, CRM, accounting, ticketing, and file storage.',
  logoUrl: 'https://weavz.io/integrations/merge-dev.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth,
  actions: [
    listLinkedAccounts,
    createLinkToken,
    retrieveAccountToken,
    listRecords,
    getRecord,
    recordMutation('create_common_model_record', 'Create Common Model Record', 'POST', 'Create a record in a Merge common model endpoint when the model supports writes.'),
    recordMutation('update_common_model_record', 'Update Common Model Record', 'PATCH', 'Update a record in a Merge common model endpoint when supported.'),
    recordMutation('delete_common_model_record', 'Delete Common Model Record', 'DELETE', 'Delete a record in a Merge common model endpoint when supported.'),
  ],
  triggers: [],
})
