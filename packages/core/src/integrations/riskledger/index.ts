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
  const response = await fetch(`https://api.riskledger.com/alpha${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Risk Ledger API key')}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Risk Ledger API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listRisks = createAction({
  name: 'list_risks',
  displayName: 'List Risks',
  description: 'List risks related to your Risk Ledger organization.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const params = new URLSearchParams()
    addParams(params, context.propsValue as JsonRecord, ['limit', 'offset'])
    return request(context.auth, `/risks${params.size ? `?${params}` : ''}`)
  },
})

const getRisk = createAction({
  name: 'get_risk',
  displayName: 'Get Risk',
  description: 'Get a Risk Ledger risk by UUID.',
  requireAuth: true,
  props: { riskId: Property.ShortText({ displayName: 'Risk ID', required: true }) },
  async run(context) {
    return request(context.auth, `/risks/${encodeURIComponent((context.propsValue as { riskId: string }).riskId)}`)
  },
})

const listSuppliers = createAction({
  name: 'list_suppliers',
  displayName: 'List Suppliers',
  description: 'Filter, sort, and paginate connected Risk Ledger suppliers.',
  requireAuth: true,
  props: {
    filter: Property.Json({ displayName: 'Filter', description: 'Optional DatasetRequest filter expression.', required: false }),
    sort: Property.Json({ displayName: 'Sort', description: 'Optional array of sort options.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return request(context.auth, '/suppliers', {
      method: 'POST',
      body: JSON.stringify({
        ...(props.filter ? { filter: props.filter } : {}),
        ...(props.sort ? { sort: props.sort } : {}),
        ...(props.limit !== undefined || props.offset !== undefined ? { page: { limit: props.limit, offset: props.offset } } : {}),
      }),
    })
  },
})

const getSupplier = createAction({
  name: 'get_supplier',
  displayName: 'Get Supplier',
  description: 'Get a connected Risk Ledger supplier by UUID.',
  requireAuth: true,
  props: { supplierId: Property.ShortText({ displayName: 'Supplier ID', required: true }) },
  async run(context) {
    return request(context.auth, `/suppliers/${encodeURIComponent((context.propsValue as { supplierId: string }).supplierId)}`)
  },
})

const getSupplierPropertyValues = createAction({
  name: 'get_supplier_property_values',
  displayName: 'Get Supplier Property Values',
  description: 'Get all custom property values associated to a Risk Ledger supplier.',
  requireAuth: true,
  props: { supplierId: Property.ShortText({ displayName: 'Supplier ID', required: true }) },
  async run(context) {
    return request(context.auth, `/suppliers/${encodeURIComponent((context.propsValue as { supplierId: string }).supplierId)}/propertyValues`)
  },
})

const getControl = createAction({
  name: 'get_framework_control',
  displayName: 'Get Framework Control',
  description: 'Get an individual section/control from the Risk Ledger assessment framework.',
  requireAuth: true,
  props: { controlId: Property.ShortText({ displayName: 'Control ID', required: true }) },
  async run(context) {
    return request(context.auth, `/framework/controls/${encodeURIComponent((context.propsValue as { controlId: string }).controlId)}`)
  },
})

const getDomain = createAction({
  name: 'get_framework_domain',
  displayName: 'Get Framework Domain',
  description: 'Get an individual domain/question group from the Risk Ledger assessment framework.',
  requireAuth: true,
  props: { domainId: Property.ShortText({ displayName: 'Domain ID', required: true }) },
  async run(context) {
    return request(context.auth, `/framework/domains/${encodeURIComponent((context.propsValue as { domainId: string }).domainId)}`)
  },
})

const getCurrentOrganisation = createAction({
  name: 'get_current_organisation',
  displayName: 'Get Current Organisation',
  description: 'Retrieve details of the authenticated Risk Ledger organisation.',
  requireAuth: true,
  props: {},
  async run(context) {
    return request(context.auth, '/organisations/me')
  },
})

const getPublicOrganisation = createAction({
  name: 'get_public_organisation',
  displayName: 'Get Public Organisation',
  description: 'Retrieve public Risk Ledger organisation information by ID.',
  requireAuth: true,
  props: { organisationId: Property.ShortText({ displayName: 'Organisation ID', required: true }) },
  async run(context) {
    return request(context.auth, `/organisations/${encodeURIComponent((context.propsValue as { organisationId: string }).organisationId)}`)
  },
})

const getUser = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get a Risk Ledger user by ID.',
  requireAuth: true,
  props: { userId: Property.ShortText({ displayName: 'User ID', required: true }) },
  async run(context) {
    return request(context.auth, `/users/${encodeURIComponent((context.propsValue as { userId: string }).userId)}`)
  },
})

const listProperties = createAction({
  name: 'list_custom_properties',
  displayName: 'List Custom Properties',
  description: 'Get a list of custom properties for all Risk Ledger suppliers.',
  requireAuth: true,
  props: {},
  async run(context) {
    return request(context.auth, '/properties')
  },
})

const highRiskSuppliers = createTrigger({
  name: 'high_risk_suppliers',
  displayName: 'High Risk Suppliers',
  description: 'Poll suppliers using a supplied Risk Ledger DatasetRequest filter, such as criticality or compliance fields.',
  type: TriggerStrategy.POLLING,
  props: {
    filter: Property.Json({ displayName: 'Filter', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  sampleData: { id: 'supplier-id', name: 'Acme Inc', percentageCompliance: 45 },
  async onEnable(context) {
    await context.store.put('seenSupplierIds', [])
  },
  async onDisable(context) {
    await context.store.delete('seenSupplierIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const result = await request(context.auth, '/suppliers', {
      method: 'POST',
      body: JSON.stringify({ filter: props.filter, page: { limit: props.limit ?? 100 } }),
    }) as { suppliers?: Array<JsonRecord> }
    const suppliers = result.suppliers ?? []
    const seen = new Set((await context.store.get('seenSupplierIds') ?? []) as string[])
    const next = new Set(seen)
    const fresh: JsonRecord[] = []
    for (const supplier of suppliers) {
      const id = String(supplier.id ?? '')
      if (!id) continue
      if (!seen.has(id)) fresh.push(supplier)
      next.add(id)
    }
    await context.store.put('seenSupplierIds', [...next])
    return fresh
  },
})

export const riskledger = createPiece({
  displayName: 'Risk Ledger',
  description: 'Supply-chain security and vendor-risk APIs for suppliers, risks, framework controls, users, and custom properties.',
  logoUrl: 'https://weavz.io/integrations/riskledger.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Risk Ledger API Key',
    description: 'API key from Risk Ledger Settings -> API Keys.',
    required: true,
  }),
  actions: [
    listSuppliers,
    getSupplier,
    getSupplierPropertyValues,
    listRisks,
    getRisk,
    getControl,
    getDomain,
    getCurrentOrganisation,
    getPublicOrganisation,
    getUser,
    listProperties,
  ],
  triggers: [highRiskSuppliers],
})
