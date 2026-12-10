import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  appendQuery,
  baselineState,
  changedItems,
  customAuth,
  JsonObject,
  jsonBodyProp,
  normalizeSubdomain,
  pageLimitProps,
  parseJsonObject,
  recordsFromResponse,
  requestJson,
  requiredString,
} from '../niche-regional-ops-common'

type RepairShoprAuth = {
  subdomain: string
  apiKey: string
}

function auth(authInput: unknown): RepairShoprAuth {
  const props = customAuth<RepairShoprAuth>(authInput, 'RepairShopr authentication')
  return {
    subdomain: normalizeSubdomain(props.subdomain, 'RepairShopr subdomain'),
    apiKey: requiredString(props.apiKey, 'RepairShopr API key'),
  }
}

async function repairShoprRequest(authInput: unknown, path: string, method = 'GET', body?: JsonObject, query?: JsonObject) {
  const { subdomain, apiKey } = auth(authInput)
  const url = new URL(`https://${subdomain}.repairshopr.com/api/v1${path}`)
  appendQuery(url, query)
  return requestJson('RepairShopr', url.toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: apiKey.startsWith('Bearer ') ? apiKey : `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
}

const resources = {
  customers: { singular: 'customer', displayName: 'Customer', path: '/customers', keys: ['customers'] },
  tickets: { singular: 'ticket', displayName: 'Ticket', path: '/tickets', keys: ['tickets'] },
  leads: { singular: 'lead', displayName: 'Lead', path: '/leads', keys: ['leads'] },
  invoices: { singular: 'invoice', displayName: 'Invoice', path: '/invoices', keys: ['invoices'] },
  appointments: { singular: 'appointment', displayName: 'Appointment', path: '/appointments', keys: ['appointments'] },
  payments: { singular: 'payment', displayName: 'Payment', path: '/payments', keys: ['payments'] },
} as const

type Resource = typeof resources[keyof typeof resources]

function listAction(resource: Resource) {
  return createAction({
    name: `list_${resource.singular}s`,
    displayName: `List ${resource.displayName}s`,
    description: `List RepairShopr ${resource.displayName.toLowerCase()} records with bounded pagination.`,
    requireAuth: true,
    props: {
      query: Property.ShortText({ displayName: 'Query', description: 'Search query where supported by the endpoint.', required: false }),
      ...pageLimitProps,
    },
    async run(context) {
      const props = context.propsValue as { query?: string; page?: number; limit?: number }
      return repairShoprRequest(context.auth, resource.path, 'GET', undefined, {
        query: props.query,
        page: props.page ?? 1,
        per_page: props.limit ?? 50,
      })
    },
  })
}

function getAction(resource: Resource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Fetch one RepairShopr ${resource.displayName.toLowerCase()} by ID. Detail responses can contain customer PII and notes.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
    },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return repairShoprRequest(context.auth, `${resource.path}/${encodeURIComponent(id)}`)
    },
  })
}

function createActionFor(resource: Resource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a RepairShopr ${resource.displayName.toLowerCase()} with the documented request body.`,
    requireAuth: true,
    props: jsonBodyProp,
    async run(context) {
      return repairShoprRequest(context.auth, resource.path, 'POST', parseJsonObject((context.propsValue as { body?: unknown }).body, `${resource.displayName} body`))
    },
  })
}

function updateAction(resource: Resource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a RepairShopr ${resource.displayName.toLowerCase()} by exact ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      ...jsonBodyProp,
    },
    async run(context) {
      const props = context.propsValue as { id: string; body?: unknown }
      return repairShoprRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, 'PUT', parseJsonObject(props.body, `${resource.displayName} body`))
    },
  })
}

function deleteActionFor(resource: Resource) {
  return createAction({
    name: `delete_${resource.singular}`,
    displayName: `Delete ${resource.displayName}`,
    description: `Delete a RepairShopr ${resource.displayName.toLowerCase()} by exact ID. Use approval gates for destructive workflows.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
    },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return repairShoprRequest(context.auth, `${resource.path}/${encodeURIComponent(id)}`, 'DELETE')
    },
  })
}

const emailEstimateAction = createAction({
  name: 'email_estimate',
  displayName: 'Email Estimate',
  description: 'Send a RepairShopr estimate email using the documented estimate email endpoint.',
  requireAuth: true,
  props: {
    estimateId: Property.ShortText({ displayName: 'Estimate ID', required: true }),
    body: Property.Json({ displayName: 'Email Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { estimateId: string; body?: unknown }
    return repairShoprRequest(context.auth, `/estimates/${encodeURIComponent(props.estimateId)}/email`, 'POST', parseJsonObject(props.body, 'Email body'))
  },
})

const convertEstimateAction = createAction({
  name: 'convert_estimate_to_invoice',
  displayName: 'Convert Estimate to Invoice',
  description: 'Convert a RepairShopr estimate into an invoice.',
  requireAuth: true,
  props: {
    estimateId: Property.ShortText({ displayName: 'Estimate ID', required: true }),
    body: Property.Json({ displayName: 'Conversion Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { estimateId: string; body?: unknown }
    return repairShoprRequest(context.auth, `/estimates/${encodeURIComponent(props.estimateId)}/convert_to_invoice`, 'POST', parseJsonObject(props.body, 'Conversion body'))
  },
})

function pollingTrigger(resource: Resource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll RepairShopr ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: { id: 123, updated_at: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      const result = await repairShoprRequest(context.auth, resource.path, 'GET', undefined, { page: 1, per_page: 50 })
      await baselineState(context, `repairshopr:${resource.singular}`, recordsFromResponse(result, [...resource.keys]))
    },
    async onDisable(context) {
      await context.store.delete(`repairshopr:${resource.singular}`)
    },
    async run(context) {
      const result = await repairShoprRequest(context.auth, resource.path, 'GET', undefined, { page: 1, per_page: 50 })
      return changedItems(context, `repairshopr:${resource.singular}`, recordsFromResponse(result, [...resource.keys]))
    },
  })
}

export const repairshopr = createPiece({
  displayName: 'RepairShopr',
  description: 'Repair shop CRM, ticketing, estimates, invoices, payments, and appointment operations.',
  logoUrl: 'https://weavz.io/integrations/repairshopr.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    description: 'Use the API key from your RepairShopr user profile and the account subdomain in https://{subdomain}.repairshopr.com.',
    required: true,
    props: {
      subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [
    listAction(resources.customers),
    getAction(resources.customers),
    createActionFor(resources.customers),
    updateAction(resources.customers),
    deleteActionFor(resources.customers),
    listAction(resources.tickets),
    getAction(resources.tickets),
    createActionFor(resources.tickets),
    updateAction(resources.tickets),
    deleteActionFor(resources.tickets),
    listAction(resources.leads),
    getAction(resources.leads),
    createActionFor(resources.leads),
    updateAction(resources.leads),
    listAction(resources.invoices),
    getAction(resources.invoices),
    createActionFor(resources.invoices),
    updateAction(resources.invoices),
    deleteActionFor(resources.invoices),
    listAction(resources.appointments),
    createActionFor(resources.appointments),
    updateAction(resources.appointments),
    deleteActionFor(resources.appointments),
    listAction(resources.payments),
    createActionFor(resources.payments),
    emailEstimateAction,
    convertEstimateAction,
  ],
  triggers: [
    pollingTrigger(resources.customers),
    pollingTrigger(resources.tickets),
    pollingTrigger(resources.invoices),
    pollingTrigger(resources.payments),
  ],
})
