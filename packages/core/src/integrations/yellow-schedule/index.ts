import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://www.yellowschedule.com/app/api/v2'

function withQuery(path: string, params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const qs = query.toString()
  return qs ? `${path}?${qs}` : path
}

async function yellowScheduleRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `bearer ${secretTextValue(auth, 'YellowSchedule API key')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`YellowSchedule API error (${response.status}): ${text || response.statusText}`)
  return data
}

const pageProp = Property.Number({ displayName: 'Page', required: false, defaultValue: 1 })

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List YellowSchedule contacts/clients with pagination.',
  requireAuth: true,
  props: { page: pageProp },
  async run(context) {
    const { page } = context.propsValue as { page?: number }
    return yellowScheduleRequest(context.auth, withQuery('/contacts', { page }))
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a YellowSchedule contact/client.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    cellphone: Property.ShortText({ displayName: 'Cellphone', required: false }),
    dob: Property.ShortText({ displayName: 'Date of Birth', required: false }),
    extraFields: Property.Json({ displayName: 'Extra Contact Fields', description: 'Optional YellowSchedule contact fields. Include notes only when explicitly needed.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { firstName: string; lastName: string; email?: string; cellphone?: string; dob?: string; extraFields?: JsonObject }
    return yellowScheduleRequest(context.auth, '/contacts', 'POST', {
      firstname: props.firstName,
      lastname: props.lastName,
      email: props.email,
      cellphone: props.cellphone,
      dob: props.dob,
      ...(props.extraFields ?? {}),
    })
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update a YellowSchedule contact/client by ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    contact: Property.Json({ displayName: 'Contact Fields', description: 'Fields to update. Include notes or sensitive data only when explicitly needed.', required: true }),
  },
  async run(context) {
    const { contactId, contact } = context.propsValue as { contactId: string; contact: JsonObject }
    return yellowScheduleRequest(context.auth, withQuery('/contacts', { contact_id: contactId }), 'PUT', contact)
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete a YellowSchedule contact/client by ID.',
  requireAuth: true,
  props: { contactId: Property.ShortText({ displayName: 'Contact ID', required: true }) },
  async run(context) {
    const { contactId } = context.propsValue as { contactId: string }
    return yellowScheduleRequest(context.auth, withQuery('/contacts', { contact_id: contactId }), 'DELETE')
  },
})

const listServicesAction = createAction({
  name: 'list_services',
  displayName: 'List Services',
  description: 'List YellowSchedule services.',
  requireAuth: true,
  props: {},
  async run(context) {
    return yellowScheduleRequest(context.auth, '/services')
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List YellowSchedule users/staff.',
  requireAuth: true,
  props: {},
  async run(context) {
    return yellowScheduleRequest(context.auth, '/users')
  },
})

const listAvailableSlotsAction = createAction({
  name: 'list_available_slots',
  displayName: 'List Available Slots',
  description: 'Check available YellowSchedule appointment slots.',
  requireAuth: true,
  props: {
    rangeStart: Property.ShortText({ displayName: 'Range Start', description: 'YYYY-MM-DD HH:MM:SS.', required: true }),
    rangeEnd: Property.ShortText({ displayName: 'Range End', description: 'YYYY-MM-DD HH:MM:SS.', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    serviceId: Property.ShortText({ displayName: 'Service ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { rangeStart: string; rangeEnd: string; userId?: string; serviceId?: string }
    return yellowScheduleRequest(context.auth, withQuery('/availableSlots', {
      range_start: props.rangeStart,
      range_end: props.rangeEnd,
      user_id: props.userId,
      service_id: props.serviceId,
    }))
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List YellowSchedule appointments with required date range filters.',
  requireAuth: true,
  props: {
    rangeStart: Property.ShortText({ displayName: 'Range Start', description: 'YYYY-MM-DD HH:MM:SS.', required: true }),
    rangeEnd: Property.ShortText({ displayName: 'Range End', description: 'YYYY-MM-DD HH:MM:SS.', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
    page: pageProp,
  },
  async run(context) {
    const props = context.propsValue as { rangeStart: string; rangeEnd: string; userId?: string; contactId?: string; page?: number }
    return yellowScheduleRequest(context.auth, withQuery('/appointments', {
      range_start: props.rangeStart,
      range_end: props.rangeEnd,
      user_id: props.userId,
      contact_id: props.contactId,
      page: props.page,
    }))
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a YellowSchedule appointment.',
  requireAuth: true,
  props: {
    start: Property.ShortText({ displayName: 'Start', description: 'YYYY-MM-DD HH:MM:SS.', required: true }),
    end: Property.ShortText({ displayName: 'End', description: 'YYYY-MM-DD HH:MM:SS.', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: false }),
    contactId: Property.ShortText({ displayName: 'Contact ID', required: false }),
    appointment: Property.Json({ displayName: 'Additional Appointment Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { start: string; end: string; title: string; userId?: string; contactId?: string; appointment?: JsonObject }
    return yellowScheduleRequest(context.auth, '/appointments', 'POST', {
      start: props.start,
      end: props.end,
      title: props.title,
      user_id: props.userId,
      contact_id: props.contactId,
      ...(props.appointment ?? {}),
    })
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update a YellowSchedule appointment by ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    appointment: Property.Json({ displayName: 'Appointment Fields', required: true }),
  },
  async run(context) {
    const { appointmentId, appointment } = context.propsValue as { appointmentId: string; appointment: JsonObject }
    return yellowScheduleRequest(context.auth, withQuery('/appointments', { appointment_id: appointmentId }), 'PUT', appointment)
  },
})

const deleteAppointmentAction = createAction({
  name: 'delete_appointment',
  displayName: 'Delete Appointment',
  description: 'Delete a YellowSchedule appointment by ID.',
  requireAuth: true,
  props: { appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }) },
  async run(context) {
    const { appointmentId } = context.propsValue as { appointmentId: string }
    return yellowScheduleRequest(context.auth, withQuery('/appointments', { appointment_id: appointmentId }), 'DELETE')
  },
})

const appointmentWebhookTrigger = createTrigger({
  name: 'appointment_webhook_received',
  displayName: 'Appointment Webhook Received',
  description: 'Receives a YellowSchedule appointment webhook. Configure the Weavz webhook URL in YellowSchedule.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { appointment_id: 'appointment-id', event: 'appointment.created' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [context.payload.body]
  },
})

export const yellowSchedule = createPiece({
  displayName: 'YellowSchedule',
  description: 'Scheduling and client-management API for appointments, available slots, contacts, services, users, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/yellow-schedule.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'YellowSchedule API Key',
    description: 'Secret API key from YellowSchedule. Requests send it as Authorization: bearer <key>.',
    required: true,
  }),
  actions: [
    listContactsAction,
    createContactAction,
    updateContactAction,
    deleteContactAction,
    listServicesAction,
    listUsersAction,
    listAvailableSlotsAction,
    listAppointmentsAction,
    createAppointmentAction,
    updateAppointmentAction,
    deleteAppointmentAction,
  ],
  triggers: [appointmentWebhookTrigger],
})
