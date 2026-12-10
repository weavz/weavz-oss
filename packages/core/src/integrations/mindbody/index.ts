import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type MindbodyAuth = {
  apiKey: string
  siteId: string
  authorizationToken?: string
  appName?: string
}

type JsonObject = Record<string, unknown>

const PUBLIC_BASE_URL = 'https://api.mindbodyonline.com/public/v6'
const WEBHOOKS_BASE_URL = 'https://mb-api.mindbodyonline.com/push/api/v1'

function compactObject(input: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== ''))
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!value) return {}
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed
  }
  throw new Error(`${label} must be a JSON array.`)
}

function getAuth(auth: unknown): MindbodyAuth {
  const props = customAuthProps<MindbodyAuth>(auth, 'Mindbody authentication')
  if (!props.apiKey?.trim()) throw new Error('Mindbody API key is required.')
  if (!props.siteId?.trim()) throw new Error('Mindbody site ID is required.')
  return {
    apiKey: props.apiKey.trim(),
    siteId: props.siteId.trim(),
    authorizationToken: props.authorizationToken?.trim(),
    appName: props.appName?.trim() || 'Weavz',
  }
}

function withQuery(path: string, params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function mindbodyRequest(auth: MindbodyAuth, path: string, method = 'GET', body?: JsonObject, transactionKey?: string): Promise<unknown> {
  const response = await fetch(`${PUBLIC_BASE_URL}${path}`, {
    method,
    headers: {
      'Api-Key': auth.apiKey,
      SiteId: auth.siteId,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': auth.appName || 'Weavz',
      ...(auth.authorizationToken ? { Authorization: auth.authorizationToken } : {}),
      ...(transactionKey ? { 'Transaction-Key': transactionKey.slice(0, 50) } : {}),
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Mindbody Public API error (${response.status}): ${text || response.statusText}`)
  return data
}

async function mindbodyWebhookRequest(auth: MindbodyAuth, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${WEBHOOKS_BASE_URL}${path}`, {
    method,
    headers: {
      'API-Key': auth.apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': auth.appName || 'Weavz',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Mindbody Webhooks API error (${response.status}): ${text || response.statusText}`)
  return data
}

const paginationProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}

const transactionKeyProp = {
  transactionKey: Property.ShortText({ displayName: 'Transaction Key', description: 'Optional Mindbody transaction key, max 50 chars, for matching API writes to webhook events.', required: false }),
}

function publicJsonAction(config: {
  name: string
  displayName: string
  description: string
  path: string
  method?: string
  propName: string
  propDisplayName: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.propName]: Property.Json({ displayName: config.propDisplayName, required: true }),
      ...transactionKeyProp,
    },
    async run(context) {
      const props = context.propsValue as { transactionKey?: string } & JsonObject
      return mindbodyRequest(getAuth(context.auth), config.path, config.method || 'POST', jsonObject(props[config.propName], config.propDisplayName), props.transactionKey)
    },
  })
}

const listLocationsAction = createAction({
  name: 'list_locations',
  displayName: 'List Locations',
  description: 'List Mindbody site locations.',
  requireAuth: true,
  props: {},
  async run(context) {
    return mindbodyRequest(getAuth(context.auth), '/site/locations')
  },
})

const listSessionTypesAction = createAction({
  name: 'list_session_types',
  displayName: 'List Session Types',
  description: 'List Mindbody session types for classes and appointments.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    return mindbodyRequest(getAuth(context.auth), withQuery('/site/sessiontypes', context.propsValue as Record<string, number | undefined>))
  },
})

const listResourcesAction = createAction({
  name: 'list_resources',
  displayName: 'List Resources',
  description: 'List Mindbody rooms/equipment resources.',
  requireAuth: true,
  props: {},
  async run(context) {
    return mindbodyRequest(getAuth(context.auth), '/site/resources')
  },
})

const listStaffAction = createAction({
  name: 'list_staff',
  displayName: 'List Staff',
  description: 'List Mindbody staff with optional location and staff filters.',
  requireAuth: true,
  props: {
    staffIds: Property.ShortText({ displayName: 'Staff IDs', description: 'Comma-separated staff IDs.', required: false }),
    locationId: Property.Number({ displayName: 'Location ID', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { staffIds?: string; locationId?: number; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/staff/staff', {
      StaffIds: props.staffIds,
      LocationId: props.locationId,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List Mindbody sale services/pricing options, optionally scoped to a class, program, or location.',
  requireAuth: true,
  props: {
    classId: Property.Number({ displayName: 'Class ID', required: false }),
    programIds: Property.ShortText({ displayName: 'Program IDs', description: 'Comma-separated program IDs.', required: false }),
    locationId: Property.Number({ displayName: 'Location ID', required: false }),
    sellOnline: Property.Checkbox({ displayName: 'Sell Online', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { classId?: number; programIds?: string; locationId?: number; sellOnline?: boolean; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/sale/services', {
      ClassId: props.classId,
      ProgramIds: props.programIds,
      LocationId: props.locationId,
      SellOnline: props.sellOnline,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Mindbody sale products.',
  requireAuth: true,
  props: {
    searchText: Property.ShortText({ displayName: 'Search Text', required: false }),
    categoryIds: Property.ShortText({ displayName: 'Category IDs', description: 'Comma-separated category IDs.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { searchText?: string; categoryIds?: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/sale/products', {
      SearchText: props.searchText,
      CategoryIds: props.categoryIds,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const getGiftCardBalanceAction = createAction({
  name: 'get_gift_card_balance',
  displayName: 'Get Gift Card Balance',
  description: 'Check a Mindbody gift card balance.',
  requireAuth: true,
  props: {
    cardNumber: Property.ShortText({ displayName: 'Gift Card Number', required: true }),
  },
  async run(context) {
    const { cardNumber } = context.propsValue as { cardNumber: string }
    return mindbodyRequest(getAuth(context.auth), withQuery('/sale/giftcardbalance', { CardNumber: cardNumber }))
  },
})

const listClassesAction = createAction({
  name: 'list_classes',
  displayName: 'List Classes',
  description: 'List Mindbody classes within a date range.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    locationId: Property.Number({ displayName: 'Location ID', required: false }),
    classIds: Property.ShortText({ displayName: 'Class IDs', description: 'Comma-separated class IDs.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { startDate?: string; endDate?: string; locationId?: number; classIds?: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/class/classes', {
      StartDate: props.startDate,
      EndDate: props.endDate,
      LocationId: props.locationId,
      ClassIds: props.classIds,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const getClassSchedulesAction = createAction({
  name: 'get_class_schedules',
  displayName: 'Get Class Schedules',
  description: 'Retrieve recurring Mindbody class schedules.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    locationIds: Property.ShortText({ displayName: 'Location IDs', description: 'Comma-separated location IDs.', required: false }),
    staffIds: Property.ShortText({ displayName: 'Staff IDs', description: 'Comma-separated staff IDs.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { startDate?: string; endDate?: string; locationIds?: string; staffIds?: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/class/classschedules', {
      StartDate: props.startDate,
      EndDate: props.endDate,
      LocationIds: props.locationIds,
      StaffIds: props.staffIds,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const listClassVisitsAction = createAction({
  name: 'list_class_visits',
  displayName: 'List Class Visits',
  description: 'List Mindbody class visits/bookings, optionally filtered by class, client, or last modified date.',
  requireAuth: true,
  props: {
    classId: Property.Number({ displayName: 'Class ID', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    lastModifiedDate: Property.ShortText({ displayName: 'Last Modified Date', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { classId?: number; clientId?: string; lastModifiedDate?: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/class/classvisits', {
      ClassId: props.classId,
      ClientId: props.clientId,
      LastModifiedDate: props.lastModifiedDate,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const addClientToClassAction = createAction({
  name: 'add_client_to_class',
  displayName: 'Add Client To Class',
  description: 'Book/register a client into a Mindbody class.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    classId: Property.Number({ displayName: 'Class ID', required: true }),
    test: Property.Checkbox({ displayName: 'Test Mode', required: false }),
    sendEmail: Property.Checkbox({ displayName: 'Send Email', required: false }),
    waitlist: Property.Checkbox({ displayName: 'Add To Waitlist', required: false }),
    ...transactionKeyProp,
  },
  async run(context) {
    const props = context.propsValue as { clientId: string; classId: number; test?: boolean; sendEmail?: boolean; waitlist?: boolean; transactionKey?: string }
    return mindbodyRequest(getAuth(context.auth), '/class/addclienttoclass', 'POST', compactObject({
      ClientId: props.clientId,
      ClassId: props.classId,
      Test: props.test,
      SendEmail: props.sendEmail,
      Waitlist: props.waitlist,
    }), props.transactionKey)
  },
})

const removeClientFromClassAction = createAction({
  name: 'remove_client_from_class',
  displayName: 'Remove Client From Class',
  description: 'Cancel/remove a Mindbody class booking by visit ID.',
  requireAuth: true,
  props: {
    visitId: Property.Number({ displayName: 'Visit ID', required: true }),
    lateCancel: Property.Checkbox({ displayName: 'Late Cancel', required: false }),
    sendEmail: Property.Checkbox({ displayName: 'Send Email', required: false }),
    ...transactionKeyProp,
  },
  async run(context) {
    const props = context.propsValue as { visitId: number; lateCancel?: boolean; sendEmail?: boolean; transactionKey?: string }
    return mindbodyRequest(getAuth(context.auth), '/class/removeclientfromclass', 'POST', compactObject({
      VisitId: props.visitId,
      LateCancel: props.lateCancel,
      SendEmail: props.sendEmail,
    }), props.transactionKey)
  },
})

const listClientsAction = createAction({
  name: 'list_clients',
  displayName: 'List Clients',
  description: 'Search and list Mindbody clients.',
  requireAuth: true,
  props: {
    searchText: Property.ShortText({ displayName: 'Search Text', description: 'Search by name, email, or phone.', required: false }),
    clientIds: Property.ShortText({ displayName: 'Client IDs', description: 'Comma-separated client IDs.', required: false }),
    createdSince: Property.ShortText({ displayName: 'Created Since', required: false }),
    lastModifiedDate: Property.ShortText({ displayName: 'Last Modified Date', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { searchText?: string; clientIds?: string; createdSince?: string; lastModifiedDate?: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/client/clients', {
      SearchText: props.searchText,
      ClientIds: props.clientIds,
      CreatedSince: props.createdSince,
      LastModifiedDate: props.lastModifiedDate,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Retrieve one Mindbody client by client ID.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const { clientId } = context.propsValue as { clientId: string }
    return mindbodyRequest(getAuth(context.auth), withQuery('/client/clients', { ClientIds: clientId, Limit: 1 }))
  },
})

const addClientAction = createAction({
  name: 'add_client',
  displayName: 'Add Client',
  description: 'Create a Mindbody client profile.',
  requireAuth: true,
  props: {
    client: Property.Json({ displayName: 'Client Body', description: 'Mindbody AddClient request body.', required: true }),
    ...transactionKeyProp,
  },
  async run(context) {
    const props = context.propsValue as { client: unknown; transactionKey?: string }
    return mindbodyRequest(getAuth(context.auth), '/client/addclient', 'POST', jsonObject(props.client, 'Client Body'), props.transactionKey)
  },
})

const updateClientAction = createAction({
  name: 'update_client',
  displayName: 'Update Client',
  description: 'Update a Mindbody client profile.',
  requireAuth: true,
  props: {
    client: Property.Json({ displayName: 'Client Update Body', description: 'Mindbody UpdateClient request body, including the client ID and changed fields.', required: true }),
    ...transactionKeyProp,
  },
  async run(context) {
    const props = context.propsValue as { client: unknown; transactionKey?: string }
    return mindbodyRequest(getAuth(context.auth), '/client/updateclient', 'POST', jsonObject(props.client, 'Client Update Body'), props.transactionKey)
  },
})

const addContactLogAction = createAction({
  name: 'add_contact_log',
  displayName: 'Add Contact Log',
  description: 'Add a Mindbody contact log entry to a client.',
  requireAuth: true,
  props: {
    contactLog: Property.Json({ displayName: 'Contact Log Body', required: true }),
    ...transactionKeyProp,
  },
  async run(context) {
    const props = context.propsValue as { contactLog: unknown; transactionKey?: string }
    return mindbodyRequest(getAuth(context.auth), '/client/addcontactlog', 'POST', jsonObject(props.contactLog, 'Contact Log Body'), props.transactionKey)
  },
})

const listClientServicesAction = createAction({
  name: 'list_client_services',
  displayName: 'List Client Services',
  description: 'List active/purchased services for a Mindbody client.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { clientId: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/client/clientservices', { ClientId: props.clientId, Limit: props.limit, Offset: props.offset }))
  },
})

const listClientPurchasesAction = createAction({
  name: 'list_client_purchases',
  displayName: 'List Client Purchases',
  description: 'List purchases for a Mindbody client.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { clientId: string; startDate?: string; endDate?: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/client/clientpurchases', {
      ClientId: props.clientId,
      StartDate: props.startDate,
      EndDate: props.endDate,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const retrieveAppointmentsAction = createAction({
  name: 'retrieve_appointments',
  displayName: 'Retrieve Appointments',
  description: 'Retrieve Mindbody appointments by date range, staff, client, or location filters.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    staffIds: Property.ShortText({ displayName: 'Staff IDs', description: 'Comma-separated staff IDs.', required: false }),
    locationId: Property.Number({ displayName: 'Location ID', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { startDate?: string; endDate?: string; clientId?: string; staffIds?: string; locationId?: number; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/appointment/appointments', {
      StartDate: props.startDate,
      EndDate: props.endDate,
      ClientId: props.clientId,
      StaffIds: props.staffIds,
      LocationId: props.locationId,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const bookAppointmentAction = createAction({
  name: 'book_appointment',
  displayName: 'Book Appointment',
  description: 'Book a Mindbody appointment.',
  requireAuth: true,
  props: {
    appointment: Property.Json({ displayName: 'Appointment Body', description: 'Mindbody BookAppointment request body.', required: true }),
    ...transactionKeyProp,
  },
  async run(context) {
    const props = context.propsValue as { appointment: unknown; transactionKey?: string }
    return mindbodyRequest(getAuth(context.auth), '/appointment/addappointment', 'POST', jsonObject(props.appointment, 'Appointment Body'), props.transactionKey)
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update, reschedule, cancel, or status-change a Mindbody appointment using the provider request body.',
  requireAuth: true,
  props: {
    appointment: Property.Json({ displayName: 'Appointment Update Body', description: 'Mindbody UpdateAppointment request body, including appointment ID and requested status/timing changes.', required: true }),
    ...transactionKeyProp,
  },
  async run(context) {
    const props = context.propsValue as { appointment: unknown; transactionKey?: string }
    return mindbodyRequest(getAuth(context.auth), '/appointment/updateappointment', 'POST', jsonObject(props.appointment, 'Appointment Update Body'), props.transactionKey)
  },
})

const checkoutShoppingCartAction = createAction({
  name: 'checkout_shopping_cart',
  displayName: 'Checkout Shopping Cart',
  description: 'Complete a Mindbody checkout for service, product, package, or contract purchases.',
  requireAuth: true,
  props: {
    checkout: Property.Json({ displayName: 'Checkout Body', description: 'Mindbody CheckoutShoppingCart request body.', required: true }),
    ...transactionKeyProp,
  },
  async run(context) {
    const props = context.propsValue as { checkout: unknown; transactionKey?: string }
    return mindbodyRequest(getAuth(context.auth), '/sale/checkoutshoppingcart', 'POST', jsonObject(props.checkout, 'Checkout Body'), props.transactionKey)
  },
})

const addAppointmentAddOnAction = publicJsonAction({
  name: 'add_appointment_add_on',
  displayName: 'Add Appointment Add-On',
  description: 'Add a Mindbody appointment add-on.',
  path: '/appointment/addappointmentaddon',
  propName: 'appointmentAddOn',
  propDisplayName: 'Appointment Add-On Body',
})

const deleteAppointmentAddOnAction = publicJsonAction({
  name: 'delete_appointment_add_on',
  displayName: 'Delete Appointment Add-On',
  description: 'Delete a Mindbody appointment add-on.',
  path: '/appointment/deleteappointmentaddon',
  method: 'DELETE',
  propName: 'appointmentAddOn',
  propDisplayName: 'Delete Appointment Add-On Body',
})

const addAvailabilitiesAction = publicJsonAction({
  name: 'add_availabilities',
  displayName: 'Add Availabilities',
  description: 'Add Mindbody appointment availability blocks.',
  path: '/appointment/availabilities',
  propName: 'availabilities',
  propDisplayName: 'Availabilities Body',
})

const updateAvailabilitiesAction = publicJsonAction({
  name: 'update_availabilities',
  displayName: 'Update Availabilities',
  description: 'Update Mindbody appointment availability blocks.',
  path: '/appointment/availabilities',
  method: 'PUT',
  propName: 'availabilities',
  propDisplayName: 'Availabilities Update Body',
})

const deleteAvailabilityAction = publicJsonAction({
  name: 'delete_availability',
  displayName: 'Delete Availability',
  description: 'Delete a Mindbody appointment availability block.',
  path: '/appointment/availability',
  method: 'DELETE',
  propName: 'availability',
  propDisplayName: 'Delete Availability Body',
})

const removeFromAppointmentWaitlistAction = publicJsonAction({
  name: 'remove_from_appointment_waitlist',
  displayName: 'Remove From Appointment Waitlist',
  description: 'Remove a client from the Mindbody appointment waitlist.',
  path: '/appointment/removefromappointmentwaitlist',
  method: 'DELETE',
  propName: 'waitlistEntry',
  propDisplayName: 'Appointment Waitlist Removal Body',
})

const removeClientsFromClassesAction = publicJsonAction({
  name: 'remove_clients_from_classes',
  displayName: 'Remove Clients From Classes',
  description: 'Bulk cancel/remove Mindbody class bookings.',
  path: '/class/removeclientsfromclasses',
  propName: 'removals',
  propDisplayName: 'Class Removals Body',
})

const removeFromWaitlistAction = publicJsonAction({
  name: 'remove_from_waitlist',
  displayName: 'Remove From Class Waitlist',
  description: 'Remove a client from a Mindbody class waitlist.',
  path: '/class/removefromwaitlist',
  propName: 'waitlistEntry',
  propDisplayName: 'Class Waitlist Removal Body',
})

const substituteClassTeacherAction = publicJsonAction({
  name: 'substitute_class_teacher',
  displayName: 'Substitute Class Teacher',
  description: 'Substitute a Mindbody class teacher/staff member.',
  path: '/class/substituteclassteacher',
  propName: 'substitution',
  propDisplayName: 'Class Teacher Substitution Body',
})

const cancelSingleClassAction = publicJsonAction({
  name: 'cancel_single_class',
  displayName: 'Cancel Single Class',
  description: 'Cancel one Mindbody class occurrence.',
  path: '/class/cancelsingleclass',
  propName: 'classCancellation',
  propDisplayName: 'Class Cancellation Body',
})

const listWaitlistEntriesAction = createAction({
  name: 'list_waitlist_entries',
  displayName: 'List Class Waitlist Entries',
  description: 'List Mindbody class waitlist entries.',
  requireAuth: true,
  props: {
    classScheduleId: Property.Number({ displayName: 'Class Schedule ID', required: false }),
    classId: Property.Number({ displayName: 'Class ID', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { classScheduleId?: number; classId?: number; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/class/waitlistentries', {
      ClassScheduleId: props.classScheduleId,
      ClassId: props.classId,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const updateClientVisitAction = publicJsonAction({
  name: 'update_client_visit',
  displayName: 'Update Client Visit',
  description: 'Update a Mindbody client visit status or details.',
  path: '/client/updateclientvisit',
  propName: 'clientVisit',
  propDisplayName: 'Client Visit Update Body',
})

const uploadClientPhotoAction = publicJsonAction({
  name: 'upload_client_photo',
  displayName: 'Upload Client Photo',
  description: 'Upload or update a Mindbody client photo using the provider request body.',
  path: '/client/uploadclientphoto',
  propName: 'clientPhoto',
  propDisplayName: 'Client Photo Body',
})

const listActiveClientMembershipsAction = createAction({
  name: 'list_active_client_memberships',
  displayName: 'List Active Client Memberships',
  description: 'List active Mindbody memberships for one client.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { clientId: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/client/activeclientmemberships', { ClientId: props.clientId, Limit: props.limit, Offset: props.offset }))
  },
})

const listClientContractsAction = createAction({
  name: 'list_client_contracts',
  displayName: 'List Client Contracts',
  description: 'List Mindbody contracts assigned to a client.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { clientId: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/client/clientcontracts', { ClientId: props.clientId, Limit: props.limit, Offset: props.offset }))
  },
})

const terminateContractAction = publicJsonAction({
  name: 'terminate_contract',
  displayName: 'Terminate Contract',
  description: 'Terminate a Mindbody client contract.',
  path: '/client/terminatecontract',
  propName: 'termination',
  propDisplayName: 'Contract Termination Body',
})

const listEnrollmentsAction = createAction({
  name: 'list_enrollments',
  displayName: 'List Enrollments',
  description: 'List Mindbody enrollments/events.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    locationIds: Property.ShortText({ displayName: 'Location IDs', description: 'Comma-separated location IDs.', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { startDate?: string; endDate?: string; locationIds?: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/enrollment/enrollments', {
      StartDate: props.startDate,
      EndDate: props.endDate,
      LocationIds: props.locationIds,
      Limit: props.limit,
      Offset: props.offset,
    }))
  },
})

const addClientToEnrollmentAction = publicJsonAction({
  name: 'add_client_to_enrollment',
  displayName: 'Add Client To Enrollment',
  description: 'Register a client into a Mindbody enrollment/event.',
  path: '/enrollment/addclienttoenrollment',
  propName: 'enrollment',
  propDisplayName: 'Enrollment Registration Body',
})

const listContractsAction = createAction({
  name: 'list_contracts',
  displayName: 'List Contracts',
  description: 'List Mindbody contracts available for purchase.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/sale/contracts', { Limit: props.limit, Offset: props.offset }))
  },
})

const listPackagesAction = createAction({
  name: 'list_packages',
  displayName: 'List Packages',
  description: 'List Mindbody packages combining services and products.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/sale/packages', { Limit: props.limit, Offset: props.offset }))
  },
})

const listSalesAction = createAction({
  name: 'list_sales',
  displayName: 'List Sales',
  description: 'List Mindbody sales transactions.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { startDate?: string; endDate?: string; limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/sale/sales', { StartDate: props.startDate, EndDate: props.endDate, Limit: props.limit, Offset: props.offset }))
  },
})

const purchaseContractAction = publicJsonAction({
  name: 'purchase_contract',
  displayName: 'Purchase Contract',
  description: 'Purchase a Mindbody contract for a client.',
  path: '/sale/purchasecontract',
  propName: 'contractPurchase',
  propDisplayName: 'Contract Purchase Body',
})

const returnSaleAction = publicJsonAction({
  name: 'return_sale',
  displayName: 'Return Sale',
  description: 'Return/refund a Mindbody sale using the provider return-sale request body.',
  path: '/sale/returnsale',
  propName: 'saleReturn',
  propDisplayName: 'Sale Return Body',
})

const initializeCreditCardEntryAction = publicJsonAction({
  name: 'initialize_credit_card_entry',
  displayName: 'Initialize Credit Card Entry',
  description: 'Initialize Mindbody credit-card entry for checkout flows.',
  path: '/sale/initializecreditcardentry',
  propName: 'creditCardEntry',
  propDisplayName: 'Credit Card Entry Body',
})

const updateProductsAction = publicJsonAction({
  name: 'update_products',
  displayName: 'Update Products',
  description: 'Update Mindbody product catalog/inventory data.',
  path: '/sale/products',
  method: 'PUT',
  propName: 'products',
  propDisplayName: 'Products Update Body',
})

const updateProductPriceAction = publicJsonAction({
  name: 'update_product_price',
  displayName: 'Update Product Price',
  description: 'Update a Mindbody product price.',
  path: '/sale/updateproductprice',
  propName: 'productPrice',
  propDisplayName: 'Product Price Body',
})

const updateServicesAction = publicJsonAction({
  name: 'update_services',
  displayName: 'Update Services',
  description: 'Update Mindbody service/pricing option catalog data.',
  path: '/sale/services',
  method: 'PUT',
  propName: 'services',
  propDisplayName: 'Services Update Body',
})

const getActivationCodeAction = createAction({
  name: 'get_activation_code',
  displayName: 'Get Activation Code',
  description: 'Generate a Mindbody activation code/link for connecting business data access.',
  requireAuth: true,
  props: {},
  async run(context) {
    return mindbodyRequest(getAuth(context.auth), '/site/activationcode')
  },
})

const listRelationshipsAction = createAction({
  name: 'list_relationships',
  displayName: 'List Relationships',
  description: 'List Mindbody site relationship types.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/site/relationships', { Limit: props.limit, Offset: props.offset }))
  },
})

const listMembershipsAction = createAction({
  name: 'list_memberships',
  displayName: 'List Memberships',
  description: 'List Mindbody site memberships.',
  requireAuth: true,
  props: {},
  async run(context) {
    return mindbodyRequest(getAuth(context.auth), '/site/memberships')
  },
})

const getStaffPermissionsAction = createAction({
  name: 'get_staff_permissions',
  displayName: 'Get Staff Permissions',
  description: 'Retrieve Mindbody staff permissions.',
  requireAuth: true,
  props: {
    staffId: Property.Number({ displayName: 'Staff ID', required: true }),
  },
  async run(context) {
    const { staffId } = context.propsValue as { staffId: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/staff/staffpermissions', { StaffId: staffId }))
  },
})

const getStaffImageUrlAction = createAction({
  name: 'get_staff_image_url',
  displayName: 'Get Staff Image URL',
  description: 'Retrieve Mindbody staff image URLs.',
  requireAuth: true,
  props: {
    staffId: Property.Number({ displayName: 'Staff ID', required: true }),
  },
  async run(context) {
    const { staffId } = context.propsValue as { staffId: number }
    return mindbodyRequest(getAuth(context.auth), withQuery('/staff/imageurl', { StaffId: staffId }))
  },
})

const addStaffAction = publicJsonAction({
  name: 'add_staff',
  displayName: 'Add Staff',
  description: 'Create a Mindbody staff member.',
  path: '/staff/addstaff',
  propName: 'staff',
  propDisplayName: 'Staff Body',
})

const addStaffAvailabilityAction = publicJsonAction({
  name: 'add_staff_availability',
  displayName: 'Add Staff Availability',
  description: 'Add Mindbody staff availability.',
  path: '/staff/staffavailability',
  propName: 'availability',
  propDisplayName: 'Staff Availability Body',
})

const assignStaffSessionTypeAction = publicJsonAction({
  name: 'assign_staff_session_type',
  displayName: 'Assign Staff Session Type',
  description: 'Assign a Mindbody session type to a staff member.',
  path: '/staff/assignsessiontype',
  propName: 'assignment',
  propDisplayName: 'Staff Session Type Assignment Body',
})

const updateStaffAction = publicJsonAction({
  name: 'update_staff',
  displayName: 'Update Staff',
  description: 'Update a Mindbody staff member.',
  path: '/staff/updatestaff',
  propName: 'staff',
  propDisplayName: 'Staff Update Body',
})

const updateStaffPermissionsAction = publicJsonAction({
  name: 'update_staff_permissions',
  displayName: 'Update Staff Permissions',
  description: 'Update Mindbody staff permissions.',
  path: '/staff/updatestaffpermissions',
  propName: 'permissions',
  propDisplayName: 'Staff Permissions Body',
})

const listWebhookSubscriptionsAction = createAction({
  name: 'list_webhook_subscriptions',
  displayName: 'List Webhook Subscriptions',
  description: 'List Mindbody Webhooks API subscriptions for the developer account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return mindbodyWebhookRequest(getAuth(context.auth), '/subscriptions')
  },
})

const createWebhookSubscriptionAction = createAction({
  name: 'create_webhook_subscription',
  displayName: 'Create Webhook Subscription',
  description: 'Create a pending Mindbody webhook subscription. Activate it with Update Webhook Subscription.',
  requireAuth: true,
  props: {
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    eventIds: Property.Array({ displayName: 'Event IDs', description: 'Mindbody event IDs such as client.created or appointmentBooking.updated.', required: true }),
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { webhookUrl: string; eventIds: unknown; referenceId?: string }
    return mindbodyWebhookRequest(getAuth(context.auth), '/subscriptions', 'POST', compactObject({
      webhookUrl: props.webhookUrl,
      eventIds: jsonArray(props.eventIds, 'Event IDs'),
      eventSchemaVersion: 1,
      referenceId: props.referenceId,
    }))
  },
})

const updateWebhookSubscriptionAction = createAction({
  name: 'update_webhook_subscription',
  displayName: 'Update Webhook Subscription',
  description: 'Update a Mindbody webhook subscription status, event IDs, or target URL.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    subscription: Property.Json({ displayName: 'Subscription Update Body', description: 'Mindbody PATCH subscription body, such as status Active or DeactivatedByUser.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { subscriptionId: string; subscription: unknown }
    return mindbodyWebhookRequest(getAuth(context.auth), `/subscriptions/${encodeURIComponent(props.subscriptionId)}`, 'PATCH', jsonObject(props.subscription, 'Subscription Update Body'))
  },
})

const deleteWebhookSubscriptionAction = createAction({
  name: 'delete_webhook_subscription',
  displayName: 'Delete Webhook Subscription',
  description: 'Delete/deactivate a Mindbody webhook subscription by subscription ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const { subscriptionId } = context.propsValue as { subscriptionId: string }
    return mindbodyWebhookRequest(getAuth(context.auth), `/subscriptions/${encodeURIComponent(subscriptionId)}`, 'DELETE')
  },
})

function webhookTrigger(name: string, displayName: string, description: string, eventIds: string[], sampleData: JsonObject) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData,
    async onEnable(context) {
      const result = await mindbodyWebhookRequest(getAuth(context.auth), '/subscriptions', 'POST', {
        webhookUrl: context.webhookUrl,
        eventIds,
        eventSchemaVersion: 1,
        referenceId: `${name}:${Date.now()}`,
      }) as JsonObject
      await context.store.put('subscriptionId', String(result.subscriptionId ?? result.id ?? ''))
      if (typeof result.messageSignatureKey === 'string') await context.store.put('messageSignatureKey', result.messageSignatureKey)
    },
    async onDisable(context) {
      const subscriptionId = await context.store.get('subscriptionId')
      if (subscriptionId) await mindbodyWebhookRequest(getAuth(context.auth), `/subscriptions/${encodeURIComponent(String(subscriptionId))}`, 'DELETE')
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

const clientWebhookTrigger = webhookTrigger(
  'client_event',
  'Client Event',
  'Receives Mindbody client created, updated, or deactivated webhook events.',
  ['client.created', 'client.updated', 'client.deactivated'],
  { messageId: '6AMKfY2dBB8MqvfiPzkZcr', eventId: 'client.updated', eventSchemaVersion: 1, eventData: { siteId: -1517, clientId: '100000001' } },
)

const classScheduleWebhookTrigger = webhookTrigger(
  'class_schedule_event',
  'Class Schedule Event',
  'Receives Mindbody class, class schedule, roster booking, and waitlist lifecycle webhook events.',
  ['classSchedule.created', 'classSchedule.updated', 'classSchedule.cancelled', 'class.updated', 'classRosterBooking.created', 'classRosterBooking.cancelled', 'classRosterBookingStatus.updated', 'classWaitlistRequest.created', 'classWaitlistRequest.cancelled'],
  { messageId: '6AMKfY2dBB8MqvfiPzkZcr', eventId: 'classSchedule.updated', eventSchemaVersion: 1, eventData: { siteId: -1517, classScheduleId: 123 } },
)

const appointmentBookingWebhookTrigger = webhookTrigger(
  'appointment_booking_event',
  'Appointment Booking Event',
  'Receives Mindbody appointment booking and add-on lifecycle webhook events.',
  ['appointmentBooking.created', 'appointmentBooking.updated', 'appointmentBooking.cancelled', 'appointmentAddOn.created', 'appointmentAddOn.deleted'],
  { messageId: '6AMKfY2dBB8MqvfiPzkZcr', eventId: 'appointmentBooking.updated', eventSchemaVersion: 1, eventData: { siteId: -1517, appointmentId: 123 } },
)

const saleContractWebhookTrigger = webhookTrigger(
  'sale_contract_membership_event',
  'Sale, Contract, or Membership Event',
  'Receives Mindbody sale, client contract, and membership assignment lifecycle webhook events.',
  ['clientSale.created', 'clientContract.created', 'clientContract.updated', 'clientContract.cancelled', 'clientMembershipAssignment.created', 'clientMembershipAssignment.cancelled'],
  { messageId: '6AMKfY2dBB8MqvfiPzkZcr', eventId: 'clientSale.created', eventSchemaVersion: 1, eventData: { siteId: -1517, saleId: 123 } },
)

const staffLocationWebhookTrigger = webhookTrigger(
  'staff_location_site_event',
  'Staff, Location, or Site Event',
  'Receives Mindbody staff, location, site, and business-day closure lifecycle webhook events.',
  ['staff.created', 'staff.updated', 'staff.deactivated', 'location.created', 'location.updated', 'location.deactivated', 'site.created', 'site.updated', 'site.deactivated', 'siteBusinessDayClosure.created', 'siteBusinessDayClosure.cancelled'],
  { messageId: '6AMKfY2dBB8MqvfiPzkZcr', eventId: 'staff.updated', eventSchemaVersion: 1, eventData: { siteId: -1517, staffId: 123 } },
)

export const mindbody = createPiece({
  displayName: 'Mindbody',
  description: 'Fitness, wellness, spa, and salon clients, classes, appointments, sales, site data, staff, and webhooks through Mindbody Public API V6 and Webhooks API V1.',
  auth: PieceAuth.CustomAuth({
    displayName: 'Mindbody Public API',
    description: 'Mindbody API key, site ID, and optional user authorization token for write endpoints that require staff/user authorization.',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
      authorizationToken: Property.ShortText({ displayName: 'Authorization Token', description: 'Optional Mindbody user/staff token for endpoints that require an Authorization header.', required: false }),
      appName: Property.ShortText({ displayName: 'App Name', description: 'User-Agent value required by Mindbody APIs.', required: false, defaultValue: 'Weavz' }),
    },
  }),
  minimumSupportedRelease: '0.0.1',
  logoUrl: '',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  actions: [
    listLocationsAction,
    listSessionTypesAction,
    listResourcesAction,
    listStaffAction,
    listServicesAction,
    listProductsAction,
    getGiftCardBalanceAction,
    listClassesAction,
    getClassSchedulesAction,
    listClassVisitsAction,
    listWaitlistEntriesAction,
    addClientToClassAction,
    removeClientFromClassAction,
    removeClientsFromClassesAction,
    removeFromWaitlistAction,
    substituteClassTeacherAction,
    cancelSingleClassAction,
    listClientsAction,
    getClientAction,
    addClientAction,
    updateClientAction,
    addContactLogAction,
    updateClientVisitAction,
    uploadClientPhotoAction,
    listClientServicesAction,
    listClientPurchasesAction,
    listActiveClientMembershipsAction,
    listClientContractsAction,
    terminateContractAction,
    listEnrollmentsAction,
    addClientToEnrollmentAction,
    retrieveAppointmentsAction,
    bookAppointmentAction,
    updateAppointmentAction,
    addAppointmentAddOnAction,
    deleteAppointmentAddOnAction,
    addAvailabilitiesAction,
    updateAvailabilitiesAction,
    deleteAvailabilityAction,
    removeFromAppointmentWaitlistAction,
    checkoutShoppingCartAction,
    listContractsAction,
    listPackagesAction,
    listSalesAction,
    purchaseContractAction,
    returnSaleAction,
    initializeCreditCardEntryAction,
    updateProductsAction,
    updateProductPriceAction,
    updateServicesAction,
    getActivationCodeAction,
    listRelationshipsAction,
    listMembershipsAction,
    getStaffPermissionsAction,
    getStaffImageUrlAction,
    addStaffAction,
    addStaffAvailabilityAction,
    assignStaffSessionTypeAction,
    updateStaffAction,
    updateStaffPermissionsAction,
    listWebhookSubscriptionsAction,
    createWebhookSubscriptionAction,
    updateWebhookSubscriptionAction,
    deleteWebhookSubscriptionAction,
  ],
  triggers: [clientWebhookTrigger, classScheduleWebhookTrigger, appointmentBookingWebhookTrigger, saleContractWebhookTrigger, staffLocationWebhookTrigger],
})
