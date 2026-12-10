import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type AppFolioAuth = { clientId: string; clientSecret: string; subdomain: string }

async function appfolioRequest(auth: AppFolioAuth, path: string, method = 'GET', body?: unknown) {
  const baseUrl = `https://${auth.subdomain}.appfolio.com/api/v1`
  const credentials = btoa(`${auth.clientId}:${auth.clientSecret}`)
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`AppFolio API error (${response.status}): ${error}`)
  }
  const text = await response.text()
  return text ? JSON.parse(text) : null
}

function appfolioResourcePath(resource: string, id?: string) {
  return id ? `/${resource}/${encodeURIComponent(id)}.json` : `/${resource}.json`
}

function appendPaging(params: URLSearchParams, pageSize?: number, pageCursor?: string) {
  params.set('page_size', String(pageSize ?? 50))
  if (pageCursor) params.set('page_cursor', pageCursor)
}

function appendIf(params: URLSearchParams, key: string, value?: string) {
  if (value) params.set(key, value)
}

function appfolioListAction(
  name: string,
  displayName: string,
  description: string,
  resource: string,
  extraProps: Record<string, any> = {},
  mapFilters: (props: Record<string, unknown>, params: URLSearchParams) => void = () => {},
) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      pageCursor: Property.ShortText({ displayName: 'Page Cursor', description: 'Cursor for pagination.', required: false }),
      lastUpdatedAtFrom: Property.ShortText({ displayName: 'Last Updated At From', description: 'Filter records updated since this ISO timestamp or date when supported by AppFolio.', required: false }),
      ...extraProps,
    },
    async run(context) {
      const { pageSize, pageCursor, lastUpdatedAtFrom, ...rest } = context.propsValue as Record<string, unknown>
      const params = new URLSearchParams()
      appendPaging(params, pageSize as number | undefined, pageCursor as string | undefined)
      appendIf(params, 'last_updated_at_from', lastUpdatedAtFrom as string | undefined)
      mapFilters(rest, params)
      return appfolioRequest(context.auth as unknown as AppFolioAuth, `${appfolioResourcePath(resource)}?${params}`)
    },
  })
}

function appfolioCreateAction(name: string, displayName: string, description: string, resource: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Request Body', description: 'Provider request body for this AppFolio resource.', required: true }),
    },
    async run(context) {
      const { body } = context.propsValue as { body: unknown }
      return appfolioRequest(context.auth as unknown as AppFolioAuth, appfolioResourcePath(resource), 'POST', body)
    },
  })
}

function appfolioUpdateAction(name: string, displayName: string, description: string, resource: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      id: Property.ShortText({ displayName: 'Record ID', description: 'The AppFolio record ID to update.', required: true }),
      body: Property.Json({ displayName: 'Request Body', description: 'Provider request body for this AppFolio resource.', required: true }),
    },
    async run(context) {
      const { id, body } = context.propsValue as { id: string; body: unknown }
      return appfolioRequest(context.auth as unknown as AppFolioAuth, appfolioResourcePath(resource, id), 'PUT', body)
    },
  })
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['items', 'results', 'data', 'records']) {
      if (Array.isArray(record[key])) return record[key] as Array<Record<string, unknown>>
    }
  }
  return []
}

function recordUpdatedAt(record: Record<string, unknown>) {
  return String(record.LastUpdatedAt ?? record.last_updated_at ?? record.lastUpdatedAt ?? record.UpdatedAt ?? record.updated_at ?? '')
}

function appfolioPollingTrigger(name: string, displayName: string, description: string, resource: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: { Id: '12345', LastUpdatedAt: '2026-06-22T00:00:00Z' },
    async onEnable(context) {
      await context.store.put('lastPoll', new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete('lastPoll')
    },
    async run(context) {
      const auth = context.auth as unknown as AppFolioAuth
      const lastPoll = ((await context.store.get('lastPoll')) as string | null) || new Date(0).toISOString()
      const params = new URLSearchParams()
      appendPaging(params, 100)
      params.set('last_updated_at_from', lastPoll)
      const result = await appfolioRequest(auth, `${appfolioResourcePath(resource)}?${params}`)
      await context.store.put('lastPoll', new Date().toISOString())
      return asRecords(result).filter(record => {
        const updatedAt = recordUpdatedAt(record)
        return updatedAt && new Date(updatedAt) > new Date(lastPoll)
      })
    },
  })
}

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List all properties in AppFolio',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', description: 'Cursor for pagination', required: false }),
    propertyType: Property.ShortText({ displayName: 'Property Type', description: 'Filter by property type (e.g., residential, commercial)', required: false }),
  },
  async run(context) {
    const { pageSize, pageCursor, propertyType } = context.propsValue as unknown as { pageSize?: number; pageCursor?: string; propertyType?: string }
    const auth = context.auth as unknown as AppFolioAuth
    const params = new URLSearchParams()
    appendPaging(params, pageSize, pageCursor)
    appendIf(params, 'property_type', propertyType)
    return appfolioRequest(auth, `/properties.json?${params}`)
  },
})

const listTenantsAction = createAction({
  name: 'list_tenants',
  displayName: 'List Tenants',
  description: 'List all tenants in AppFolio',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', description: 'Cursor for pagination', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [{ label: 'Current', value: 'current' }, { label: 'Past', value: 'past' }, { label: 'Future', value: 'future' }] },
    }),
  },
  async run(context) {
    const { pageSize, pageCursor, status } = context.propsValue as unknown as { pageSize?: number; pageCursor?: string; status?: string }
    const auth = context.auth as unknown as AppFolioAuth
    const params = new URLSearchParams()
    appendPaging(params, pageSize, pageCursor)
    appendIf(params, 'status', status)
    return appfolioRequest(auth, `/tenants.json?${params}`)
  },
})

const listLeasesAction = createAction({
  name: 'list_leases',
  displayName: 'List Leases',
  description: 'List all leases in AppFolio',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', description: 'Cursor for pagination', required: false }),
    propertyId: Property.ShortText({ displayName: 'Property ID', description: 'Filter by property ID', required: false }),
  },
  async run(context) {
    const { pageSize, pageCursor, propertyId } = context.propsValue as unknown as { pageSize?: number; pageCursor?: string; propertyId?: string }
    const auth = context.auth as unknown as AppFolioAuth
    const params = new URLSearchParams()
    appendPaging(params, pageSize, pageCursor)
    appendIf(params, 'property_id', propertyId)
    return appfolioRequest(auth, `/leases.json?${params}`)
  },
})

const listUnitsAction = appfolioListAction('list_units', 'List Units', 'List AppFolio units with optional property filters.', 'units', {
  propertyIds: Property.ShortText({ displayName: 'Property IDs', description: 'Comma-separated AppFolio property IDs.', required: false }),
  includeHidden: Property.Checkbox({ displayName: 'Include Hidden', required: false, defaultValue: false }),
}, (props, params) => {
  appendIf(params, 'property_ids', props.propertyIds as string | undefined)
  if (props.includeHidden) params.set('include_hidden', 'true')
})
const updateUnitAction = appfolioUpdateAction('update_unit', 'Update Unit', 'Update an AppFolio unit.', 'units')

const listListingsAction = appfolioListAction('list_listings', 'List Listings', 'List AppFolio listings for rental marketing and availability workflows.', 'listings', {
  propertyId: Property.ShortText({ displayName: 'Property ID', required: false }),
}, (props, params) => appendIf(params, 'property_id', props.propertyId as string | undefined))

const listOwnersAction = appfolioListAction('list_owners', 'List Owners', 'List AppFolio property owners.', 'owners')
const createOwnerAction = appfolioCreateAction('create_owner', 'Create Owner', 'Create an AppFolio owner.', 'owners')
const updateOwnerAction = appfolioUpdateAction('update_owner', 'Update Owner', 'Update an AppFolio owner.', 'owners')

const listVendorsAction = appfolioListAction('list_vendors', 'List Vendors', 'List AppFolio vendors.', 'vendors', {
  includeHidden: Property.Checkbox({ displayName: 'Include Hidden', required: false, defaultValue: false }),
}, (props, params) => {
  if (props.includeHidden) params.set('include_hidden', 'true')
})
const createVendorAction = appfolioCreateAction('create_vendor', 'Create Vendor', 'Create an AppFolio vendor.', 'vendors')
const updateVendorAction = appfolioUpdateAction('update_vendor', 'Update Vendor', 'Update an AppFolio vendor.', 'vendors')

const listWorkOrdersAction = appfolioListAction('list_work_orders', 'List Work Orders', 'List AppFolio work orders for maintenance operations.', 'work_orders', {
  propertyId: Property.ShortText({ displayName: 'Property ID', required: false }),
  unitId: Property.ShortText({ displayName: 'Unit ID', required: false }),
  statuses: Property.ShortText({ displayName: 'Statuses', description: 'Comma-separated work order statuses.', required: false }),
}, (props, params) => {
  appendIf(params, 'property_id', props.propertyId as string | undefined)
  appendIf(params, 'unit_id', props.unitId as string | undefined)
  appendIf(params, 'statuses', props.statuses as string | undefined)
})
const createWorkOrderAction = appfolioCreateAction('create_work_order', 'Create Work Order', 'Create an AppFolio work order.', 'work_orders')
const updateWorkOrderAction = appfolioUpdateAction('update_work_order', 'Update Work Order', 'Update an AppFolio work order.', 'work_orders')

const listBillsAction = appfolioListAction('list_bills', 'List Bills', 'List AppFolio bills.', 'bills', {
  propertyId: Property.ShortText({ displayName: 'Property ID', required: false }),
  vendorId: Property.ShortText({ displayName: 'Vendor ID', required: false }),
}, (props, params) => {
  appendIf(params, 'property_id', props.propertyId as string | undefined)
  appendIf(params, 'vendor_id', props.vendorId as string | undefined)
})
const createBillAction = appfolioCreateAction('create_bill', 'Create Bill', 'Create an AppFolio bill.', 'bills')
const updateBillAction = appfolioUpdateAction('update_bill', 'Update Bill', 'Update an AppFolio bill.', 'bills')

const listChargesAction = appfolioListAction('list_open_charges', 'List Open Charges', 'List open AppFolio charges for occupants at a property.', 'charges', {
  propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
}, (props, params) => appendIf(params, 'property_id', props.propertyId as string | undefined))
const createChargeAction = appfolioCreateAction('create_charge', 'Create Charge', 'Create an AppFolio charge.', 'charges')

const listTenantLedgersAction = appfolioListAction('list_tenant_ledgers', 'List Tenant Ledgers', 'List AppFolio tenant ledgers containing charges, payments, and credits.', 'tenant_ledgers', {
  occupancyId: Property.ShortText({ displayName: 'Occupancy ID', required: false }),
}, (props, params) => appendIf(params, 'occupancy_id', props.occupancyId as string | undefined))

const listLeadsAction = appfolioListAction('list_leads', 'List Leads', 'List AppFolio leasing leads.', 'leads', {
  propertyIds: Property.ShortText({ displayName: 'Property IDs', description: 'Comma-separated property IDs.', required: false }),
}, (props, params) => appendIf(params, 'property_ids', props.propertyIds as string | undefined))
const createLeadAction = appfolioCreateAction('create_lead', 'Create Lead', 'Create an AppFolio leasing lead.', 'leads')
const updateLeadAction = appfolioUpdateAction('update_lead', 'Update Lead', 'Update an AppFolio leasing lead.', 'leads')

const createShowingAction = appfolioCreateAction('create_showing', 'Create Showing', 'Create an AppFolio showing.', 'showings')
const updateShowingAction = appfolioUpdateAction('update_showing', 'Update Showing', 'Update an AppFolio showing.', 'showings')

const propertyUpdatedTrigger = appfolioPollingTrigger('property_updated', 'Property Updated', 'Triggers when an AppFolio property is updated.', 'properties')
const workOrderUpdatedTrigger = appfolioPollingTrigger('work_order_updated', 'Work Order Updated', 'Triggers when an AppFolio work order is created or updated.', 'work_orders')
const tenantUpdatedTrigger = appfolioPollingTrigger('tenant_updated', 'Tenant Updated', 'Triggers when an AppFolio tenant is updated.', 'tenants')
const leadUpdatedTrigger = appfolioPollingTrigger('lead_updated', 'Lead Updated', 'Triggers when an AppFolio lead is created or updated.', 'leads')

export const appfolio = createPiece({
  displayName: 'AppFolio',
  description: 'Property management software for residential and commercial real estate',
  logoUrl: 'https://weavz.io/integrations/appfolio.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your AppFolio API credentials',
    required: true,
    props: {
      clientId: Property.ShortText({ displayName: 'Client ID', description: 'AppFolio API client ID', required: true }),
      clientSecret: PieceAuth.SecretText({ displayName: 'Client Secret', description: 'AppFolio API client secret', required: true }),
      subdomain: Property.ShortText({ displayName: 'Subdomain', description: 'Your AppFolio subdomain (e.g., mycompany from mycompany.appfolio.com)', required: true }),
    },
  }),
  actions: [
    listPropertiesAction,
    listUnitsAction,
    updateUnitAction,
    listListingsAction,
    listTenantsAction,
    listTenantLedgersAction,
    listLeasesAction,
    listOwnersAction,
    createOwnerAction,
    updateOwnerAction,
    listVendorsAction,
    createVendorAction,
    updateVendorAction,
    listWorkOrdersAction,
    createWorkOrderAction,
    updateWorkOrderAction,
    listBillsAction,
    createBillAction,
    updateBillAction,
    listChargesAction,
    createChargeAction,
    listLeadsAction,
    createLeadAction,
    updateLeadAction,
    createShowingAction,
    updateShowingAction,
  ],
  triggers: [propertyUpdatedTrigger, workOrderUpdatedTrigger, tenantUpdatedTrigger, leadUpdatedTrigger],
})
