import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type MewsAuth = {
  clientToken: string
  accessToken: string
  clientName: string
  environment?: 'production' | 'demo'
}

function baseUrl(auth: MewsAuth) {
  return auth.environment === 'demo' ? 'https://api.mews-demo.com/api/connector/v1' : 'https://api.mews.com/api/connector/v1'
}

async function mewsRequest(auth: MewsAuth, path: string, body: Record<string, unknown> = {}) {
  const response = await fetch(`${baseUrl(auth)}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      ClientToken: auth.clientToken,
      AccessToken: auth.accessToken,
      Client: auth.clientName,
      ...body,
    }),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Mews API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function jsonAction(name: string, displayName: string, description: string, path: string, bodyLabel = 'Request') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: bodyLabel, description: 'Mews Connector API request body. Authentication fields are added automatically.', required: false }),
    },
    async run(context) {
      const { body } = context.propsValue as { body?: Record<string, unknown> }
      return mewsRequest(context.auth as unknown as MewsAuth, path, body ?? {})
    },
  })
}

const getEnterprises = jsonAction('get_enterprises', 'Get Enterprises', 'Get enterprises visible to the connector.', '/enterprises/getAll')
const getServices = jsonAction('get_services', 'Get Services', 'Get hotel services.', '/services/getAll')
const getServiceAvailability = jsonAction('get_service_availability', 'Get Service Availability', 'Get availability for services.', '/services/getAvailability')
const getResources = jsonAction('get_resources', 'Get Resources', 'Get resources such as rooms.', '/resources/getAll')
const getResourceCategories = jsonAction('get_resource_categories', 'Get Resource Categories', 'Get resource categories.', '/resourceCategories/getAll')
const getReservations = jsonAction('get_reservations', 'Get Reservations', 'Search and list reservations.', '/reservations/getAll')
const addReservation = jsonAction('add_reservation', 'Add Reservation', 'Create a reservation.', '/reservations/add')
const updateReservation = jsonAction('update_reservation', 'Update Reservation', 'Update a reservation.', '/reservations/update')
const cancelReservation = jsonAction('cancel_reservation', 'Cancel Reservation', 'Cancel a reservation.', '/reservations/cancel')
const getCustomers = jsonAction('get_customers', 'Get Customers', 'Search and list customers.', '/customers/getAll')
const addCustomer = jsonAction('add_customer', 'Add Customer', 'Create a customer.', '/customers/add')
const updateCustomer = jsonAction('update_customer', 'Update Customer', 'Update a customer.', '/customers/update')
const getAvailabilityBlocks = jsonAction('get_availability_blocks', 'Get Availability Blocks', 'List availability blocks.', '/availabilityBlocks/getAll')
const addAvailabilityBlock = jsonAction('add_availability_block', 'Add Availability Block', 'Create an availability block.', '/availabilityBlocks/add')
const updateAvailabilityBlock = jsonAction('update_availability_block', 'Update Availability Block', 'Update an availability block.', '/availabilityBlocks/update')
const deleteAvailabilityBlock = jsonAction('delete_availability_block', 'Delete Availability Block', 'Delete an availability block.', '/availabilityBlocks/delete')
const getResourceBlocks = jsonAction('get_resource_blocks', 'Get Resource Blocks', 'List resource blocks.', '/resourceBlocks/getAll')
const addResourceBlock = jsonAction('add_resource_block', 'Add Resource Block', 'Create a resource block.', '/resourceBlocks/add')
const deleteResourceBlock = jsonAction('delete_resource_block', 'Delete Resource Block', 'Delete a resource block.', '/resourceBlocks/delete')
const getOrders = jsonAction('get_orders', 'Get Orders', 'Search and list orders.', '/orders/getAll')
const getPayments = jsonAction('get_payments', 'Get Payments', 'Search and list payments.', '/payments/getAll')

function manualTrigger(name: string, displayName: string, sampleData: unknown) {
  return createTrigger({
    name,
    displayName,
    description: 'Receives a Mews webhook payload after the webhook URL is configured in Mews.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      return [context.payload.body]
    },
  })
}

export const mews = createPiece({
  displayName: 'Mews',
  description: 'Hospitality connector operations for enterprises, services, rooms, reservations, customers, blocks, orders, and payments.',
  auth: PieceAuth.CustomAuth({
    required: true,
    props: {
      clientToken: PieceAuth.SecretText({ displayName: 'Client Token', required: true }),
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
      clientName: Property.ShortText({ displayName: 'Client Name', description: 'Name sent in the Mews Connector API Client field.', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: {
          options: [
            { label: 'Production', value: 'production' },
            { label: 'Demo', value: 'demo' },
          ],
        },
      }),
    },
  }),
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://www.mews.com/favicon.ico',
  categories: [PieceCategory.COMMERCE],
  authors: ['weavz'],
  actions: [
    getEnterprises,
    getServices,
    getServiceAvailability,
    getResources,
    getResourceCategories,
    getReservations,
    addReservation,
    updateReservation,
    cancelReservation,
    getCustomers,
    addCustomer,
    updateCustomer,
    getAvailabilityBlocks,
    addAvailabilityBlock,
    updateAvailabilityBlock,
    deleteAvailabilityBlock,
    getResourceBlocks,
    addResourceBlock,
    deleteResourceBlock,
    getOrders,
    getPayments,
  ],
  triggers: [
    manualTrigger('reservation_event', 'Reservation Event', { Event: 'ReservationUpdated', ReservationId: 'res-123' }),
    manualTrigger('customer_event', 'Customer Event', { Event: 'CustomerUpdated', CustomerId: 'cus-123' }),
    manualTrigger('availability_block_event', 'Availability Block Event', { Event: 'AvailabilityBlockAdded', AvailabilityBlockId: 'blk-123' }),
  ],
})
