import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type CanvasAuthProps = { apiBaseUrl?: string }
type QueryValue = string | number | boolean | undefined | null

const DEFAULT_BASE_URL = 'https://fumage-example.canvasmedical.com'

const canvasAuth = PieceAuth.OAuth2({
  displayName: 'Canvas Medical OAuth2',
  description: 'Use a Canvas Medical SMART on FHIR OAuth app configured for the client credentials grant.',
  required: true,
  props: {
    apiBaseUrl: Property.ShortText({
      displayName: 'Instance Base URL',
      description: 'Canvas FHIR service base URL for your instance, for example https://fumage-yourpractice.canvasmedical.com.',
      required: true,
      defaultValue: DEFAULT_BASE_URL,
    }),
  },
  authUrl: '{apiBaseUrl}/auth/authorize/',
  tokenUrl: '{apiBaseUrl}/auth/token/',
  scope: [],
})
;(canvasAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(canvasAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

function normalizeCanvasBaseUrl(value: string | undefined): string {
  const raw = (value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  const url = new URL(raw)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.canvasmedical.com')) {
    throw new Error('Use an HTTPS Canvas Medical base URL on a canvasmedical.com host.')
  }
  return url.toString().replace(/\/+$/, '')
}

function canvasAuthValue(authInput: unknown, apiBaseUrlOverride?: string): { accessToken: string; apiBaseUrl: string } {
  const authProps = authInput && typeof authInput === 'object' && 'props' in authInput
    ? (authInput as { props?: CanvasAuthProps }).props
    : {}
  return {
    accessToken: oauthAccessToken(authInput, 'Canvas Medical OAuth access token'),
    apiBaseUrl: normalizeCanvasBaseUrl(apiBaseUrlOverride ?? authProps?.apiBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(url: string, query?: Record<string, QueryValue>): string {
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${url}?${queryString}` : url
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`)
  }
  return parsed as Record<string, unknown>
}

function pathId(value: string | number, label: string): string {
  if (!hasValue(value)) throw new Error(`${label} is required.`)
  return encodeURIComponent(String(value))
}

function boundedCount(value: unknown, fallback = 50): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(1, Math.min(100, Math.trunc(parsed)))
}

async function canvasRequest(
  authInput: unknown,
  apiBaseUrl: string | undefined,
  path: string,
  options: {
    method?: string
    query?: Record<string, QueryValue>
    body?: Record<string, unknown>
  } = {},
) {
  const method = options.method ?? 'GET'
  const auth = canvasAuthValue(authInput, apiBaseUrl)
  const response = await fetch(appendQuery(`${auth.apiBaseUrl}${path}`, options.query), {
    method,
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      Accept: 'application/fhir+json, application/json',
      'Content-Type': 'application/fhir+json',
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Canvas Medical API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

function searchAction(config: {
  name: string
  displayName: string
  description: string
  resource: string
  filters?: Record<string, ReturnType<typeof Property.ShortText | typeof Property.Number | typeof Property.Checkbox>>
  query: (props: Record<string, unknown>) => Record<string, QueryValue>
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      ...(config.filters ?? {}),
      count: Property.Number({ displayName: 'Count', description: 'FHIR _count. Canvas caps this at 100.', required: false, defaultValue: 50 }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return canvasRequest(context.auth, props.apiBaseUrl as string | undefined, `/${config.resource}`, {
        query: {
          ...config.query(props),
          _count: boundedCount(props.count),
        },
      })
    },
  })
}

function readAction(config: { name: string; displayName: string; description: string; resource: string; idProp: string; idLabel: string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idProp]: Property.ShortText({ displayName: config.idLabel, required: true }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return canvasRequest(
        context.auth,
        props.apiBaseUrl as string | undefined,
        `/${config.resource}/${pathId(props[config.idProp] as string | number, config.idLabel)}`,
      )
    },
  })
}

function createResourceAction(config: { name: string; displayName: string; description: string; resource: string; bodyLabel: string }) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      body: Property.Json({
        displayName: config.bodyLabel,
        description: `FHIR ${config.resource} JSON resource body accepted by Canvas Medical.`,
        required: true,
      }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return canvasRequest(context.auth, props.apiBaseUrl as string | undefined, `/${config.resource}`, {
        method: 'POST',
        body: parseJsonObject(props.body, config.bodyLabel),
      })
    },
  })
}

function updateResourceAction(config: {
  name: string
  displayName: string
  description: string
  resource: string
  idProp: string
  idLabel: string
  bodyLabel: string
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      [config.idProp]: Property.ShortText({ displayName: config.idLabel, required: true }),
      body: Property.Json({
        displayName: config.bodyLabel,
        description: `Full FHIR ${config.resource} JSON resource body for Canvas Medical PUT update.`,
        required: true,
      }),
    },
    async run(context) {
      const props = context.propsValue as unknown as Record<string, unknown>
      return canvasRequest(
        context.auth,
        props.apiBaseUrl as string | undefined,
        `/${config.resource}/${pathId(props[config.idProp] as string | number, config.idLabel)}`,
        {
          method: 'PUT',
          body: parseJsonObject(props.body, config.bodyLabel),
        },
      )
    },
  })
}

const searchPatientsAction = searchAction({
  name: 'search_patients',
  displayName: 'Search Patients',
  description: 'Search Canvas Medical FHIR Patient resources.',
  resource: 'Patient',
  filters: {
    identifier: Property.ShortText({ displayName: 'Identifier', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    birthdate: Property.ShortText({ displayName: 'Birthdate', description: 'FHIR date search value.', required: false }),
  },
  query: (props) => ({
    identifier: props.identifier as string | undefined,
    name: props.name as string | undefined,
    birthdate: props.birthdate as string | undefined,
  }),
})

const getPatientAction = readAction({
  name: 'get_patient',
  displayName: 'Get Patient',
  description: 'Read a Canvas Medical FHIR Patient resource.',
  resource: 'Patient',
  idProp: 'patientId',
  idLabel: 'Patient ID',
})

const createPatientAction = createResourceAction({
  name: 'create_patient',
  displayName: 'Create Patient',
  description: 'Create a Canvas Medical FHIR Patient resource. Canvas requires supported US Core extensions such as birthsex where applicable.',
  resource: 'Patient',
  bodyLabel: 'Patient Resource',
})

const updatePatientAction = updateResourceAction({
  name: 'update_patient',
  displayName: 'Update Patient',
  description: 'Replace a Canvas Medical FHIR Patient resource with a full PUT body.',
  resource: 'Patient',
  idProp: 'patientId',
  idLabel: 'Patient ID',
  bodyLabel: 'Patient Resource',
})

const searchAppointmentsAction = searchAction({
  name: 'search_appointments',
  displayName: 'Search Appointments',
  description: 'Search Canvas Medical FHIR Appointment resources.',
  resource: 'Appointment',
  filters: {
    patient: Property.ShortText({ displayName: 'Patient Reference/ID', required: false }),
    practitioner: Property.ShortText({ displayName: 'Practitioner Reference/ID', required: false }),
    date: Property.ShortText({ displayName: 'Date Filter', description: 'FHIR date filter, for example ge2026-01-01.', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  query: (props) => ({
    patient: props.patient as string | undefined,
    practitioner: props.practitioner as string | undefined,
    date: props.date as string | undefined,
    status: props.status as string | undefined,
  }),
})

const getAppointmentAction = readAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Read a Canvas Medical FHIR Appointment resource.',
  resource: 'Appointment',
  idProp: 'appointmentId',
  idLabel: 'Appointment ID',
})

const createAppointmentAction = createResourceAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a Canvas Medical FHIR Appointment resource.',
  resource: 'Appointment',
  bodyLabel: 'Appointment Resource',
})

const updateAppointmentAction = updateResourceAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Replace a Canvas Medical FHIR Appointment resource with a full PUT body.',
  resource: 'Appointment',
  idProp: 'appointmentId',
  idLabel: 'Appointment ID',
  bodyLabel: 'Appointment Resource',
})

const cancelAppointmentAction = createAction({
  name: 'cancel_appointment',
  displayName: 'Cancel Appointment',
  description: 'Cancel a Canvas Medical FHIR Appointment by retrieving it, setting status to cancelled, and sending a PUT update.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    cancelationReasonText: Property.LongText({ displayName: 'Cancelation Reason Text', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { apiBaseUrl?: string; appointmentId: string; cancelationReasonText?: string }
    const appointment = await canvasRequest(
      context.auth,
      props.apiBaseUrl,
      `/Appointment/${pathId(props.appointmentId, 'Appointment ID')}`,
    ) as Record<string, unknown>
    appointment.status = 'cancelled'
    if (props.cancelationReasonText) {
      appointment.cancelationReason = { text: props.cancelationReasonText }
    }
    return canvasRequest(
      context.auth,
      props.apiBaseUrl,
      `/Appointment/${pathId(props.appointmentId, 'Appointment ID')}`,
      { method: 'PUT', body: appointment },
    )
  },
})

const searchPractitionersAction = searchAction({
  name: 'search_practitioners',
  displayName: 'Search Practitioners',
  description: 'Search Canvas Medical FHIR Practitioner resources.',
  resource: 'Practitioner',
  filters: {
    identifier: Property.ShortText({ displayName: 'Identifier', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
  },
  query: (props) => ({
    identifier: props.identifier as string | undefined,
    name: props.name as string | undefined,
  }),
})

const getPractitionerAction = readAction({
  name: 'get_practitioner',
  displayName: 'Get Practitioner',
  description: 'Read a Canvas Medical FHIR Practitioner resource.',
  resource: 'Practitioner',
  idProp: 'practitionerId',
  idLabel: 'Practitioner ID',
})

const createPractitionerAction = createResourceAction({
  name: 'create_practitioner',
  displayName: 'Create Practitioner',
  description: 'Create a Canvas Medical FHIR Practitioner resource.',
  resource: 'Practitioner',
  bodyLabel: 'Practitioner Resource',
})

const updatePractitionerAction = updateResourceAction({
  name: 'update_practitioner',
  displayName: 'Update Practitioner',
  description: 'Replace a Canvas Medical FHIR Practitioner resource with a full PUT body.',
  resource: 'Practitioner',
  idProp: 'practitionerId',
  idLabel: 'Practitioner ID',
  bodyLabel: 'Practitioner Resource',
})

const searchEncountersAction = searchAction({
  name: 'search_encounters',
  displayName: 'Search Encounters',
  description: 'Search Canvas Medical FHIR Encounter resources.',
  resource: 'Encounter',
  filters: {
    patient: Property.ShortText({ displayName: 'Patient Reference/ID', required: false }),
    practitioner: Property.ShortText({ displayName: 'Practitioner Reference/ID', required: false }),
    date: Property.ShortText({ displayName: 'Date Filter', description: 'FHIR date filter, for example ge2026-01-01.', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  query: (props) => ({
    patient: props.patient as string | undefined,
    practitioner: props.practitioner as string | undefined,
    date: props.date as string | undefined,
    status: props.status as string | undefined,
  }),
})

const getEncounterAction = readAction({
  name: 'get_encounter',
  displayName: 'Get Encounter',
  description: 'Read a Canvas Medical FHIR Encounter resource.',
  resource: 'Encounter',
  idProp: 'encounterId',
  idLabel: 'Encounter ID',
})

const searchCommunicationsAction = searchAction({
  name: 'search_communications',
  displayName: 'Search Communications',
  description: 'Search Canvas Medical FHIR Communication resources for patient/practitioner messages.',
  resource: 'Communication',
  filters: {
    patient: Property.ShortText({ displayName: 'Patient Reference/ID', required: false }),
    subject: Property.ShortText({ displayName: 'Subject Reference/ID', required: false }),
    sent: Property.ShortText({ displayName: 'Sent Date Filter', required: false }),
  },
  query: (props) => ({
    patient: props.patient as string | undefined,
    subject: props.subject as string | undefined,
    sent: props.sent as string | undefined,
  }),
})

const getCommunicationAction = readAction({
  name: 'get_communication',
  displayName: 'Get Communication',
  description: 'Read a Canvas Medical FHIR Communication resource.',
  resource: 'Communication',
  idProp: 'communicationId',
  idLabel: 'Communication ID',
})

const createCommunicationAction = createResourceAction({
  name: 'create_communication',
  displayName: 'Create Communication',
  description: 'Create a Canvas Medical FHIR Communication resource.',
  resource: 'Communication',
  bodyLabel: 'Communication Resource',
})

const searchDocumentReferencesAction = searchAction({
  name: 'search_document_references',
  displayName: 'Search Document References',
  description: 'Search Canvas Medical FHIR DocumentReference resources.',
  resource: 'DocumentReference',
  filters: {
    patient: Property.ShortText({ displayName: 'Patient Reference/ID', required: false }),
    date: Property.ShortText({ displayName: 'Clinical Date Filter', description: 'FHIR date filter, for example ge2026-01-01.', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  query: (props) => ({
    patient: props.patient as string | undefined,
    date: props.date as string | undefined,
    status: props.status as string | undefined,
  }),
})

const getDocumentReferenceAction = readAction({
  name: 'get_document_reference',
  displayName: 'Get Document Reference',
  description: 'Read a Canvas Medical FHIR DocumentReference resource.',
  resource: 'DocumentReference',
  idProp: 'documentReferenceId',
  idLabel: 'DocumentReference ID',
})

const createDocumentReferenceAction = createResourceAction({
  name: 'create_document_reference',
  displayName: 'Create Document Reference',
  description: 'Create a Canvas Medical FHIR DocumentReference resource.',
  resource: 'DocumentReference',
  bodyLabel: 'DocumentReference Resource',
})

const searchTasksAction = searchAction({
  name: 'search_tasks',
  displayName: 'Search Tasks',
  description: 'Search Canvas Medical FHIR Task resources.',
  resource: 'Task',
  filters: {
    patient: Property.ShortText({ displayName: 'Patient Reference/ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    authoredOn: Property.ShortText({ displayName: 'Authored On Filter', required: false }),
  },
  query: (props) => ({
    patient: props.patient as string | undefined,
    status: props.status as string | undefined,
    authoredOn: props.authoredOn as string | undefined,
  }),
})

const getTaskAction = readAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Read a Canvas Medical FHIR Task resource.',
  resource: 'Task',
  idProp: 'taskId',
  idLabel: 'Task ID',
})

const createTaskAction = createResourceAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a Canvas Medical FHIR Task resource.',
  resource: 'Task',
  bodyLabel: 'Task Resource',
})

const updateTaskAction = updateResourceAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Replace a Canvas Medical FHIR Task resource with a full PUT body.',
  resource: 'Task',
  idProp: 'taskId',
  idLabel: 'Task ID',
  bodyLabel: 'Task Resource',
})

const searchLocationsAction = searchAction({
  name: 'search_locations',
  displayName: 'Search Locations',
  description: 'Search Canvas Medical FHIR Location resources for practice locations.',
  resource: 'Location',
  filters: {
    id: Property.ShortText({ displayName: 'Location ID', description: 'FHIR _id search parameter.', required: false }),
  },
  query: (props) => ({ _id: props.id as string | undefined }),
})

const searchSchedulesAction = createAction({
  name: 'search_schedules',
  displayName: 'Search Schedules',
  description: 'Search Canvas Medical FHIR Schedule resources.',
  requireAuth: true,
  props: {},
  async run(context) {
    const props = context.propsValue as unknown as { apiBaseUrl?: string }
    return canvasRequest(context.auth, props.apiBaseUrl, '/Schedule')
  },
})

const searchSlotsAction = createAction({
  name: 'search_slots',
  displayName: 'Search Slots',
  description: 'Search Canvas Medical FHIR Slot resources.',
  requireAuth: true,
  props: {
    schedule: Property.ShortText({ displayName: 'Schedule ID', description: 'Required Canvas Schedule resource id.', required: true }),
    start: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD. Defaults to current UTC date when omitted by Canvas.', required: false }),
    end: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD. Defaults to seven days from start when omitted by Canvas.', required: false }),
    duration: Property.Number({ displayName: 'Duration Minutes', description: 'Defaults to 20 minutes when omitted by Canvas.', required: false }),
    appointmentType: Property.ShortText({
      displayName: 'Appointment Type',
      description: 'FHIR system|code value for the allowed appointment type, for example http://snomed.info/sct|185418009.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      apiBaseUrl?: string
      schedule: string
      start?: string
      end?: string
      duration?: number
      appointmentType?: string
    }
    return canvasRequest(context.auth, props.apiBaseUrl, '/Slot', {
      query: {
        schedule: props.schedule,
        start: props.start,
        end: props.end,
        duration: props.duration,
        'appointment-type': props.appointmentType,
      },
    })
  },
})

export const canvasMedical = createPiece({
  displayName: 'Canvas Medical',
  description: 'Canvas Medical FHIR R4 actions for patients, appointments, practitioners, encounters, communications, documents, tasks, and scheduling resources.',
  logoUrl: 'https://weavz.io/integrations/canvas-medical.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: canvasAuth,
  actions: [
    searchPatientsAction,
    getPatientAction,
    createPatientAction,
    updatePatientAction,
    searchAppointmentsAction,
    getAppointmentAction,
    createAppointmentAction,
    updateAppointmentAction,
    cancelAppointmentAction,
    searchPractitionersAction,
    getPractitionerAction,
    createPractitionerAction,
    updatePractitionerAction,
    searchEncountersAction,
    getEncounterAction,
    searchCommunicationsAction,
    getCommunicationAction,
    createCommunicationAction,
    searchDocumentReferencesAction,
    getDocumentReferenceAction,
    createDocumentReferenceAction,
    searchTasksAction,
    getTaskAction,
    createTaskAction,
    updateTaskAction,
    searchLocationsAction,
    searchSchedulesAction,
    searchSlotsAction,
  ],
  triggers: [],
})
