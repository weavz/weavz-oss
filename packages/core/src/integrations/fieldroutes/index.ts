import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type FieldRoutesAuth = {
  apiBaseUrl: string
  authenticationToken: string
  authenticationKey: string
}

type FieldRoutesEntity = {
  singular: string
  plural: string
  displayName: string
  path: string
  canCreate?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  lifecycle?: Array<{ name: string; displayName: string; suffix: string; description: string }>
  timestampKeys: string[]
}

const entities = {
  customers: {
    singular: 'customer',
    plural: 'customers',
    displayName: 'Customer',
    path: '/customer',
    canCreate: true,
    canUpdate: true,
    timestampKeys: ['dateUpdated', 'dateAdded', 'updatedAt', 'createdAt'],
  },
  subscriptions: {
    singular: 'subscription',
    plural: 'subscriptions',
    displayName: 'Subscription',
    path: '/subscription',
    canCreate: true,
    canUpdate: true,
    lifecycle: [{ name: 'update_subscription_lead_stage', displayName: 'Update Subscription Lead Stage', suffix: 'updateLeadStage', description: 'Update a FieldRoutes subscription lead stage using exact IDs and documented parameters.' }],
    timestampKeys: ['dateUpdated', 'dateAdded', 'dateCancelled', 'updatedAt', 'createdAt'],
  },
  tickets: {
    singular: 'ticket',
    plural: 'tickets',
    displayName: 'Ticket',
    path: '/ticket',
    canCreate: true,
    canUpdate: true,
    canDelete: true,
    timestampKeys: ['dateUpdated', 'dateAdded', 'serviceDate', 'updatedAt', 'createdAt'],
  },
  appointments: {
    singular: 'appointment',
    plural: 'appointments',
    displayName: 'Appointment',
    path: '/appointment',
    canCreate: true,
    canUpdate: true,
    lifecycle: [
      { name: 'cancel_appointment', displayName: 'Cancel Appointment', suffix: 'cancel', description: 'Cancel a FieldRoutes appointment by exact appointment ID and documented parameters.' },
      { name: 'complete_appointment', displayName: 'Complete Appointment', suffix: 'complete', description: 'Complete a FieldRoutes appointment by exact appointment ID and documented parameters.' },
    ],
    timestampKeys: ['dateUpdated', 'dateAdded', 'dateCompleted', 'dateCancelled', 'updatedAt', 'createdAt'],
  },
  employees: {
    singular: 'employee',
    plural: 'employees',
    displayName: 'Employee',
    path: '/employee',
    canCreate: true,
    canUpdate: true,
    lifecycle: [{ name: 'dealias_employee', displayName: 'Dealias Employee', suffix: 'dealias', description: 'Run the documented FieldRoutes employee dealias operation.' }],
    timestampKeys: ['dateUpdated', 'dateAdded', 'updatedAt', 'createdAt'],
  },
  payments: {
    singular: 'payment',
    plural: 'payments',
    displayName: 'Payment',
    path: '/payment',
    canCreate: true,
    lifecycle: [{ name: 'create_refund', displayName: 'Create Refund', suffix: 'createRefund', description: 'Create a FieldRoutes payment refund using exact payment/customer IDs and documented parameters.' }],
    timestampKeys: ['dateUpdated', 'dateAdded', 'paymentDate', 'updatedAt', 'createdAt'],
  },
  contracts: {
    singular: 'contract',
    plural: 'contracts',
    displayName: 'Contract',
    path: '/contract',
    canCreate: true,
    canDelete: true,
    timestampKeys: ['dateUpdated', 'dateAdded', 'updatedAt', 'createdAt'],
  },
  notes: {
    singular: 'note',
    plural: 'notes',
    displayName: 'Note',
    path: '/note',
    canCreate: true,
    canUpdate: true,
    canDelete: true,
    timestampKeys: ['dateUpdated', 'dateAdded', 'updatedAt', 'createdAt'],
  },
  documents: {
    singular: 'document',
    plural: 'documents',
    displayName: 'Document',
    path: '/document',
    canCreate: true,
    canUpdate: true,
    timestampKeys: ['dateUpdated', 'dateAdded', 'updatedAt', 'createdAt'],
  },
  reviews: {
    singular: 'review',
    plural: 'reviews',
    displayName: 'Review',
    path: '/review',
    canCreate: true,
    canUpdate: true,
    canDelete: true,
    timestampKeys: ['dateUpdated', 'dateAdded', 'updatedAt', 'createdAt'],
  },
} satisfies Record<string, FieldRoutesEntity>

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

function normalizeApiBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('FieldRoutes API Base URL is required.')
  try {
    const url = new URL(value.trim().replace(/\/+$/, ''))
    if (url.protocol !== 'https:') throw new Error('FieldRoutes API Base URL must start with https://.')
    if (url.username || url.password || url.search || url.hash) {
      throw new Error('FieldRoutes API Base URL must not include credentials, query parameters, or fragments.')
    }
    if (!url.pathname.replace(/\/+$/, '').endsWith('/api')) {
      throw new Error('FieldRoutes API Base URL must include the /api path.')
    }
    return url.toString().replace(/\/+$/, '')
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('FieldRoutes API Base URL')) throw error
    throw new Error('FieldRoutes API Base URL must be a valid URL, for example https://example.pestroutes.com/api.')
  }
}

function fieldRoutesAuth(authInput: unknown): FieldRoutesAuth {
  const props = customAuthProps<FieldRoutesAuth>(authInput, 'FieldRoutes authentication')
  if (!props.authenticationToken) throw new Error('FieldRoutes authentication token is required.')
  if (!props.authenticationKey) throw new Error('FieldRoutes authentication key is required.')
  return {
    apiBaseUrl: normalizeApiBaseUrl(props.apiBaseUrl),
    authenticationToken: props.authenticationToken,
    authenticationKey: props.authenticationKey,
  }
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

function appendFormValue(form: URLSearchParams, key: string, value: unknown): void {
  if (!hasValue(value)) return
  if (Array.isArray(value)) {
    for (const item of value) appendFormValue(form, `${key}[]`, item)
    return
  }
  if (isRecord(value)) {
    form.set(key, JSON.stringify(value))
    return
  }
  form.set(key, String(value))
}

async function fieldRoutesRequest(authInput: unknown, path: string, params: JsonObject = {}) {
  const auth = fieldRoutesAuth(authInput)
  const form = new URLSearchParams()
  appendFormValue(form, 'authenticationToken', auth.authenticationToken)
  appendFormValue(form, 'authenticationKey', auth.authenticationKey)
  for (const [key, value] of Object.entries(params)) appendFormValue(form, key, value)

  const response = await fetch(`${auth.apiBaseUrl}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`FieldRoutes API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function extractRecords(result: unknown, entity: FieldRoutesEntity): JsonObject[] {
  if (Array.isArray(result)) return result.filter(isRecord)
  if (!isRecord(result)) return []
  const keys = [
    'data',
    'items',
    'results',
    'records',
    entity.plural,
    `${entity.singular}s`,
    `${entity.singular}IDs`,
    `${entity.singular}IDsNoDataExported`,
  ]
  for (const key of keys) {
    const nested = result[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  for (const nested of Object.values(result)) {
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

function searchAction(entity: FieldRoutesEntity) {
  return createAction({
    name: `search_${entity.plural}`,
    displayName: `Search ${entity.displayName}${entity.plural === entity.singular ? '' : 's'}`,
    description: `Search FieldRoutes ${entity.displayName.toLowerCase()} records. Search returns matching IDs, with optional first-page data when includeData is enabled.`,
    requireAuth: true,
    props: {
      parameters: Property.Json({ displayName: 'Search Parameters', description: 'Object of documented FieldRoutes search parameters, including comparator objects where supported.', required: false }),
      includeData: Property.Checkbox({ displayName: 'Include Data', description: 'Include resolved data for the first 1000 matching records where supported.', required: false, defaultValue: true }),
    },
    async run(context) {
      const props = context.propsValue as { parameters?: unknown; includeData?: boolean }
      return fieldRoutesRequest(context.auth, `${entity.path}/search`, {
        ...parseJsonObject(props.parameters, 'Search Parameters'),
        includeData: props.includeData ? 1 : undefined,
      })
    },
  })
}

function getBulkAction(entity: FieldRoutesEntity) {
  return createAction({
    name: `get_${entity.plural}`,
    displayName: `Get ${entity.displayName}${entity.plural === entity.singular ? '' : 's'}`,
    description: `Get one or more FieldRoutes ${entity.displayName.toLowerCase()} records by exact IDs.`,
    requireAuth: true,
    props: {
      ids: Property.ShortText({ displayName: 'IDs', description: 'Comma-separated IDs accepted by the FieldRoutes get endpoint.', required: true }),
      parameters: Property.Json({ displayName: 'Additional Parameters', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { ids: string; parameters?: unknown }
      return fieldRoutesRequest(context.auth, `${entity.path}/get`, {
        [`${entity.singular}IDs`]: props.ids,
        ids: props.ids,
        ...parseJsonObject(props.parameters, 'Additional Parameters'),
      })
    },
  })
}

function mutationAction(entity: FieldRoutesEntity, verb: 'create' | 'update' | 'delete') {
  return createAction({
    name: `${verb}_${entity.singular}`,
    displayName: `${verb[0].toUpperCase()}${verb.slice(1)} ${entity.displayName}`,
    description: `${verb[0].toUpperCase()}${verb.slice(1)} a FieldRoutes ${entity.displayName.toLowerCase()} using documented parameters.`,
    requireAuth: true,
    props: {
      parameters: Property.Json({ displayName: 'Parameters', description: `Documented FieldRoutes ${verb} parameters.`, required: true }),
    },
    async run(context) {
      return fieldRoutesRequest(context.auth, `${entity.path}/${verb}`, parseJsonObject(context.propsValue.parameters, 'Parameters'))
    },
  })
}

function lifecycleAction(entity: FieldRoutesEntity, lifecycle: { name: string; displayName: string; suffix: string; description: string }) {
  return createAction({
    name: lifecycle.name,
    displayName: lifecycle.displayName,
    description: lifecycle.description,
    requireAuth: true,
    props: {
      parameters: Property.Json({ displayName: 'Parameters', description: 'Documented FieldRoutes operation parameters.', required: true }),
    },
    async run(context) {
      return fieldRoutesRequest(context.auth, `${entity.path}/${lifecycle.suffix}`, parseJsonObject(context.propsValue.parameters, 'Parameters'))
    },
  })
}

function actionsForEntity(entity: FieldRoutesEntity) {
  return [
    searchAction(entity),
    getBulkAction(entity),
    ...(entity.canCreate ? [mutationAction(entity, 'create')] : []),
    ...(entity.canUpdate ? [mutationAction(entity, 'update')] : []),
    ...(entity.canDelete ? [mutationAction(entity, 'delete')] : []),
    ...(entity.lifecycle ?? []).map(item => lifecycleAction(entity, item)),
  ]
}

function pollingTrigger(entity: FieldRoutesEntity) {
  return createTrigger({
    name: `${entity.singular}_created_or_updated`,
    displayName: `${entity.displayName} Created or Updated`,
    description: `Poll FieldRoutes ${entity.displayName.toLowerCase()} search results after an initial baseline.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      parameters: Property.Json({ displayName: 'Search Parameters', description: 'Additional search parameters to include.', required: false }),
    },
    sampleData: { id: '123', dateUpdated: '2026-06-22' },
    async onEnable(context) {
      await context.store.put(`${entity.plural}:lastPoll`, new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete(`${entity.plural}:lastPoll`)
    },
    async run(context) {
      const lastPoll = (await context.store.get(`${entity.plural}:lastPoll`) as string) || new Date().toISOString()
      const props = context.propsValue as { parameters?: unknown }
      const result = await fieldRoutesRequest(context.auth, `${entity.path}/search`, {
        ...parseJsonObject(props.parameters, 'Search Parameters'),
        includeData: 1,
        dateUpdated: { operator: '>', value: lastPoll.slice(0, 10) },
      })
      await context.store.put(`${entity.plural}:lastPoll`, new Date().toISOString())
      const since = new Date(lastPoll).getTime()
      return extractRecords(result, entity).filter((record) => recordTime(record, entity.timestampKeys) > since)
    },
  })
}

export const fieldroutes = createPiece({
  displayName: 'FieldRoutes',
  description: 'Pest and lawn field-service operations for customers, subscriptions, tickets, appointments, payments, contracts, notes, documents, and reviews.',
  logoUrl: 'https://weavz.io/integrations/fieldroutes.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'API Credentials',
    description: 'FieldRoutes/PestRoutes API base URL plus authentication token and key.',
    required: true,
    props: {
      apiBaseUrl: Property.ShortText({
        displayName: 'API Base URL',
        description: 'Tenant API URL ending in /api, for example https://example.pestroutes.com/api.',
        required: true,
      }),
      authenticationToken: PieceAuth.SecretText({ displayName: 'Authentication Token', required: true }),
      authenticationKey: PieceAuth.SecretText({ displayName: 'Authentication Key', required: true }),
    },
  }),
  actions: [
    ...actionsForEntity(entities.customers),
    ...actionsForEntity(entities.subscriptions),
    ...actionsForEntity(entities.tickets),
    ...actionsForEntity(entities.appointments),
    ...actionsForEntity(entities.employees),
    ...actionsForEntity(entities.payments),
    ...actionsForEntity(entities.contracts),
    ...actionsForEntity(entities.notes),
    ...actionsForEntity(entities.documents),
    ...actionsForEntity(entities.reviews),
  ],
  triggers: [
    pollingTrigger(entities.customers),
    pollingTrigger(entities.subscriptions),
    pollingTrigger(entities.tickets),
    pollingTrigger(entities.appointments),
    pollingTrigger(entities.payments),
    pollingTrigger(entities.notes),
  ],
})
