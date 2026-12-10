import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type SocotraAuth = {
  baseUrl?: string
  hostName?: string
  username?: string
  password?: string
  authorizationToken?: string
}

const DEFAULT_BASE_URL = 'https://api.sandbox.socotra.com'

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseObject(value: unknown, label: string): JsonObject {
  if (isObject(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (isObject(parsed)) return parsed
  }
  throw new Error(`${label} must be a JSON object.`)
}

function cleanObject(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''))
}

function normalizeBaseUrl(value?: string) {
  return normalizePublicHttpsServiceUrl(value, 'Socotra API Base URL', DEFAULT_BASE_URL)
}

function addQuery(url: URL, query: JsonObject = {}) {
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
}

function pathId(value: string, label: string) {
  if (!value?.trim()) throw new Error(`${label} is required.`)
  return encodeURIComponent(value.trim())
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function socotraToken(auth: unknown) {
  const props = customAuthProps<SocotraAuth>(auth, 'Socotra authentication')
  const existing = props.authorizationToken?.trim()
  if (existing) return existing
  if (!props.hostName?.trim() || !props.username?.trim() || !props.password?.trim()) {
    throw new Error('Provide a Socotra authorization token or host name, username, and password for /account/authenticate.')
  }
  const response = await fetch(`${normalizeBaseUrl(props.baseUrl)}/account/authenticate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ hostName: props.hostName.trim(), username: props.username.trim(), password: props.password }),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Socotra authentication error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  if (isObject(data) && typeof data.authorizationToken === 'string' && data.authorizationToken.trim()) return data.authorizationToken.trim()
  throw new Error('Socotra authentication response did not include authorizationToken.')
}

async function socotraRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const props = customAuthProps<SocotraAuth>(auth, 'Socotra authentication')
  const url = new URL(`${normalizeBaseUrl(props.baseUrl)}${path.startsWith('/') ? path : `/${path}`}`)
  addQuery(url, options.query)
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: await socotraToken(auth),
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Socotra API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function jsonBodyAction(name: string, displayName: string, description: string, path: string, method = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      return socotraRequest(context.auth, path, { method, body: parseObject(context.propsValue.body, 'Body') })
    },
  })
}

function locatorBodyAction(name: string, displayName: string, description: string, pathBuilder: (locator: string) => string, method = 'POST') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      locator: Property.ShortText({ displayName: 'Locator', required: true }),
      body: Property.Json({ displayName: 'Body', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { locator: string; body?: unknown }
      return socotraRequest(context.auth, pathBuilder(pathId(props.locator, 'Locator')), {
        method,
        body: props.body ? parseObject(props.body, 'Body') : {},
      })
    },
  })
}

const listClaimsAction = createAction({
  name: 'list_claims',
  displayName: 'List Claims',
  description: 'Find Socotra claims in a created timestamp range. Returns claim records without downloading media bodies.',
  requireAuth: true,
  props: {
    createdAfterTimestamp: Property.ShortText({ displayName: 'Created After Timestamp', description: 'Socotra timestamp in milliseconds.', required: false }),
    createdBeforeTimestamp: Property.ShortText({ displayName: 'Created Before Timestamp', description: 'Socotra timestamp in milliseconds.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pagingToken: Property.ShortText({ displayName: 'Paging Token', required: false }),
  },
  async run(context) {
    return socotraRequest(context.auth, '/claims', { query: cleanObject(context.propsValue as JsonObject) })
  },
})

const getByLocatorAction = (name: string, displayName: string, pathPrefix: string) => createAction({
  name,
  displayName,
  description: `Get a Socotra ${displayName.toLowerCase()} by locator.`,
  requireAuth: true,
  props: { locator: Property.ShortText({ displayName: 'Locator', required: true }) },
  async run(context) {
    const { locator } = context.propsValue as { locator: string }
    return socotraRequest(context.auth, `${pathPrefix}/${pathId(locator, 'Locator')}`)
  },
})

const listPolicyClaimsAction = createAction({
  name: 'list_policy_claims',
  displayName: 'List Policy Claims',
  description: 'Fetch all claims for a specific Socotra policy.',
  requireAuth: true,
  props: { policyLocator: Property.ShortText({ displayName: 'Policy Locator', required: true }) },
  async run(context) {
    const { policyLocator } = context.propsValue as { policyLocator: string }
    return socotraRequest(context.auth, `/policy/${pathId(policyLocator, 'Policy Locator')}/claims`)
  },
})

const listPolicyholderPoliciesAction = createAction({
  name: 'list_policyholder_policies',
  displayName: 'List Policyholder Policies',
  description: 'Fetch policies associated with one policyholder.',
  requireAuth: true,
  props: { policyholderLocator: Property.ShortText({ displayName: 'Policyholder Locator', required: true }) },
  async run(context) {
    const { policyholderLocator } = context.propsValue as { policyholderLocator: string }
    return socotraRequest(context.auth, `/policyholder/${pathId(policyholderLocator, 'Policyholder Locator')}/policies`)
  },
})

const listPolicyholderInvoicesAction = createAction({
  name: 'list_policyholder_invoices',
  displayName: 'List Policyholder Invoices',
  description: 'Fetch invoice metadata associated with one policyholder.',
  requireAuth: true,
  props: { policyholderLocator: Property.ShortText({ displayName: 'Policyholder Locator', required: true }) },
  async run(context) {
    const { policyholderLocator } = context.propsValue as { policyholderLocator: string }
    return socotraRequest(context.auth, `/policyholder/${pathId(policyholderLocator, 'Policyholder Locator')}/invoices`)
  },
})

const claimCreatedOrUpdatedTrigger = createTrigger({
  name: 'claim_created_or_updated',
  displayName: 'Claim Created or Updated',
  description: 'Poll Socotra claims after an initial baseline using the claims date-range endpoint.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { locator: 'claim_locator', policyLocator: 'policy_locator', currentStatus: 'open', updatedTimestamp: '1782091200000' },
  async onEnable(context) {
    await context.store.put('socotra:lastClaimsPoll', String(Date.now()))
  },
  async onDisable(context) {
    await context.store.delete('socotra:lastClaimsPoll')
  },
  async run(context) {
    const lastPoll = String((await context.store.get('socotra:lastClaimsPoll')) || Date.now())
    const now = String(Date.now())
    const result = await socotraRequest(context.auth, '/claims', { query: { createdAfterTimestamp: lastPoll, createdBeforeTimestamp: now, pageSize: 100 } })
    await context.store.put('socotra:lastClaimsPoll', now)
    if (isObject(result) && Array.isArray(result.claims)) return result.claims
    return Array.isArray(result) ? result : []
  },
})

export const socotra = createPiece({
  displayName: 'Socotra',
  description: 'Core insurance policy, policyholder, claim, payable, and lifecycle automation for Socotra tenants.',
  logoUrl: 'https://weavz.io/integrations/socotra.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Socotra Authentication',
    description: 'Use an existing Socotra authorization token, or let Weavz request one from /account/authenticate with tenant credentials.',
    required: true,
    props: {
      authorizationToken: PieceAuth.SecretText({ displayName: 'Authorization Token', required: false }),
      hostName: Property.ShortText({ displayName: 'Host Name', description: 'Tenant host name used by /account/authenticate.', required: false }),
      username: Property.ShortText({ displayName: 'Username', required: false }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: false }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  actions: [
    jsonBodyAction('create_policyholder', 'Create Policyholder', 'Create a Socotra policyholder.', '/policyholder/create'),
    getByLocatorAction('get_policyholder', 'Policyholder', '/policyholder'),
    locatorBodyAction('update_policyholder', 'Update Policyholder', 'Update a Socotra policyholder by locator.', locator => `/policyholder/${locator}/update`),
    listPolicyholderPoliciesAction,
    listPolicyholderInvoicesAction,
    jsonBodyAction('create_policy', 'Create Policy', 'Create a Socotra policy from a policyholder and exposure payload.', '/policy'),
    getByLocatorAction('get_policy', 'Policy', '/policy'),
    jsonBodyAction('create_claim', 'Create Claim', 'Create a Socotra claim.', '/claim'),
    locatorBodyAction('update_claim', 'Update Claim', 'Update a Socotra claim, including status changes such as open or closed where configured.', locator => `/claim/${locator}/update`),
    getByLocatorAction('get_claim', 'Claim', '/claim'),
    listClaimsAction,
    listPolicyClaimsAction,
    locatorBodyAction('discard_claim', 'Discard Claim', 'Discard a Socotra claim by exact locator.', locator => `/claim/${locator}/discard`),
    jsonBodyAction('create_claim_payable', 'Create Claim Payable', 'Create a subclaim payable.', '/claims/payables'),
    getByLocatorAction('get_claim_payable', 'Claim Payable', '/claims/payables'),
    jsonBodyAction('reverse_claim_payable', 'Reverse Claim Payable', 'Reverse a Socotra claim payable.', '/claims/payables/reversals'),
    locatorBodyAction('overwrite_policyholder_data', 'Overwrite Policyholder Data', 'Permanently overwrite specified policyholder fields; use only for documented expunge workflows.', locator => `/policyholder/${locator}/overwriteData`, 'PATCH'),
  ],
  triggers: [claimCreatedOrUpdatedTrigger],
})
