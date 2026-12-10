import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type HttpMethod = 'GET' | 'POST' | 'PATCH'

type ServiceTitanOAuthProps = {
  authBaseUrl?: string
  apiBaseUrl?: string
  tenantId?: string
  appKey?: string
}

type ServiceTitanResource = {
  singular: string
  plural: string
  displayName: string
  path: string
  timestampKeys: string[]
  canCreate?: boolean
  canUpdate?: boolean
}

const resources = {
  jobs: {
    singular: 'job',
    plural: 'jobs',
    displayName: 'Job',
    path: '/jpm/v2/tenant/{tenantId}/jobs',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn', 'completedOn', 'scheduledOn'],
    canCreate: true,
    canUpdate: true,
  },
  appointments: {
    singular: 'appointment',
    plural: 'appointments',
    displayName: 'Appointment',
    path: '/dispatch/v2/tenant/{tenantId}/appointments',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn', 'start', 'arrivalWindowStart'],
  },
  customers: {
    singular: 'customer',
    plural: 'customers',
    displayName: 'Customer',
    path: '/crm/v2/tenant/{tenantId}/customers',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn'],
    canCreate: true,
    canUpdate: true,
  },
  locations: {
    singular: 'location',
    plural: 'locations',
    displayName: 'Location',
    path: '/crm/v2/tenant/{tenantId}/locations',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn'],
    canCreate: true,
    canUpdate: true,
  },
  invoices: {
    singular: 'invoice',
    plural: 'invoices',
    displayName: 'Invoice',
    path: '/accounting/v2/tenant/{tenantId}/invoices',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn', 'invoiceDate'],
  },
  payments: {
    singular: 'payment',
    plural: 'payments',
    displayName: 'Payment',
    path: '/accounting/v2/tenant/{tenantId}/payments',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn', 'paymentDate'],
  },
  technicians: {
    singular: 'technician',
    plural: 'technicians',
    displayName: 'Technician',
    path: '/settings/v2/tenant/{tenantId}/technicians',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn'],
  },
  businessUnits: {
    singular: 'business_unit',
    plural: 'business_units',
    displayName: 'Business Unit',
    path: '/settings/v2/tenant/{tenantId}/business-units',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn'],
  },
  jobTypes: {
    singular: 'job_type',
    plural: 'job_types',
    displayName: 'Job Type',
    path: '/jpm/v2/tenant/{tenantId}/job-types',
    timestampKeys: ['modifiedOn', 'createdOn', 'updatedOn'],
  },
} satisfies Record<string, ServiceTitanResource>

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, fieldName: string): JsonObject {
  if (!hasValue(value)) return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${fieldName} must be a JSON object.`)
  return parsed
}

function normalizeHttpsUrl(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
  try {
    const url = new URL(value.trim().replace(/\/+$/, ''))
    if (url.protocol !== 'https:') throw new Error(`${label} must start with https://.`)
    if (url.username || url.password || url.search || url.hash) {
      throw new Error(`${label} must not include credentials, query parameters, or fragments.`)
    }
    return url.toString().replace(/\/+$/, '')
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(label)) throw error
    throw new Error(`${label} must be a valid HTTPS URL.`)
  }
}

function authProps(authInput: unknown): ServiceTitanOAuthProps {
  return isRecord(authInput) && isRecord(authInput.props) ? authInput.props as ServiceTitanOAuthProps : {}
}

function serviceTitanAuth(authInput: unknown) {
  const props = authProps(authInput)
  if (!props.tenantId) throw new Error('ServiceTitan Tenant ID is required.')
  if (!props.appKey) throw new Error('ServiceTitan Application Key is required.')
  return {
    accessToken: oauthAccessToken(authInput, 'ServiceTitan OAuth access token'),
    apiBaseUrl: normalizeHttpsUrl(props.apiBaseUrl, 'ServiceTitan API Base URL'),
    tenantId: props.tenantId,
    appKey: props.appKey,
  }
}

function serviceTitanPath(auth: { tenantId: string }, path: string) {
  return path.replace('{tenantId}', encodeURIComponent(auth.tenantId))
}

function appendQuery(path: string, query: JsonObject = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) search.append(key, String(item))
      }
      continue
    }
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function serviceTitanRequest(authInput: unknown, pathTemplate: string, method: HttpMethod = 'GET', body?: JsonObject, query?: JsonObject) {
  const auth = serviceTitanAuth(authInput)
  const path = appendQuery(serviceTitanPath(auth, pathTemplate), query)
  const response = await fetch(`${auth.apiBaseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.accessToken}`,
      'ST-App-Key': auth.appKey,
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`ServiceTitan API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function extractRecords(result: unknown): JsonObject[] {
  if (Array.isArray(result)) return result.filter(isRecord)
  if (!isRecord(result)) return []
  for (const key of ['data', 'items', 'results', 'records', 'jobs', 'appointments', 'customers', 'locations', 'invoices', 'payments']) {
    const nested = result[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  return []
}

function recordTime(record: JsonObject, keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' || typeof value === 'number') {
      const time = new Date(value).getTime()
      if (!Number.isNaN(time)) return time
    }
  }
  return 0
}

function listResourceAction(resource: ServiceTitanResource) {
  return createAction({
    name: `list_${resource.plural}`,
    displayName: `List ${resource.displayName}${resource.plural === resource.singular ? '' : 's'}`,
    description: `List ServiceTitan ${resource.displayName.toLowerCase()} records using documented paging and filters.`,
    requireAuth: true,
    props: {
      page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
      pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      createdOnOrAfter: Property.ShortText({ displayName: 'Created On Or After', description: 'ISO 8601 timestamp/date where supported.', required: false }),
      modifiedOnOrAfter: Property.ShortText({ displayName: 'Modified On Or After', description: 'ISO 8601 timestamp/date where supported.', required: false }),
      filters: Property.Json({ displayName: 'Additional Filters', description: 'Object of additional documented ServiceTitan query parameters.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const filters = parseJsonObject(props.filters, 'Additional Filters')
      return serviceTitanRequest(context.auth, resource.path, 'GET', undefined, {
        page: props.page ?? 1,
        pageSize: props.pageSize ?? 50,
        createdOnOrAfter: props.createdOnOrAfter,
        modifiedOnOrAfter: props.modifiedOnOrAfter,
        ...filters,
      })
    },
  })
}

function getResourceAction(resource: ServiceTitanResource) {
  return createAction({
    name: `get_${resource.singular}`,
    displayName: `Get ${resource.displayName}`,
    description: `Get a ServiceTitan ${resource.displayName.toLowerCase()} by ID.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
    },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return serviceTitanRequest(context.auth, `${resource.path}/${encodeURIComponent(id)}`)
    },
  })
}

function createResourceAction(resource: ServiceTitanResource) {
  return createAction({
    name: `create_${resource.singular}`,
    displayName: `Create ${resource.displayName}`,
    description: `Create a ServiceTitan ${resource.displayName.toLowerCase()} using the documented request body.`,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      return serviceTitanRequest(context.auth, resource.path, 'POST', parseJsonObject(context.propsValue.body, 'Body'))
    },
  })
}

function updateResourceAction(resource: ServiceTitanResource) {
  return createAction({
    name: `update_${resource.singular}`,
    displayName: `Update ${resource.displayName}`,
    description: `Update a ServiceTitan ${resource.displayName.toLowerCase()} by exact ID using the documented request body.`,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: `${resource.displayName} ID`, required: true }),
      body: Property.Json({ displayName: 'Body', required: true }),
    },
    async run(context) {
      const props = context.propsValue as { id: string; body: unknown }
      return serviceTitanRequest(context.auth, `${resource.path}/${encodeURIComponent(props.id)}`, 'PATCH', parseJsonObject(props.body, 'Body'))
    },
  })
}

function actionsForResource(resource: ServiceTitanResource) {
  return [
    listResourceAction(resource),
    getResourceAction(resource),
    ...(resource.canCreate ? [createResourceAction(resource)] : []),
    ...(resource.canUpdate ? [updateResourceAction(resource)] : []),
  ]
}

function pollingTrigger(resource: ServiceTitanResource) {
  return createTrigger({
    name: `${resource.singular}_created_or_updated`,
    displayName: `${resource.displayName} Created or Updated`,
    description: `Poll ServiceTitan ${resource.displayName.toLowerCase()} records after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      filters: Property.Json({ displayName: 'Additional Filters', description: 'Object of additional documented query parameters.', required: false }),
    },
    sampleData: { id: 123456, modifiedOn: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${resource.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${resource.plural}:lastPoll`) as string) || new Date().toISOString()
      const props = context.propsValue as { pageSize?: number; filters?: unknown }
      const result = await serviceTitanRequest(context.auth, resource.path, 'GET', undefined, {
        page: 1,
        pageSize: props.pageSize ?? 50,
        modifiedOnOrAfter: lastPoll,
        ...parseJsonObject(props.filters, 'Additional Filters'),
      })
      await context.store.put(`${resource.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result).filter((record) => recordTime(record, resource.timestampKeys) > since)
    },
  })
}

const serviceTitanOAuth = PieceAuth.OAuth2({
  displayName: 'ServiceTitan OAuth2',
  description: 'Use a ServiceTitan client-credentials OAuth app. Store the Client ID and Client Secret as a Weavz OAuth app, then provide tenant context here.',
  required: true,
  props: {
    authBaseUrl: Property.ShortText({
      displayName: 'Auth Base URL',
      description: 'Use https://auth.servicetitan.io for production or https://auth-integration.servicetitan.io for integration.',
      required: true,
      defaultValue: 'https://auth.servicetitan.io',
    }),
    apiBaseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Use https://api.servicetitan.io for production or https://api-integration.servicetitan.io for integration.',
      required: true,
      defaultValue: 'https://api.servicetitan.io',
    }),
    tenantId: Property.ShortText({ displayName: 'Tenant ID', required: true }),
    appKey: PieceAuth.SecretText({ displayName: 'Application Key', description: 'ServiceTitan ST-App-Key for the app.', required: true }),
  },
  authUrl: '{authBaseUrl}/connect/authorize',
  tokenUrl: '{authBaseUrl}/connect/token',
  scope: [],
})
;(serviceTitanOAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(serviceTitanOAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

export const serviceTitan = createPiece({
  displayName: 'ServiceTitan',
  description: 'Trades and home-services operations for jobs, dispatch, CRM, invoices, payments, technicians, and setup data.',
  logoUrl: 'https://weavz.io/integrations/service-titan.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: serviceTitanOAuth,
  actions: [
    ...actionsForResource(resources.jobs),
    ...actionsForResource(resources.appointments),
    ...actionsForResource(resources.customers),
    ...actionsForResource(resources.locations),
    ...actionsForResource(resources.invoices),
    ...actionsForResource(resources.payments),
    ...actionsForResource(resources.technicians),
    ...actionsForResource(resources.businessUnits),
    ...actionsForResource(resources.jobTypes),
  ],
  triggers: [
    pollingTrigger(resources.jobs),
    pollingTrigger(resources.appointments),
    pollingTrigger(resources.customers),
    pollingTrigger(resources.locations),
    pollingTrigger(resources.invoices),
    pollingTrigger(resources.payments),
  ],
})
