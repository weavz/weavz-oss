import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.folk.app/v1'

type FolkMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
type JsonObject = Record<string, unknown>

type FolkListResponse<T = JsonObject> = {
  data?: {
    items?: T[]
    pagination?: {
      nextLink?: string
    }
  }
}

type FolkWebhookResponse = {
  data?: {
    id?: string
    signingSecret?: string
  }
}

type ArrayInput = Array<string | { value?: string }>

function getAuthToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  if (auth && typeof auth === 'object' && 'secret_text' in auth && typeof (auth as { secret_text?: unknown }).secret_text === 'string') {
    return (auth as { secret_text: string }).secret_text
  }
  return ''
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) return '/'
  if (/^https:\/\/api\.folk\.app\/v1\//.test(trimmed)) return trimmed.slice('https://api.folk.app/v1'.length)
  if (/^https:\/\/api\.folk\.app\//.test(trimmed)) return trimmed.slice('https://api.folk.app'.length).replace(/^\/v1/, '') || '/'
  return trimmed.startsWith('/v1/') ? trimmed.slice('/v1'.length) : (trimmed.startsWith('/') ? trimmed : `/${trimmed}`)
}

function addQuery(path: string, params: URLSearchParams): string {
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  )
}

function toStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = (value as ArrayInput)
    .map(item => typeof item === 'string' ? item : item.value)
    .filter((item): item is string => Boolean(item))
  return items.length > 0 ? items : undefined
}

function toIdObjects(value: unknown): Array<{ id: string }> | undefined {
  const ids = toStringArray(value)
  return ids?.map(id => ({ id }))
}

function toCompanyObjects(companyIds: unknown, companyNames: unknown): Array<{ id: string } | { name: string }> | undefined {
  const companies: Array<{ id: string } | { name: string }> = []
  for (const id of toStringArray(companyIds) ?? []) companies.push({ id })
  for (const name of toStringArray(companyNames) ?? []) companies.push({ name })
  return companies.length > 0 ? companies : undefined
}

function optionalJsonObject(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function appendLikeFilter(params: URLSearchParams, field: string, value?: string) {
  if (value) params.append(`filter[${field}][like]`, value)
}

async function folkRequest<T = unknown>(token: string, path: string, method: FolkMethod = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`${BASE_URL}${normalizePath(path)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  let data: unknown
  try {
    data = text ? JSON.parse(text) : undefined
  } catch {
    data = text
  }
  if (!response.ok) {
    throw new Error(`Folk CRM API error (${response.status}): ${text || response.statusText}`)
  }
  return data as T
}

function personPayload(props: JsonObject): JsonObject {
  return compactObject({
    firstName: props.firstName,
    lastName: props.lastName,
    fullName: props.fullName,
    description: props.description,
    birthday: props.birthday,
    jobTitle: props.jobTitle,
    groups: toIdObjects(props.groupIds),
    companies: toCompanyObjects(props.companyIds, props.companyNames),
    addresses: toStringArray(props.addresses),
    emails: toStringArray(props.emails),
    phones: toStringArray(props.phones),
    urls: toStringArray(props.urls),
    customFieldValues: optionalJsonObject(props.customFieldValues),
  })
}

function companyPayload(props: JsonObject): JsonObject {
  return compactObject({
    name: props.name,
    description: props.description,
    fundingRaised: props.fundingRaised,
    lastFundingDate: props.lastFundingDate,
    industry: props.industry,
    foundationYear: props.foundationYear,
    employeeRange: props.employeeRange,
    groups: toIdObjects(props.groupIds),
    addresses: toStringArray(props.addresses),
    emails: toStringArray(props.emails),
    phones: toStringArray(props.phones),
    urls: toStringArray(props.urls),
    customFieldValues: optionalJsonObject(props.customFieldValues),
  })
}

const textArrayProperty = (displayName: string, description: string, itemDisplayName: string) => Property.Array({
  displayName,
  description,
  required: false,
  properties: {
    value: Property.ShortText({ displayName: itemDisplayName, required: true }),
  },
})

const groupIdsProperty = Property.Array({
  displayName: 'Group IDs',
  description: 'Folk group IDs to add this record to, e.g. grp_5fa60242-0756-4e31-8cca-30c2c5ff1ac2.',
  required: false,
  properties: {
    value: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
})

const companyIdsProperty = Property.Array({
  displayName: 'Company IDs',
  description: 'Existing Folk company IDs to associate with the person. The first company is primary.',
  required: false,
  properties: {
    value: Property.ShortText({ displayName: 'Company ID', required: true }),
  },
})

const companyNamesProperty = Property.Array({
  displayName: 'Company Names',
  description: 'Company names to associate with the person. Folk creates a company if no matching company exists.',
  required: false,
  properties: {
    value: Property.ShortText({ displayName: 'Company Name', required: true }),
  },
})

const employeeRangeProperty = Property.StaticDropdown({
  displayName: 'Employee Range',
  required: false,
  options: {
    options: [
      { label: '1-10', value: '1-10' },
      { label: '11-50', value: '11-50' },
      { label: '51-200', value: '51-200' },
      { label: '201-500', value: '201-500' },
      { label: '501-1000', value: '501-1000' },
      { label: '1001-5000', value: '1001-5000' },
      { label: '5001-10000', value: '5001-10000' },
      { label: '10000+', value: '10000+' },
    ],
  },
})

const commonListProps = {
  limit: Property.Number({ displayName: 'Limit', description: 'Number of records to return (1-100).', required: false, defaultValue: 20 }),
  cursor: Property.ShortText({ displayName: 'Cursor', description: 'Pagination cursor from a previous response.', required: false }),
  combinator: Property.StaticDropdown({
    displayName: 'Filter Combinator',
    description: 'Logical operator used when more than one filter is provided.',
    required: false,
    defaultValue: 'and',
    options: {
      options: [
        { label: 'AND', value: 'and' },
        { label: 'OR', value: 'or' },
      ],
    },
  }),
}

const personProps = {
  firstName: Property.ShortText({ displayName: 'First Name', required: false }),
  lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
  fullName: Property.ShortText({ displayName: 'Full Name', description: 'Alternative to first and last name.', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  birthday: Property.ShortText({ displayName: 'Birthday', description: 'Date in YYYY-MM-DD format.', required: false }),
  jobTitle: Property.ShortText({ displayName: 'Job Title', required: false }),
  companyIds: companyIdsProperty,
  companyNames: companyNamesProperty,
  groupIds: groupIdsProperty,
  addresses: textArrayProperty('Addresses', 'Postal addresses. The first address is primary.', 'Address'),
  emails: textArrayProperty('Emails', 'Email addresses. The first email is primary.', 'Email'),
  phones: textArrayProperty('Phones', 'Phone numbers. The first phone number is primary.', 'Phone'),
  urls: textArrayProperty('URLs', 'URLs. The first URL is primary.', 'URL'),
  customFieldValues: Property.Json({
    displayName: 'Custom Field Values',
    description: 'Object grouped by group ID, e.g. {"grp_...":{"Status":"Active"}}. The group IDs must also be in Group IDs.',
    required: false,
  }),
}

const companyProps = {
  name: Property.ShortText({ displayName: 'Company Name', required: false }),
  description: Property.LongText({ displayName: 'Description', required: false }),
  fundingRaised: Property.Number({ displayName: 'Funding Raised', description: 'Amount raised in USD.', required: false }),
  lastFundingDate: Property.ShortText({ displayName: 'Last Funding Date', description: 'Date in YYYY-MM-DD format.', required: false }),
  industry: Property.ShortText({ displayName: 'Industry', required: false }),
  foundationYear: Property.ShortText({ displayName: 'Foundation Year', description: 'Year in YYYY format.', required: false }),
  employeeRange: employeeRangeProperty,
  groupIds: groupIdsProperty,
  addresses: textArrayProperty('Addresses', 'Postal addresses. The first address is primary.', 'Address'),
  emails: textArrayProperty('Emails', 'Email addresses. The first email is primary.', 'Email'),
  phones: textArrayProperty('Phones', 'Phone numbers. The first phone number is primary.', 'Phone'),
  urls: textArrayProperty('URLs', 'URLs. The first URL is primary.', 'URL'),
  customFieldValues: Property.Json({
    displayName: 'Custom Field Values',
    description: 'Object grouped by group ID, e.g. {"grp_...":{"Status":"Active"}}. The group IDs must also be in Group IDs.',
    required: false,
  }),
}

const createPersonAction = createAction({
  name: 'create_person',
  displayName: 'Create Person',
  description: 'Create a person in Folk CRM.',
  requireAuth: true,
  props: personProps,
  async run(context) {
    const payload = personPayload(context.propsValue as JsonObject)
    return folkRequest(getAuthToken(context.auth), '/people', 'POST', payload)
  },
})

const findPersonAction = createAction({
  name: 'find_person',
  displayName: 'Find Person',
  description: 'Find people by name, email, company, group, or pagination cursor.',
  requireAuth: true,
  props: {
    ...commonListProps,
    nameFilter: Property.ShortText({ displayName: 'Name Filter', description: 'Matches full name with the Folk like operator.', required: false }),
    emailFilter: Property.ShortText({ displayName: 'Email Filter', description: 'Matches email with the Folk like operator.', required: false }),
    companyId: Property.ShortText({ displayName: 'Company ID', description: 'Only return people associated with this Folk company ID.', required: false }),
    groupId: Property.ShortText({ displayName: 'Group ID', description: 'Only return people in this Folk group ID.', required: false }),
  },
  async run(context) {
    const { limit, cursor, combinator, nameFilter, emailFilter, companyId, groupId } = context.propsValue as unknown as {
      limit?: number; cursor?: string; combinator?: string; nameFilter?: string; emailFilter?: string; companyId?: string; groupId?: string
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 20))
    if (cursor) params.set('cursor', cursor)
    if (combinator) params.set('combinator', combinator)
    appendLikeFilter(params, 'fullName', nameFilter)
    appendLikeFilter(params, 'emails', emailFilter)
    if (companyId) params.append('filter[companies][in][id]', companyId)
    if (groupId) params.append('filter[groups][in][id]', groupId)
    return folkRequest<FolkListResponse>(getAuthToken(context.auth), addQuery('/people', params))
  },
})

const getPersonAction = createAction({
  name: 'get_person',
  displayName: 'Get Person',
  description: 'Get a person by Folk person ID.',
  requireAuth: true,
  props: {
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
  },
  async run(context) {
    const { personId } = context.propsValue as unknown as { personId: string }
    return folkRequest(getAuthToken(context.auth), `/people/${encodeURIComponent(personId)}`)
  },
})

const updatePersonAction = createAction({
  name: 'update_person',
  displayName: 'Update Person',
  description: 'Update a person. List fields replace the existing Folk list value when provided.',
  requireAuth: true,
  props: {
    personId: Property.ShortText({ displayName: 'Person ID', required: true }),
    ...personProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { personId: string }
    const payload = personPayload(props)
    return folkRequest(getAuthToken(context.auth), `/people/${encodeURIComponent(props.personId)}`, 'PATCH', payload)
  },
})

const createCompanyAction = createAction({
  name: 'create_company',
  displayName: 'Create Company',
  description: 'Create a company in Folk CRM. If the name already exists, Folk returns the existing company.',
  requireAuth: true,
  props: {
    ...companyProps,
    name: Property.ShortText({ displayName: 'Company Name', required: true }),
  },
  async run(context) {
    const payload = companyPayload(context.propsValue as JsonObject)
    return folkRequest(getAuthToken(context.auth), '/companies', 'POST', payload)
  },
})

const findCompanyAction = createAction({
  name: 'find_company',
  displayName: 'Find Company',
  description: 'Find companies by name, email, group, or pagination cursor.',
  requireAuth: true,
  props: {
    ...commonListProps,
    nameFilter: Property.ShortText({ displayName: 'Name Filter', description: 'Matches company name with the Folk like operator.', required: false }),
    emailFilter: Property.ShortText({ displayName: 'Email Filter', description: 'Matches email with the Folk like operator.', required: false }),
    groupId: Property.ShortText({ displayName: 'Group ID', description: 'Only return companies in this Folk group ID.', required: false }),
  },
  async run(context) {
    const { limit, cursor, combinator, nameFilter, emailFilter, groupId } = context.propsValue as unknown as {
      limit?: number; cursor?: string; combinator?: string; nameFilter?: string; emailFilter?: string; groupId?: string
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 20))
    if (cursor) params.set('cursor', cursor)
    if (combinator) params.set('combinator', combinator)
    appendLikeFilter(params, 'name', nameFilter)
    appendLikeFilter(params, 'emails', emailFilter)
    if (groupId) params.append('filter[groups][in][id]', groupId)
    return folkRequest<FolkListResponse>(getAuthToken(context.auth), addQuery('/companies', params))
  },
})

const getCompanyAction = createAction({
  name: 'get_company',
  displayName: 'Get Company',
  description: 'Get a company by Folk company ID.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
  },
  async run(context) {
    const { companyId } = context.propsValue as unknown as { companyId: string }
    return folkRequest(getAuthToken(context.auth), `/companies/${encodeURIComponent(companyId)}`)
  },
})

const updateCompanyAction = createAction({
  name: 'update_company',
  displayName: 'Update Company',
  description: 'Update a company. List fields replace the existing Folk list value when provided.',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company ID', required: true }),
    ...companyProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { companyId: string }
    const payload = companyPayload(props)
    return folkRequest(getAuthToken(context.auth), `/companies/${encodeURIComponent(props.companyId)}`, 'PATCH', payload)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Folk CRM API.',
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
          { label: 'PATCH', value: 'PATCH' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path, e.g. /people, /companies, or /v1/webhooks.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: FolkMethod; path: string; body?: unknown }
    return folkRequest(getAuthToken(context.auth), path, method, body)
  },
})

async function createFolkWebhook(context: {
  auth: unknown
  webhookUrl: string
  store: {
    put(key: string, value: unknown): Promise<unknown>
  }
  propsValue?: JsonObject
}, eventType: string) {
  const subscribedEvent: { eventType: string; filter?: { groupId: string } } = { eventType }
  const groupId = context.propsValue?.groupId
  if (typeof groupId === 'string' && groupId) subscribedEvent.filter = { groupId }

  const webhook = await folkRequest<FolkWebhookResponse>(getAuthToken(context.auth), '/webhooks', 'POST', {
    name: `Weavz ${eventType} ${Date.now()}`,
    targetUrl: context.webhookUrl,
    subscribedEvents: [subscribedEvent],
  })

  if (webhook.data?.id) await context.store.put('webhookId', webhook.data.id)
  if (webhook.data?.signingSecret) await context.store.put('signingSecret', webhook.data.signingSecret)
}

async function deleteFolkWebhook(context: {
  auth: unknown
  store: {
    get<T>(key: string): Promise<T | null>
    delete?(key: string): Promise<void>
  }
}) {
  const webhookId = await context.store.get<string>('webhookId')
  if (!webhookId) return
  try {
    await folkRequest(getAuthToken(context.auth), `/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
  } catch {
    // The webhook may have already been removed or deactivated in Folk.
  }
  await context.store.delete?.('webhookId')
  await context.store.delete?.('signingSecret')
}

function eventTrigger({
  name,
  displayName,
  description,
  eventType,
  sampleResourceId,
  sampleUrl,
}: {
  name: string
  displayName: string
  description: string
  eventType: string
  sampleResourceId: string
  sampleUrl: string
}) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      groupId: Property.ShortText({ displayName: 'Group ID', description: 'Optional Folk group ID filter.', required: false }),
    },
    sampleData: {
      id: 'evt_6004f2ef-dcc3-4c56-a704-9326730ad100',
      type: eventType,
      createdAt: '2025-09-30T09:55:52.715Z',
      source: 'https://api.folk.app/v1/webhooks/wbk_2f15ec4f-0f70-4884-a43d-1f88ef7a6665',
      data: {
        id: sampleResourceId,
        url: sampleUrl,
      },
    },
    async onEnable(context) {
      await createFolkWebhook(context, eventType)
    },
    async onDisable(context) {
      await deleteFolkWebhook(context)
    },
    async run(context) {
      const payload = context.payload.body as { type?: string }
      return payload.type === eventType ? [payload] : []
    },
  })
}

const personCreatedTrigger = eventTrigger({
  name: 'person_created',
  displayName: 'Person Created',
  description: 'Triggers when a person is created in Folk CRM.',
  eventType: 'person.created',
  sampleResourceId: 'per_05837e2d-9bf7-4f17-8729-e95f1be4de67',
  sampleUrl: 'https://api.folk.app/v1/people/per_05837e2d-9bf7-4f17-8729-e95f1be4de67',
})

const personUpdatedTrigger = eventTrigger({
  name: 'person_updated',
  displayName: 'Person Updated',
  description: 'Triggers when a person is updated in Folk CRM.',
  eventType: 'person.updated',
  sampleResourceId: 'per_05837e2d-9bf7-4f17-8729-e95f1be4de67',
  sampleUrl: 'https://api.folk.app/v1/people/per_05837e2d-9bf7-4f17-8729-e95f1be4de67',
})

const personDeletedTrigger = eventTrigger({
  name: 'person_deleted',
  displayName: 'Person Deleted',
  description: 'Triggers when a person is deleted in Folk CRM.',
  eventType: 'person.deleted',
  sampleResourceId: 'per_05837e2d-9bf7-4f17-8729-e95f1be4de67',
  sampleUrl: 'https://api.folk.app/v1/people/per_05837e2d-9bf7-4f17-8729-e95f1be4de67',
})

const companyCreatedTrigger = eventTrigger({
  name: 'company_created',
  displayName: 'Company Created',
  description: 'Triggers when a company is created in Folk CRM.',
  eventType: 'company.created',
  sampleResourceId: 'com_05837e2d-9bf7-4f17-8729-e95f1be4de67',
  sampleUrl: 'https://api.folk.app/v1/companies/com_05837e2d-9bf7-4f17-8729-e95f1be4de67',
})

const companyUpdatedTrigger = eventTrigger({
  name: 'company_updated',
  displayName: 'Company Updated',
  description: 'Triggers when a company is updated in Folk CRM.',
  eventType: 'company.updated',
  sampleResourceId: 'com_05837e2d-9bf7-4f17-8729-e95f1be4de67',
  sampleUrl: 'https://api.folk.app/v1/companies/com_05837e2d-9bf7-4f17-8729-e95f1be4de67',
})

const companyDeletedTrigger = eventTrigger({
  name: 'company_deleted',
  displayName: 'Company Deleted',
  description: 'Triggers when a company is deleted in Folk CRM.',
  eventType: 'company.deleted',
  sampleResourceId: 'com_05837e2d-9bf7-4f17-8729-e95f1be4de67',
  sampleUrl: 'https://api.folk.app/v1/companies/com_05837e2d-9bf7-4f17-8729-e95f1be4de67',
})

export const folkCrm = createPiece({
  displayName: 'Folk CRM',
  description: 'CRM for managing people, companies, and relationships',
  logoUrl: 'https://weavz.io/integrations/folk-crm.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Folk API key from workspace settings under API keys. Requests use Authorization: Bearer <API key>.',
    required: true,
    validate: async ({ auth }) => {
      try {
        await folkRequest(getAuthToken(auth), '/people?limit=1')
        return { valid: true }
      } catch {
        return { valid: false, error: 'Invalid Folk API key' }
      }
    },
  }),
  actions: [
    createPersonAction,
    findPersonAction,
    getPersonAction,
    updatePersonAction,
    createCompanyAction,
    findCompanyAction,
    getCompanyAction,
    updateCompanyAction,
    customApiCallAction,
  ],
  triggers: [
    personCreatedTrigger,
    personUpdatedTrigger,
    personDeletedTrigger,
    companyCreatedTrigger,
    companyUpdatedTrigger,
    companyDeletedTrigger,
  ],
})
