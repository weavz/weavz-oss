import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const API_URL = 'https://www.coachaccountable.com/API/'
type CoachAccountableAuth = { apiId: string; apiKey: string }

function jsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

async function coachRequest(auth: CoachAccountableAuth, action: string, params: Record<string, unknown> = {}) {
  const body = new URLSearchParams()
  body.set('apiID', auth.apiId)
  body.set('apiKey', auth.apiKey)
  body.set('a', action)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') body.set(key, String(value))
  }
  const response = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`CoachAccountable API error (${response.status}): ${text}`)
  if (data?.error && data.error !== 0) throw new Error(`CoachAccountable API error ${data.error}: ${data.message || text}`)
  return data
}

const ClientID = Property.Number({ displayName: 'Coaching Client ID', required: true })
const CourseID = Property.Number({ displayName: 'Course ID', required: true })

function caAction(name: string, displayName: string, description: string, apiAction: string, props: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      return coachRequest(context.auth as unknown as CoachAccountableAuth, apiAction, context.propsValue as Record<string, unknown>)
    },
  })
}

const listClientsAction = caAction('list_clients', 'List Clients', 'List CoachAccountable clients.', 'Client.getAll')
const getClientAction = caAction('get_client', 'Get Client', 'Get a CoachAccountable client by ID.', 'Client.get', { ClientID })

const addClientAction = createAction({
  name: 'add_client',
  displayName: 'Add Client',
  description: 'Add a CoachAccountable client, optionally sending an invitation.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    sendInvite: Property.Checkbox({ displayName: 'Send Invite', required: false }),
    onDuplicateEmail: Property.StaticDropdown({ displayName: 'On Duplicate Email', required: false, defaultValue: 'S', options: { options: [{ label: 'Skip', value: 'S' }, { label: 'Add Anyway', value: 'A' }, { label: 'Error', value: 'E' }] } }),
    extraFields: Property.Json({ displayName: 'Extra Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return coachRequest(context.auth as unknown as CoachAccountableAuth, 'Client.add', { firstName: props.firstName, lastName: props.lastName, email: props.email, sendInvite: props.sendInvite, onDuplicateEmail: props.onDuplicateEmail, ...jsonObject(props.extraFields, 'Extra Fields') })
  },
})

const inviteClientAction = caAction('invite_client', 'Invite Client', 'Send a CoachAccountable invitation email to a client.', 'Client.invite', {
  ClientID,
  inviteSubject: Property.ShortText({ displayName: 'Invite Subject', required: false }),
  inviteMessage: Property.LongText({ displayName: 'Invite Message', description: 'Use [magicLink] where the client link should appear.', required: false }),
})

const updateClientAction = createAction({
  name: 'update_client',
  displayName: 'Update Client',
  description: 'Update CoachAccountable client fields.',
  requireAuth: true,
  props: { ClientID, fields: Property.Json({ displayName: 'Fields', required: true }) },
  async run(context) {
    const { ClientID, fields } = context.propsValue as { ClientID: number; fields: unknown }
    return coachRequest(context.auth as unknown as CoachAccountableAuth, 'Client.update', { ClientID, ...jsonObject(fields, 'Fields') })
  },
})

const deactivateClientAction = caAction('deactivate_client', 'Deactivate Client', 'Deactivate a CoachAccountable client.', 'Client.deactivate', { ClientID })
const activateClientAction = caAction('activate_client', 'Activate Client', 'Reactivate a CoachAccountable client.', 'Client.activate', { ClientID })
const deleteClientAction = caAction('delete_client', 'Delete Client', 'Delete a CoachAccountable client.', 'Client.delete', { ClientID })
const listCoursesAction = caAction('list_courses', 'List Courses', 'List CoachAccountable courses.', 'Course.getAll')
const addClientToCourseAction = caAction('add_client_to_course', 'Add Client to Course', 'Add a client participant to a CoachAccountable course.', 'Course.addClientParticipant', { CourseID, ClientID, startDate: Property.ShortText({ displayName: 'Start Date', required: false }) })
const pauseCourseParticipantAction = caAction('pause_course_participant', 'Pause Course Participant', 'Pause a client participant in a CoachAccountable course.', 'Course.pauseParticipant', { CourseID, ClientID })
const unpauseCourseParticipantAction = caAction('unpause_course_participant', 'Unpause Course Participant', 'Unpause a client participant in a CoachAccountable course.', 'Course.unpauseParticipant', { CourseID, ClientID })
const stopCourseParticipantAction = caAction('stop_course_participant', 'Stop Course Participant', 'Stop a client participant in a CoachAccountable course.', 'Course.stopParticipant', { CourseID, ClientID })
const listClientCourseParticipantsAction = caAction('list_client_course_participants', 'List Client Course Participants', 'List client participants for CoachAccountable courses.', 'Course.getAllClientParticipants', { CourseID: Property.Number({ displayName: 'Course ID', required: false }) })
const listActionsAction = caAction('list_actions', 'List Actions', 'List action items, optionally for one client.', 'Action.getAll', { ClientID: Property.Number({ displayName: 'Coaching Client ID', required: false }) })

const addActionAction = createAction({
  name: 'add_action',
  displayName: 'Add Action',
  description: 'Add a CoachAccountable action item for a client.',
  requireAuth: true,
  props: { ClientID, title: Property.ShortText({ displayName: 'Title', required: true }), dueDate: Property.ShortText({ displayName: 'Due Date', required: false }), details: Property.LongText({ displayName: 'Details', required: false }), extraFields: Property.Json({ displayName: 'Extra Fields', required: false }) },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return coachRequest(context.auth as unknown as CoachAccountableAuth, 'Action.add', { ClientID: props.ClientID, title: props.title, dueDate: props.dueDate, details: props.details, ...jsonObject(props.extraFields, 'Extra Fields') })
  },
})

const ActionID = Property.Number({ displayName: 'Action ID', required: true })
const markActionDoneAction = caAction('mark_action_done', 'Mark Action Done', 'Mark a CoachAccountable action complete.', 'Action.markDone', { ActionID })
const cancelActionAction = caAction('cancel_action', 'Cancel Action', 'Cancel a CoachAccountable action.', 'Action.cancel', { ActionID })
const deleteActionAction = caAction('delete_action', 'Delete Action', 'Delete a CoachAccountable action.', 'Action.delete', { ActionID })
const listAppointmentsAction = caAction('list_appointments', 'List Appointments', 'List CoachAccountable appointments, optionally for one client.', 'Appointment.getAll', { ClientID: Property.Number({ displayName: 'Coaching Client ID', required: false }), dateFrom: Property.ShortText({ displayName: 'Date From', required: false }), dateTo: Property.ShortText({ displayName: 'Date To', required: false }) })
const cancelAppointmentAction = caAction('cancel_appointment', 'Cancel Appointment', 'Cancel a CoachAccountable appointment.', 'Appointment.cancel', { AppointmentID: Property.Number({ displayName: 'Appointment ID', required: true }) })

export const coachaccountable = createPiece({
  displayName: 'CoachAccountable',
  description: 'Coaching client, course, action, metric, and appointment management',
  logoUrl: 'https://weavz.io/integrations/coachaccountable.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'CoachAccountable API ID and API key.',
    required: true,
    props: {
      apiId: Property.ShortText({ displayName: 'API ID', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [listClientsAction, getClientAction, addClientAction, inviteClientAction, updateClientAction, deactivateClientAction, activateClientAction, deleteClientAction, listCoursesAction, addClientToCourseAction, pauseCourseParticipantAction, unpauseCourseParticipantAction, stopCourseParticipantAction, listClientCourseParticipantsAction, listActionsAction, addActionAction, markActionDoneAction, cancelActionAction, deleteActionAction, listAppointmentsAction, cancelAppointmentAction],
  triggers: [],
})
