import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type DrChronoAuth = { access_token: string }
type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://app.drchrono.com/api'

function appendQuery(url: string, query?: Record<string, QueryValue>): string {
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${url}?${queryString}` : url
}

function requireAnyField(fields: Record<string, unknown>, message: string) {
  if (!Object.values(fields).some((value) => value !== undefined && value !== null && value !== '')) {
    throw new Error(message)
  }
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function cleanObject(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''),
  )
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const parsed = JSON.parse(value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`)
  }
  return parsed as Record<string, unknown>
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON array.`)
  const parsed = JSON.parse(value) as unknown
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function pageSize(value: unknown, fallback = 50): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(1, Math.min(250, Math.trunc(parsed)))
}

function headerValue(headers: unknown, name: string): string | undefined {
  const map = objectValue(headers)
  if (!map) return undefined
  const match = Object.entries(map).find(([key]) => key.toLowerCase() === name.toLowerCase())
  return match ? String(match[1]) : undefined
}

async function drchronoRequest(
  accessToken: string,
  path: string,
  options: {
    method?: string
    query?: Record<string, QueryValue>
    body?: Record<string, unknown>
  } = {},
) {
  const method = options.method ?? 'GET'
  const response = await fetch(appendQuery(`${BASE_URL}${path}`, options.query), {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`DrChrono API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

const listPatientsAction = createAction({
  name: 'list_patients',
  displayName: 'List Patient Summaries',
  description: 'List DrChrono patient summary records with an identity or updated-since filter.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', description: 'Partial match.', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', description: 'Partial match.', required: false }),
    doctor: Property.Number({ displayName: 'Doctor ID', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    since: Property.ShortText({ displayName: 'Updated Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      firstName?: string
      lastName?: string
      doctor?: number
      dateOfBirth?: string
      since?: string
      pageSize?: number
      page?: number
    }
    requireAnyField(
      { firstName: props.firstName, lastName: props.lastName, doctor: props.doctor, dateOfBirth: props.dateOfBirth, since: props.since },
      'Provide at least one patient summary filter.',
    )
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/patients_summary', {
      query: {
        first_name: props.firstName,
        last_name: props.lastName,
        doctor: props.doctor,
        date_of_birth: props.dateOfBirth,
        since: props.since,
        page_size: Math.max(1, Math.min(250, Number(props.pageSize ?? 50))),
        page: props.page,
      },
    })
  },
})

const getPatientAction = createAction({
  name: 'get_patient',
  displayName: 'Get Patient Summary',
  description: 'Get a specific DrChrono patient summary by ID.',
  requireAuth: true,
  props: {
    patientId: Property.Number({ displayName: 'Patient ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { patientId: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/patients_summary/${props.patientId}`)
  },
})

const createPatientSummaryAction = createAction({
  name: 'create_patient_summary',
  displayName: 'Create Patient Summary',
  description: 'Create a DrChrono patient summary record using the documented minimum scheduling fields.',
  requireAuth: true,
  props: {
    doctor: Property.Number({ displayName: 'Doctor ID', required: true }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: true }),
    gender: Property.StaticDropdown({
      displayName: 'Gender',
      required: true,
      options: { options: [
        { label: 'Male', value: 'Male' },
        { label: 'Female', value: 'Female' },
        { label: 'Other', value: 'Other' },
      ] },
    }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    chartId: Property.ShortText({ displayName: 'Chart ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      doctor: number
      dateOfBirth: string
      gender: string
      firstName?: string
      lastName?: string
      chartId?: string
    }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/patients_summary', {
      method: 'POST',
      body: cleanObject({
        doctor: props.doctor,
        date_of_birth: props.dateOfBirth,
        gender: props.gender,
        first_name: props.firstName,
        last_name: props.lastName,
        chart_id: props.chartId,
      }),
    })
  },
})

const updatePatientSummaryAction = createAction({
  name: 'update_patient_summary',
  displayName: 'Update Patient Summary',
  description: 'Update DrChrono patient summary scheduling/demographic fields.',
  requireAuth: true,
  props: {
    patientId: Property.Number({ displayName: 'Patient ID', required: true }),
    doctor: Property.Number({ displayName: 'Doctor ID', required: false }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD.', required: false }),
    gender: Property.StaticDropdown({
      displayName: 'Gender',
      required: false,
      options: { options: [
        { label: 'Male', value: 'Male' },
        { label: 'Female', value: 'Female' },
        { label: 'Other', value: 'Other' },
      ] },
    }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    chartId: Property.ShortText({ displayName: 'Chart ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patientId: number
      doctor?: number
      dateOfBirth?: string
      gender?: string
      firstName?: string
      lastName?: string
      chartId?: string
    }
    const body = cleanObject({
      doctor: props.doctor,
      date_of_birth: props.dateOfBirth,
      gender: props.gender,
      first_name: props.firstName,
      last_name: props.lastName,
      chart_id: props.chartId,
    })
    requireAnyField(body, 'Provide at least one patient summary field to update.')
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/patients_summary/${props.patientId}`, {
      method: 'PATCH',
      body,
    })
  },
})

const deletePatientSummaryAction = createAction({
  name: 'delete_patient_summary',
  displayName: 'Delete Patient Summary',
  description: 'Delete a DrChrono patient summary record by ID.',
  requireAuth: true,
  props: {
    patientId: Property.Number({ displayName: 'Patient ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { patientId: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/patients_summary/${props.patientId}`, { method: 'DELETE' })
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List DrChrono appointments. DrChrono requires date, date range, or since on appointment list requests.',
  requireAuth: true,
  props: {
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: false }),
    dateRange: Property.ShortText({ displayName: 'Date Range', description: 'Provider-supported date_range value, inclusive and max 190 days unless historical.', required: false }),
    since: Property.ShortText({ displayName: 'Updated Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    doctor: Property.Number({ displayName: 'Doctor ID', required: false }),
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    office: Property.Number({ displayName: 'Office ID', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    showArchived: Property.Checkbox({ displayName: 'Show Archived', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      date?: string
      dateRange?: string
      since?: string
      doctor?: number
      patient?: number
      office?: number
      status?: string
      showArchived?: boolean
      pageSize?: number
      page?: number
    }
    requireAnyField(
      { date: props.date, dateRange: props.dateRange, since: props.since },
      'Provide Date, Date Range, or Updated Since. DrChrono requires one of these filters for appointment list requests.',
    )
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/appointments', {
      query: {
        date: props.date,
        date_range: props.dateRange,
        since: props.since,
        doctor: props.doctor,
        patient: props.patient,
        office: props.office,
        status: props.status,
        show_archived: props.showArchived || undefined,
        page_size: Math.max(1, Math.min(250, Number(props.pageSize ?? 50))),
        page: props.page,
      },
    })
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Get a DrChrono appointment by ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/appointments/${props.appointmentId}`)
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a DrChrono appointment with documented scheduling fields.',
  requireAuth: true,
  props: {
    doctor: Property.Number({ displayName: 'Doctor ID', required: true }),
    office: Property.Number({ displayName: 'Office ID', required: true }),
    examRoom: Property.Number({ displayName: 'Exam Room Index', required: true }),
    patient: Property.Number({ displayName: 'Patient ID', required: true }),
    scheduledTime: Property.ShortText({ displayName: 'Scheduled Time', description: 'Timestamp accepted by DrChrono.', required: true }),
    duration: Property.Number({ displayName: 'Duration Minutes', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Examples: Confirmed, Cancelled, Complete, No Show.', required: false }),
    allowOverlapping: Property.Checkbox({ displayName: 'Allow Overlapping', required: false, defaultValue: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      doctor: number
      office: number
      examRoom: number
      patient: number
      scheduledTime: string
      duration: number
      reason?: string
      status?: string
      allowOverlapping?: boolean
      notes?: string
    }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/appointments', {
      method: 'POST',
      body: cleanObject({
        doctor: props.doctor,
        office: props.office,
        exam_room: props.examRoom,
        patient: props.patient,
        scheduled_time: props.scheduledTime,
        duration: props.duration,
        reason: props.reason,
        status: props.status,
        allow_overlapping: props.allowOverlapping || undefined,
        notes: props.notes,
      }),
    })
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update DrChrono appointment scheduling/status fields.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    doctor: Property.Number({ displayName: 'Doctor ID', required: false }),
    office: Property.Number({ displayName: 'Office ID', required: false }),
    examRoom: Property.Number({ displayName: 'Exam Room Index', required: false }),
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    scheduledTime: Property.ShortText({ displayName: 'Scheduled Time', description: 'Timestamp accepted by DrChrono.', required: false }),
    duration: Property.Number({ displayName: 'Duration Minutes', required: false }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Examples: Confirmed, Cancelled, Complete, No Show.', required: false }),
    allowOverlapping: Property.Checkbox({ displayName: 'Allow Overlapping', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      appointmentId: string
      doctor?: number
      office?: number
      examRoom?: number
      patient?: number
      scheduledTime?: string
      duration?: number
      reason?: string
      status?: string
      allowOverlapping?: boolean
      notes?: string
    }
    const body = cleanObject({
      doctor: props.doctor,
      office: props.office,
      exam_room: props.examRoom,
      patient: props.patient,
      scheduled_time: props.scheduledTime,
      duration: props.duration,
      reason: props.reason,
      status: props.status,
      allow_overlapping: props.allowOverlapping,
      notes: props.notes,
    })
    requireAnyField(body, 'Provide at least one appointment field to update.')
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/appointments/${props.appointmentId}`, {
      method: 'PATCH',
      body,
    })
  },
})

const deleteAppointmentAction = createAction({
  name: 'delete_appointment',
  displayName: 'Delete Appointment',
  description: 'Delete a DrChrono appointment by ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/appointments/${props.appointmentId}`, { method: 'DELETE' })
  },
})

const listOfficesAction = createAction({
  name: 'list_offices',
  displayName: 'List Offices',
  description: 'List DrChrono offices for the authorized practice.',
  requireAuth: true,
  props: {
    doctor: Property.Number({ displayName: 'Doctor ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { doctor?: number; pageSize?: number; page?: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/offices', {
      query: {
        doctor: props.doctor,
        page_size: Math.max(1, Math.min(250, Number(props.pageSize ?? 50))),
        page: props.page,
      },
    })
  },
})

const listDoctorsAction = createAction({
  name: 'list_doctors',
  displayName: 'List Doctors',
  description: 'List DrChrono doctors for the authorized practice.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pageSize?: number; page?: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/doctors', {
      query: {
        page_size: Math.max(1, Math.min(250, Number(props.pageSize ?? 50))),
        page: props.page,
      },
    })
  },
})

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List DrChrono message records with documented message filters.',
  requireAuth: true,
  props: {
    receivedSince: Property.ShortText({ displayName: 'Received Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    doctor: Property.Number({ displayName: 'Doctor ID', required: false }),
    owner: Property.Number({ displayName: 'Owner User ID', required: false }),
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    responsibleUser: Property.Number({ displayName: 'Responsible User ID', required: false }),
    showArchived: Property.Checkbox({ displayName: 'Show Archived', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      receivedSince?: string
      updatedSince?: string
      doctor?: number
      owner?: number
      patient?: number
      responsibleUser?: number
      showArchived?: boolean
      pageSize?: number
      page?: number
    }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/messages', {
      query: {
        received_since: props.receivedSince,
        updated_since: props.updatedSince,
        doctor: props.doctor,
        owner: props.owner,
        patient: props.patient,
        responsible_user: props.responsibleUser,
        show_archived: props.showArchived || undefined,
        page_size: pageSize(props.pageSize),
        page: props.page,
      },
    })
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Get a DrChrono message by ID.',
  requireAuth: true,
  props: {
    messageId: Property.Number({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { messageId: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/messages/${props.messageId}`)
  },
})

const createMessageAction = createAction({
  name: 'create_message',
  displayName: 'Create Message',
  description: 'Create a DrChrono message without file attachments.',
  requireAuth: true,
  props: {
    doctor: Property.Number({ displayName: 'Doctor ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    owner: Property.Number({ displayName: 'Owner User ID', required: false }),
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    responsibleUser: Property.Number({ displayName: 'Responsible User ID', required: false }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    messageNotes: Property.Json({
      displayName: 'Message Notes',
      description: 'Optional JSON array for DrChrono message_notes.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      doctor: number
      title: string
      owner?: number
      patient?: number
      responsibleUser?: number
      type?: string
      messageNotes?: unknown
    }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/messages', {
      method: 'POST',
      body: cleanObject({
        doctor: props.doctor,
        title: props.title,
        owner: props.owner,
        patient: props.patient,
        responsible_user: props.responsibleUser,
        type: props.type,
        message_notes: parseJsonArray(props.messageNotes, 'Message Notes'),
      }),
    })
  },
})

const updateMessageAction = createAction({
  name: 'update_message',
  displayName: 'Update Message',
  description: 'Update DrChrono message fields without file attachments.',
  requireAuth: true,
  props: {
    messageId: Property.Number({ displayName: 'Message ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    owner: Property.Number({ displayName: 'Owner User ID', required: false }),
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    responsibleUser: Property.Number({ displayName: 'Responsible User ID', required: false }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    messageNotes: Property.Json({
      displayName: 'Message Notes',
      description: 'Optional JSON array for DrChrono message_notes.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      messageId: number
      title?: string
      owner?: number
      patient?: number
      responsibleUser?: number
      type?: string
      messageNotes?: unknown
    }
    const body = cleanObject({
      title: props.title,
      owner: props.owner,
      patient: props.patient,
      responsible_user: props.responsibleUser,
      type: props.type,
      message_notes: parseJsonArray(props.messageNotes, 'Message Notes'),
    })
    requireAnyField(body, 'Provide at least one message field to update.')
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/messages/${props.messageId}`, {
      method: 'PUT',
      body,
    })
  },
})

const listPrescriptionMessagesAction = createAction({
  name: 'list_prescription_messages',
  displayName: 'List Prescription Messages',
  description: 'List DrChrono prescription messages.',
  requireAuth: true,
  props: {
    since: Property.ShortText({ displayName: 'Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    doctor: Property.Number({ displayName: 'Doctor ID', required: false }),
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    parentMessage: Property.Number({ displayName: 'Parent Message ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      since?: string
      doctor?: number
      patient?: number
      parentMessage?: number
      pageSize?: number
      page?: number
    }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/prescription_messages', {
      query: {
        since: props.since,
        doctor: props.doctor,
        patient: props.patient,
        parent_message: props.parentMessage,
        page_size: pageSize(props.pageSize),
        page: props.page,
      },
    })
  },
})

const listClinicalNotesAction = createAction({
  name: 'list_clinical_notes',
  displayName: 'List Clinical Notes',
  description: 'List DrChrono clinical notes. DrChrono requires date, date range, or since.',
  requireAuth: true,
  props: {
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: false }),
    dateRange: Property.ShortText({ displayName: 'Date Range', required: false }),
    since: Property.ShortText({ displayName: 'Updated Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    doctor: Property.Number({ displayName: 'Doctor ID', required: false }),
    patient: Property.Number({ displayName: 'Patient ID', required: false }),
    office: Property.Number({ displayName: 'Office ID', required: false }),
    showArchived: Property.Checkbox({ displayName: 'Show Archived', required: false, defaultValue: false }),
    verbose: Property.Checkbox({ displayName: 'Verbose', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      date?: string
      dateRange?: string
      since?: string
      doctor?: number
      patient?: number
      office?: number
      showArchived?: boolean
      verbose?: boolean
      pageSize?: number
      page?: number
    }
    requireAnyField(
      { date: props.date, dateRange: props.dateRange, since: props.since },
      'Provide Date, Date Range, or Updated Since for clinical note list requests.',
    )
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/clinical_notes', {
      query: {
        date: props.date,
        date_range: props.dateRange,
        since: props.since,
        doctor: props.doctor,
        patient: props.patient,
        office: props.office,
        show_archived: props.showArchived || undefined,
        verbose: props.verbose || undefined,
        page_size: pageSize(props.pageSize),
        page: props.page,
      },
    })
  },
})

const getClinicalNoteAction = createAction({
  name: 'get_clinical_note',
  displayName: 'Get Clinical Note',
  description: 'Get a DrChrono clinical note by ID.',
  requireAuth: true,
  props: {
    clinicalNoteId: Property.Number({ displayName: 'Clinical Note ID', required: true }),
    verbose: Property.Checkbox({ displayName: 'Verbose', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clinicalNoteId: number; verbose?: boolean }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/clinical_notes/${props.clinicalNoteId}`, {
      query: { verbose: props.verbose || undefined },
    })
  },
})

const listClinicalNoteFieldValuesAction = createAction({
  name: 'list_clinical_note_field_values',
  displayName: 'List Clinical Note Field Values',
  description: 'List DrChrono clinical note field values.',
  requireAuth: true,
  props: {
    appointment: Property.Number({ displayName: 'Appointment ID', required: false }),
    clinicalNoteField: Property.Number({ displayName: 'Clinical Note Field ID', required: false }),
    since: Property.ShortText({ displayName: 'Updated Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    showPersistent: Property.Checkbox({ displayName: 'Show Persistent', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      appointment?: number
      clinicalNoteField?: number
      since?: string
      showPersistent?: boolean
      pageSize?: number
      page?: number
    }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/clinical_note_field_values', {
      query: {
        appointment: props.appointment,
        clinical_note_field: props.clinicalNoteField,
        since: props.since,
        show_persistent: props.showPersistent || undefined,
        page_size: pageSize(props.pageSize),
        page: props.page,
      },
    })
  },
})

const updateClinicalNoteFieldValueAction = createAction({
  name: 'update_clinical_note_field_value',
  displayName: 'Update Clinical Note Field Value',
  description: 'Update a DrChrono clinical note field value.',
  requireAuth: true,
  props: {
    fieldValueId: Property.Number({ displayName: 'Field Value ID', required: true }),
    value: Property.LongText({ displayName: 'Value', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fieldValueId: number; value?: string; archived?: boolean }
    const body = cleanObject({ value: props.value, archived: props.archived })
    requireAnyField(body, 'Provide Value or Archived to update a clinical note field value.')
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/clinical_note_field_values/${props.fieldValueId}`, {
      method: 'PATCH',
      body,
    })
  },
})

const listTasksAction = createAction({
  name: 'list_tasks',
  displayName: 'List Tasks',
  description: 'List DrChrono tasks with documented task filters.',
  requireAuth: true,
  props: {
    assigneeUser: Property.Number({ displayName: 'Assignee User ID', required: false }),
    assigneeGroup: Property.Number({ displayName: 'Assignee Group ID', required: false }),
    status: Property.Number({ displayName: 'Status ID', required: false }),
    category: Property.Number({ displayName: 'Category ID', required: false }),
    dueAtDate: Property.ShortText({ displayName: 'Due At Date', description: 'YYYY-MM-DD.', required: false }),
    dueAtRange: Property.ShortText({ displayName: 'Due At Range', required: false }),
    dueAtSince: Property.ShortText({ displayName: 'Due At Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    dueAtUnknown: Property.Checkbox({ displayName: 'Due At Unknown', required: false, defaultValue: false }),
    since: Property.ShortText({ displayName: 'Updated Since', description: 'Timestamp accepted by DrChrono.', required: false }),
    showArchived: Property.Checkbox({ displayName: 'Show Archived', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      assigneeUser?: number
      assigneeGroup?: number
      status?: number
      category?: number
      dueAtDate?: string
      dueAtRange?: string
      dueAtSince?: string
      dueAtUnknown?: boolean
      since?: string
      showArchived?: boolean
      pageSize?: number
      page?: number
    }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/tasks', {
      query: {
        assignee_user: props.assigneeUser,
        assignee_group: props.assigneeGroup,
        status: props.status,
        category: props.category,
        due_at_date: props.dueAtDate,
        due_at_range: props.dueAtRange,
        due_at_since: props.dueAtSince,
        due_at_unknown: props.dueAtUnknown || undefined,
        since: props.since,
        show_archived: props.showArchived || undefined,
        page_size: pageSize(props.pageSize),
        page: props.page,
      },
    })
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get a DrChrono task by ID.',
  requireAuth: true,
  props: {
    taskId: Property.Number({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { taskId: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/tasks/${props.taskId}`)
  },
})

const createTaskAction = createAction({
  name: 'create_task',
  displayName: 'Create Task',
  description: 'Create a DrChrono task.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    status: Property.Number({ displayName: 'Status ID', required: true }),
    assigneeUser: Property.Number({ displayName: 'Assignee User ID', required: false }),
    assigneeGroup: Property.Number({ displayName: 'Assignee Group ID', required: false }),
    category: Property.Number({ displayName: 'Category ID', required: false }),
    priority: Property.ShortText({ displayName: 'Priority', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    dueDate: Property.Json({
      displayName: 'Due Date',
      description: 'Optional DrChrono due_date JSON object.',
      required: false,
    }),
    associatedItems: Property.Json({
      displayName: 'Associated Items',
      description: 'Optional DrChrono associated_items JSON array.',
      required: false,
    }),
    notes: Property.Json({
      displayName: 'Notes',
      description: 'Optional DrChrono notes JSON array.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      title: string
      status: number
      assigneeUser?: number
      assigneeGroup?: number
      category?: number
      priority?: string
      archived?: boolean
      dueDate?: unknown
      associatedItems?: unknown
      notes?: unknown
    }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/tasks', {
      method: 'POST',
      body: cleanObject({
        title: props.title,
        status: props.status,
        assignee_user: props.assigneeUser,
        assignee_group: props.assigneeGroup,
        category: props.category,
        priority: props.priority,
        archived: props.archived,
        due_date: parseJsonObject(props.dueDate, 'Due Date'),
        associated_items: parseJsonArray(props.associatedItems, 'Associated Items'),
        notes: parseJsonArray(props.notes, 'Notes'),
      }),
    })
  },
})

const updateTaskAction = createAction({
  name: 'update_task',
  displayName: 'Update Task',
  description: 'Update DrChrono task fields.',
  requireAuth: true,
  props: {
    taskId: Property.Number({ displayName: 'Task ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    status: Property.Number({ displayName: 'Status ID', required: false }),
    assigneeUser: Property.Number({ displayName: 'Assignee User ID', required: false }),
    assigneeGroup: Property.Number({ displayName: 'Assignee Group ID', required: false }),
    category: Property.Number({ displayName: 'Category ID', required: false }),
    priority: Property.ShortText({ displayName: 'Priority', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    dueDate: Property.Json({
      displayName: 'Due Date',
      description: 'Optional DrChrono due_date JSON object.',
      required: false,
    }),
    associatedItems: Property.Json({
      displayName: 'Associated Items',
      description: 'Optional DrChrono associated_items JSON array.',
      required: false,
    }),
    notes: Property.Json({
      displayName: 'Notes',
      description: 'Optional DrChrono notes JSON array.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      taskId: number
      title?: string
      status?: number
      assigneeUser?: number
      assigneeGroup?: number
      category?: number
      priority?: string
      archived?: boolean
      dueDate?: unknown
      associatedItems?: unknown
      notes?: unknown
    }
    const body = cleanObject({
      title: props.title,
      status: props.status,
      assignee_user: props.assigneeUser,
      assignee_group: props.assigneeGroup,
      category: props.category,
      priority: props.priority,
      archived: props.archived,
      due_date: parseJsonObject(props.dueDate, 'Due Date'),
      associated_items: parseJsonArray(props.associatedItems, 'Associated Items'),
      notes: parseJsonArray(props.notes, 'Notes'),
    })
    requireAnyField(body, 'Provide at least one task field to update.')
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/tasks/${props.taskId}`, {
      method: 'PATCH',
      body,
    })
  },
})

const listTaskNotesAction = createAction({
  name: 'list_task_notes',
  displayName: 'List Task Notes',
  description: 'List DrChrono task notes.',
  requireAuth: true,
  props: {
    task: Property.Number({ displayName: 'Task ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { task?: number; pageSize?: number; page?: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/task_notes', {
      query: {
        task: props.task,
        page_size: pageSize(props.pageSize),
        page: props.page,
      },
    })
  },
})

const createTaskNoteAction = createAction({
  name: 'create_task_note',
  displayName: 'Create Task Note',
  description: 'Create a DrChrono task note.',
  requireAuth: true,
  props: {
    task: Property.Number({ displayName: 'Task ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { task: number; text: string }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/task_notes', {
      method: 'POST',
      body: { task: props.task, text: props.text },
    })
  },
})

const updateTaskNoteAction = createAction({
  name: 'update_task_note',
  displayName: 'Update Task Note',
  description: 'Update a DrChrono task note.',
  requireAuth: true,
  props: {
    taskNoteId: Property.Number({ displayName: 'Task Note ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { taskNoteId: number; text: string }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, `/task_notes/${props.taskNoteId}`, {
      method: 'PATCH',
      body: { text: props.text },
    })
  },
})

const listTaskStatusesAction = createAction({
  name: 'list_task_statuses',
  displayName: 'List Task Statuses',
  description: 'List DrChrono task statuses.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pageSize?: number; page?: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/task_statuses', {
      query: { page_size: pageSize(props.pageSize), page: props.page },
    })
  },
})

const createTaskStatusAction = createAction({
  name: 'create_task_status',
  displayName: 'Create Task Status',
  description: 'Create a DrChrono task status.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { title: string; archived?: boolean }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/task_statuses', {
      method: 'POST',
      body: cleanObject({ title: props.title, archived: props.archived }),
    })
  },
})

const listTaskCategoriesAction = createAction({
  name: 'list_task_categories',
  displayName: 'List Task Categories',
  description: 'List DrChrono task categories.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pageSize?: number; page?: number }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/task_categories', {
      query: { page_size: pageSize(props.pageSize), page: props.page },
    })
  },
})

const createTaskCategoryAction = createAction({
  name: 'create_task_category',
  displayName: 'Create Task Category',
  description: 'Create a DrChrono task category.',
  requireAuth: true,
  props: {
    title: Property.ShortText({ displayName: 'Title', required: true }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { title: string; archived?: boolean }
    return drchronoRequest((context.auth as unknown as DrChronoAuth).access_token, '/task_categories', {
      method: 'POST',
      body: cleanObject({ title: props.title, archived: props.archived }),
    })
  },
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive DrChrono webhooks configured in the DrChrono API application settings.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {
    expectedEvent: Property.ShortText({ displayName: 'Expected Event', description: 'Optional event type to pass through.', required: false }),
  },
  sampleData: { event: 'appointment_updated', appointment: 123 },
  async onEnable(context) {
    await context.store.put('drchronoWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('drchronoWebhookUrl')
  },
  async run(context) {
    const props = context.propsValue as unknown as { expectedEvent?: string }
    const payload = objectValue(context.payload)
    const body = objectValue(payload?.body) ?? { body: payload?.body }
    const eventType = String(
      body.event ?? body.event_type ?? headerValue(payload?.headers, 'x-drchrono-event') ?? '',
    )
    if (props.expectedEvent && eventType && props.expectedEvent !== eventType) return []
    return [{
      ...body,
      _drchrono_event: eventType || undefined,
      _signature_header_present: Boolean(headerValue(payload?.headers, 'x-drchrono-signature') ?? headerValue(payload?.headers, 'signature')),
    }]
  },
})

export const drchrono = createPiece({
  displayName: 'DrChrono',
  description: 'EHR and practice management API for patient summaries, scheduling, providers, messages, clinical notes, and tasks.',
  logoUrl: 'https://weavz.io/integrations/drchrono.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your DrChrono account with the scopes needed for patient summaries, scheduling, clinical records, messages, tasks, doctors, and offices.',
    required: true,
    authUrl: 'https://app.drchrono.com/o/authorize/',
    tokenUrl: 'https://app.drchrono.com/o/token/',
    scope: ['patients:summary', 'calendar', 'clinical', 'messages', 'tasks', 'user'],
  }),
  actions: [
    listPatientsAction,
    getPatientAction,
    createPatientSummaryAction,
    updatePatientSummaryAction,
    deletePatientSummaryAction,
    listAppointmentsAction,
    getAppointmentAction,
    createAppointmentAction,
    updateAppointmentAction,
    deleteAppointmentAction,
    listOfficesAction,
    listDoctorsAction,
    listMessagesAction,
    getMessageAction,
    createMessageAction,
    updateMessageAction,
    listPrescriptionMessagesAction,
    listClinicalNotesAction,
    getClinicalNoteAction,
    listClinicalNoteFieldValuesAction,
    updateClinicalNoteFieldValueAction,
    listTasksAction,
    getTaskAction,
    createTaskAction,
    updateTaskAction,
    listTaskNotesAction,
    createTaskNoteAction,
    updateTaskNoteAction,
    listTaskStatusesAction,
    createTaskStatusAction,
    listTaskCategoriesAction,
    createTaskCategoryAction,
  ],
  triggers: [webhookEventReceivedTrigger],
})
