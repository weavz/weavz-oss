import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.buildium.com/v1'

async function buildiumRequest(
  auth: { clientId: string; clientSecret: string },
  path: string,
  method = 'GET',
  body?: unknown,
) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'x-buildium-client-id': auth.clientId,
      'x-buildium-client-secret': auth.clientSecret,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Buildium API error (${response.status}): ${error}`)
  }
  const text = await response.text()
  return text ? JSON.parse(text) : null
}

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Rental Properties',
  description: 'List all rental properties in your Buildium account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    return buildiumRequest(auth, `/rentals?${params}`)
  },
})

const getPropertyAction = createAction({
  name: 'get_property',
  displayName: 'Get Rental Property',
  description: 'Get details of a specific rental property',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
  },
  async run(context) {
    const { propertyId } = context.propsValue as unknown as { propertyId: string }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/rentals/${propertyId}`)
  },
})

const listLeasesAction = createAction({
  name: 'list_leases',
  displayName: 'List Leases',
  description: 'List all leases in your Buildium account',
  requireAuth: true,
  props: {
    propertyIds: Property.ShortText({ displayName: 'Property IDs', description: 'Comma-separated property IDs to filter by', required: false }),
    leaseStatuses: Property.StaticDropdown({
      displayName: 'Lease Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'Active' },
          { label: 'Past', value: 'Past' },
          { label: 'Future', value: 'Future' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { propertyIds, leaseStatuses, limit, offset } = context.propsValue as unknown as {
      propertyIds?: string; leaseStatuses?: string; limit?: number; offset?: number
    }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    if (propertyIds) params.set('propertyids', propertyIds)
    if (leaseStatuses) params.set('leasestatuses', leaseStatuses)
    return buildiumRequest(auth, `/leases?${params}`)
  },
})

const listTenantsAction = createAction({
  name: 'list_tenants',
  displayName: 'List Tenants',
  description: 'List all tenants in your Buildium account',
  requireAuth: true,
  props: {
    unitAgreementStatuses: Property.StaticDropdown({
      displayName: 'Lease Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'Active' },
          { label: 'Past', value: 'Past' },
          { label: 'Future', value: 'Future' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { unitAgreementStatuses, limit, offset } = context.propsValue as unknown as {
      unitAgreementStatuses?: string; limit?: number; offset?: number
    }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    if (unitAgreementStatuses) params.set('unitagreementstatuses', unitAgreementStatuses)
    return buildiumRequest(auth, `/tenants?${params}`)
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List Buildium tasks, including maintenance and resident requests.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    return buildiumRequest(auth, `/tasks?${params}`)
  },
})

const listWorkOrdersAction = createAction({
  name: 'list_work_orders',
  displayName: 'List Work Orders',
  description: 'List Buildium maintenance work orders.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    return buildiumRequest(auth, `/workorders?${params}`)
  },
})

const getWorkOrderAction = createAction({
  name: 'get_work_order',
  displayName: 'Get Work Order',
  description: 'Get a Buildium work order by ID.',
  requireAuth: true,
  props: {
    workOrderId: Property.ShortText({ displayName: 'Work Order ID', required: true }),
  },
  async run(context) {
    const { workOrderId } = context.propsValue as unknown as { workOrderId: string }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/workorders/${workOrderId}`)
  },
})

const createWorkOrderAction = createAction({
  name: 'create_work_order',
  displayName: 'Create Work Order',
  description: 'Create a Buildium maintenance work order.',
  requireAuth: true,
  props: {
    workOrder: Property.Json({ displayName: 'Work Order', description: 'Buildium work order request body.', required: true }),
  },
  async run(context) {
    const { workOrder } = context.propsValue as unknown as { workOrder: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, '/workorders', 'POST', workOrder)
  },
})

const updateWorkOrderAction = createAction({
  name: 'update_work_order',
  displayName: 'Update Work Order',
  description: 'Update a Buildium maintenance work order by ID.',
  requireAuth: true,
  props: {
    workOrderId: Property.ShortText({ displayName: 'Work Order ID', required: true }),
    workOrder: Property.Json({ displayName: 'Work Order Update', description: 'Buildium work order update request body.', required: true }),
  },
  async run(context) {
    const { workOrderId, workOrder } = context.propsValue as unknown as { workOrderId: string; workOrder: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/workorders/${workOrderId}`, 'PUT', workOrder)
  },
})

const listBillsAction = createAction({
  name: 'list_bills',
  displayName: 'List Bills',
  description: 'List Buildium vendor bills.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    return buildiumRequest(auth, `/bills?${params}`)
  },
})

const createBillAction = createAction({
  name: 'create_bill',
  displayName: 'Create Bill',
  description: 'Create a Buildium vendor bill.',
  requireAuth: true,
  props: {
    bill: Property.Json({ displayName: 'Bill', description: 'Buildium bill creation request body.', required: true }),
  },
  async run(context) {
    const { bill } = context.propsValue as unknown as { bill: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, '/bills', 'POST', bill)
  },
})

const updateBillAction = createAction({
  name: 'update_bill',
  displayName: 'Update Bill',
  description: 'Update a Buildium vendor bill by ID.',
  requireAuth: true,
  props: {
    billId: Property.ShortText({ displayName: 'Bill ID', required: true }),
    bill: Property.Json({ displayName: 'Bill Update', description: 'Buildium bill update request body.', required: true }),
  },
  async run(context) {
    const { billId, bill } = context.propsValue as unknown as { billId: string; bill: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/bills/${billId}`, 'PUT', bill)
  },
})

const createBillPaymentAction = createAction({
  name: 'create_bill_payment',
  displayName: 'Create Bill Payment',
  description: 'Create a Buildium payment for a specific bill.',
  requireAuth: true,
  props: {
    billId: Property.ShortText({ displayName: 'Bill ID', required: true }),
    payment: Property.Json({ displayName: 'Payment', description: 'Buildium bill payment request body.', required: true }),
  },
  async run(context) {
    const { billId, payment } = context.propsValue as unknown as { billId: string; payment: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/bills/${billId}/payments`, 'POST', payment)
  },
})

const createMultipleBillPaymentsAction = createAction({
  name: 'create_multiple_bill_payments',
  displayName: 'Create Multiple Bill Payments',
  description: 'Create a Buildium payment for multiple bills with one check.',
  requireAuth: true,
  props: {
    payment: Property.Json({ displayName: 'Payment', description: 'Buildium multiple-bill payment request body.', required: true }),
  },
  async run(context) {
    const { payment } = context.propsValue as unknown as { payment: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, '/bills/payments', 'POST', payment)
  },
})

const listRentalOwnersAction = createAction({
  name: 'list_rental_owners',
  displayName: 'List Rental Owners',
  description: 'List Buildium rental owners.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    return buildiumRequest(auth, `/rentals/owners?${params}`)
  },
})

const updateLeaseAction = createAction({
  name: 'update_lease',
  displayName: 'Update Lease',
  description: 'Update a Buildium lease by ID.',
  requireAuth: true,
  props: {
    leaseId: Property.ShortText({ displayName: 'Lease ID', required: true }),
    lease: Property.Json({ displayName: 'Lease Update', description: 'Buildium lease update request body.', required: true }),
  },
  async run(context) {
    const { leaseId, lease } = context.propsValue as unknown as { leaseId: string; lease: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/leases/${leaseId}`, 'PUT', lease)
  },
})

const listLeaseTransactionsAction = createAction({
  name: 'list_lease_transactions',
  displayName: 'List Lease Transactions',
  description: 'List Buildium lease ledger transactions for charges, payments, credits, refunds, and deposits.',
  requireAuth: true,
  props: {
    leaseId: Property.ShortText({ displayName: 'Lease ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { leaseId, limit, offset } = context.propsValue as unknown as { leaseId: string; limit?: number; offset?: number }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    params.set('offset', String(offset ?? 0))
    return buildiumRequest(auth, `/leases/${leaseId}/transactions?${params}`)
  },
})

const createLeasePaymentAction = createAction({
  name: 'create_lease_payment',
  displayName: 'Create Lease Payment',
  description: 'Create a Buildium lease ledger payment.',
  requireAuth: true,
  props: {
    leaseId: Property.ShortText({ displayName: 'Lease ID', required: true }),
    payment: Property.Json({ displayName: 'Payment', description: 'Buildium lease payment request body.', required: true }),
  },
  async run(context) {
    const { leaseId, payment } = context.propsValue as unknown as { leaseId: string; payment: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/leases/${leaseId}/payments`, 'POST', payment)
  },
})

const updateLeasePaymentAction = createAction({
  name: 'update_lease_payment',
  displayName: 'Update Lease Payment',
  description: 'Update a Buildium lease ledger payment.',
  requireAuth: true,
  props: {
    leaseId: Property.ShortText({ displayName: 'Lease ID', required: true }),
    paymentId: Property.ShortText({ displayName: 'Payment ID', required: true }),
    payment: Property.Json({ displayName: 'Payment Update', description: 'Buildium lease payment update request body.', required: true }),
  },
  async run(context) {
    const { leaseId, paymentId, payment } = context.propsValue as unknown as { leaseId: string; paymentId: string; payment: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/leases/${leaseId}/payments/${paymentId}`, 'PUT', payment)
  },
})

const reverseLeasePaymentAction = createAction({
  name: 'reverse_lease_payment',
  displayName: 'Reverse Lease Payment',
  description: 'Create a Buildium lease payment reversal.',
  requireAuth: true,
  props: {
    leaseId: Property.ShortText({ displayName: 'Lease ID', required: true }),
    reversal: Property.Json({ displayName: 'Reversal', description: 'Buildium payment reversal request body.', required: true }),
  },
  async run(context) {
    const { leaseId, reversal } = context.propsValue as unknown as { leaseId: string; reversal: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/leases/${leaseId}/reversepayments`, 'POST', reversal)
  },
})

const createLeaseChargeAction = createAction({
  name: 'create_lease_charge',
  displayName: 'Create Lease Charge',
  description: 'Create a Buildium lease ledger charge.',
  requireAuth: true,
  props: {
    leaseId: Property.ShortText({ displayName: 'Lease ID', required: true }),
    charge: Property.Json({ displayName: 'Charge', description: 'Buildium lease charge request body.', required: true }),
  },
  async run(context) {
    const { leaseId, charge } = context.propsValue as unknown as { leaseId: string; charge: Record<string, unknown> }
    const auth = context.auth as unknown as { clientId: string; clientSecret: string }
    return buildiumRequest(auth, `/leases/${leaseId}/charges`, 'POST', charge)
  },
})

function asRecords(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['items', 'results', 'data']) {
      if (Array.isArray(record[key])) return record[key] as Array<Record<string, unknown>>
    }
  }
  return []
}

function recordDate(record: Record<string, unknown>) {
  return String(record.UpdatedDate ?? record.updatedDate ?? record.LastUpdatedDate ?? record.CreatedDate ?? record.createdDate ?? record.Date ?? '')
}

function buildiumPollingTrigger(name: string, displayName: string, description: string, path: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: { Id: 12345, UpdatedDate: '2026-06-21T00:00:00Z' },
    async onEnable(context) {
      await context.store.put('lastPoll', new Date().toISOString())
    },
    async onDisable(context) {
      await context.store.delete('lastPoll')
    },
    async run(context) {
      const auth = context.auth as unknown as { clientId: string; clientSecret: string }
      const lastPoll = ((await context.store.get('lastPoll')) as string | null) || new Date(0).toISOString()
      const separator = path.includes('?') ? '&' : '?'
      const result = await buildiumRequest(auth, `${path}${separator}limit=100&offset=0`)
      await context.store.put('lastPoll', new Date().toISOString())
      return asRecords(result).filter(record => {
        const date = recordDate(record)
        return date && new Date(date) > new Date(lastPoll)
      })
    },
  })
}

const taskUpdatedTrigger = buildiumPollingTrigger('task_updated', 'Task Updated', 'Triggers when a Buildium task is created or updated.', '/tasks')
const workOrderUpdatedTrigger = buildiumPollingTrigger('work_order_updated', 'Work Order Updated', 'Triggers when a Buildium work order is created or updated.', '/workorders')
const billUpdatedTrigger = buildiumPollingTrigger('bill_updated', 'Bill Updated', 'Triggers when a Buildium bill is created or updated.', '/bills')

export const buildium = createPiece({
  displayName: 'Buildium',
  description: 'Property management software for rental properties and associations',
  logoUrl: 'https://weavz.io/integrations/buildium.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Buildium API credentials',
    required: true,
    props: {
      clientId: Property.ShortText({ displayName: 'Client ID', description: 'Your Buildium API client ID', required: true }),
      clientSecret: PieceAuth.SecretText({ displayName: 'Client Secret', description: 'Your Buildium API client secret', required: true }),
    },
  }),
  actions: [
    listPropertiesAction,
    getPropertyAction,
    listLeasesAction,
    updateLeaseAction,
    listTenantsAction,
    listTasksAction,
    listWorkOrdersAction,
    getWorkOrderAction,
    createWorkOrderAction,
    updateWorkOrderAction,
    listBillsAction,
    createBillAction,
    updateBillAction,
    createBillPaymentAction,
    createMultipleBillPaymentsAction,
    listRentalOwnersAction,
    listLeaseTransactionsAction,
    createLeasePaymentAction,
    updateLeasePaymentAction,
    reverseLeasePaymentAction,
    createLeaseChargeAction,
  ],
  triggers: [taskUpdatedTrigger, workOrderUpdatedTrigger, billUpdatedTrigger],
})
