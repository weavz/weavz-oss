import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type FleetioAuth = {
  apiKey: string
  accountToken: string
}

async function fleetioRequest(auth: FleetioAuth, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`https://secure.fleetio.com/api/v1${path}`, {
    method,
    headers: {
      'Authorization': `Token ${auth.apiKey}`,
      'Account-Token': auth.accountToken,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Fleetio API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const getVehicleAction = createAction({
  name: 'get_vehicle',
  displayName: 'Get Vehicle',
  description: 'Get a vehicle by ID',
  requireAuth: true,
  props: {
    vehicleId: Property.Number({ displayName: 'Vehicle ID', required: true }),
  },
  async run(context) {
    const { vehicleId } = context.propsValue as unknown as { vehicleId: number }
    const auth = context.auth as unknown as FleetioAuth
    return fleetioRequest(auth, `/vehicles/${vehicleId}`)
  },
})

const createVehicleAction = createAction({
  name: 'create_vehicle',
  displayName: 'Create Vehicle',
  description: 'Create a new vehicle in Fleetio',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    vin: Property.ShortText({ displayName: 'VIN', required: false }),
    year: Property.Number({ displayName: 'Year', required: false }),
    make: Property.ShortText({ displayName: 'Make', required: false }),
    model: Property.ShortText({ displayName: 'Model', required: false }),
    license_plate: Property.ShortText({ displayName: 'License Plate', required: false }),
  },
  async run(context) {
    const { name, vin, year, make, model, license_plate } = context.propsValue as unknown as {
      name: string; vin?: string; year?: number; make?: string; model?: string; license_plate?: string
    }
    const auth = context.auth as unknown as FleetioAuth
    const body: Record<string, unknown> = { name }
    if (vin) body.vin = vin
    if (year !== undefined) body.year = year
    if (make) body.make = make
    if (model) body.model = model
    if (license_plate) body.license_plate = license_plate
    return fleetioRequest(auth, '/vehicles', 'POST', body)
  },
})

const createFuelEntryAction = createAction({
  name: 'create_fuel_entry',
  displayName: 'Create Fuel Entry',
  description: 'Create a fuel entry for a vehicle',
  requireAuth: true,
  props: {
    vehicle_id: Property.Number({ displayName: 'Vehicle ID', required: true }),
    gallons: Property.Number({ displayName: 'Gallons', required: true }),
    price_per_gallon: Property.Number({ displayName: 'Price Per Gallon', required: false }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD', required: true }),
    odometer: Property.Number({ displayName: 'Odometer', required: false }),
  },
  async run(context) {
    const { vehicle_id, gallons, price_per_gallon, date, odometer } = context.propsValue as unknown as {
      vehicle_id: number; gallons: number; price_per_gallon?: number; date: string; odometer?: number
    }
    const auth = context.auth as unknown as FleetioAuth
    const body: Record<string, unknown> = { vehicle_id, us_gallons: gallons, date }
    if (price_per_gallon !== undefined) body.cost_per_gallon = price_per_gallon
    if (odometer !== undefined) body.meter_entry_attributes = { value: odometer }
    return fleetioRequest(auth, '/fuel_entries', 'POST', body)
  },
})

const createMeterEntryAction = createAction({
  name: 'create_meter_entry',
  displayName: 'Create Meter Entry',
  description: 'Create a meter (odometer) entry for a vehicle',
  requireAuth: true,
  props: {
    vehicle_id: Property.Number({ displayName: 'Vehicle ID', required: true }),
    value: Property.Number({ displayName: 'Value', description: 'Odometer reading', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD', required: true }),
  },
  async run(context) {
    const { vehicle_id, value, date } = context.propsValue as unknown as {
      vehicle_id: number; value: number; date: string
    }
    const auth = context.auth as unknown as FleetioAuth
    return fleetioRequest(auth, '/meter_entries', 'POST', { vehicle_id, value, date })
  },
})

const createServiceEntryAction = createAction({
  name: 'create_service_entry',
  displayName: 'Create Service Entry',
  description: 'Create a service entry for a vehicle',
  requireAuth: true,
  props: {
    vehicle_id: Property.Number({ displayName: 'Vehicle ID', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: true }),
    started_at: Property.ShortText({ displayName: 'Started At', description: 'ISO datetime', required: true }),
    completed_at: Property.ShortText({ displayName: 'Completed At', description: 'ISO datetime', required: false }),
    total: Property.Number({ displayName: 'Total Cost', required: false }),
  },
  async run(context) {
    const { vehicle_id, description, started_at, completed_at, total } = context.propsValue as unknown as {
      vehicle_id: number; description: string; started_at: string; completed_at?: string; total?: number
    }
    const auth = context.auth as unknown as FleetioAuth
    const body: Record<string, unknown> = { vehicle_id, description, started_at }
    if (completed_at) body.completed_at = completed_at
    if (total !== undefined) body.total = total
    return fleetioRequest(auth, '/service_entries', 'POST', body)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Fleetio API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /vehicles)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as FleetioAuth
    return fleetioRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const serviceReminderTrigger = createTrigger({
  name: 'service_reminder',
  displayName: 'Service Reminder Due',
  description: 'Triggers when a service reminder is due in Fleetio',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, description: 'Oil change', due_date: '2025-02-01' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as FleetioAuth
    const result = await fleetioRequest(auth, '/service_reminders?sort=-due_date')
    await context.store.put('lastPoll', new Date().toISOString())
    const reminders = Array.isArray(result) ? result : (result.records || [])
    return reminders.filter((r: any) => new Date(r.updated_at || r.created_at) > new Date(lastPoll))
  },
})

const vehicleUpdatedTrigger = createTrigger({
  name: 'vehicle_updated',
  displayName: 'Vehicle Updated',
  description: 'Triggers when a vehicle is updated in Fleetio',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 123, name: 'Truck #1' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date(0).toISOString()
    const auth = context.auth as unknown as FleetioAuth
    const result = await fleetioRequest(auth, '/vehicles?sort=-updated_at')
    await context.store.put('lastPoll', new Date().toISOString())
    const vehicles = Array.isArray(result) ? result : (result.records || [])
    return vehicles.filter((v: any) => new Date(v.updated_at) > new Date(lastPoll))
  },
})

// --- Piece ---

export const fleetio = createPiece({
  displayName: 'Fleetio',
  description: 'Fleet management software for vehicle tracking and maintenance',
  logoUrl: 'https://weavz.io/integrations/fleetio.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Fleetio API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({
        displayName: 'API Key',
        description: 'Your Fleetio API key',
        required: true,
      }),
      accountToken: Property.ShortText({
        displayName: 'Account Token',
        description: 'Your Fleetio account token',
        required: true,
      }),
    },
  }),
  actions: [getVehicleAction, createVehicleAction, createFuelEntryAction, createMeterEntryAction, createServiceEntryAction, customApiCallAction],
  triggers: [serviceReminderTrigger, vehicleUpdatedTrigger],
})
