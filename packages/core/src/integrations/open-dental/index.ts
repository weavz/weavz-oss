import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type OpenDentalAuth = {
  developerKey: string
  customerKey: string
  baseUrl?: string
}

type QueryValue = string | number | boolean | Array<string | number | boolean> | undefined | null

const DEFAULT_BASE_URL = 'https://api.opendental.com/api/v1'
const MAX_REMOTE_LIMIT = 100

function cleanObject<T extends Record<string, unknown>>(value: T): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''),
  )
}

function normalizeBaseUrl(baseUrl?: string): string {
  return (baseUrl?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '')
}

function appendQuery(url: string, query?: Record<string, QueryValue>): string {
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item))
    } else {
      params.set(key, String(value))
    }
  }
  const queryString = params.toString()
  return queryString ? `${url}?${queryString}` : url
}

function boundedLimit(value: number | undefined, fallback = MAX_REMOTE_LIMIT): number {
  return Math.max(1, Math.min(MAX_REMOTE_LIMIT, Number(value ?? fallback)))
}

function requireAnyFilter(filters: Record<string, unknown>, message: string) {
  if (!Object.values(filters).some((value) => value !== undefined && value !== null && value !== '')) {
    throw new Error(message)
  }
}

async function openDentalRequest(
  auth: OpenDentalAuth,
  path: string,
  options: {
    method?: string
    query?: Record<string, QueryValue>
    body?: Record<string, unknown>
  } = {},
) {
  const method = options.method ?? 'GET'
  const response = await fetch(appendQuery(`${normalizeBaseUrl(auth.baseUrl)}${path}`, options.query), {
    method,
    headers: {
      Authorization: `ODFHIR ${auth.developerKey}/${auth.customerKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(cleanObject(options.body)) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`Open Dental API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

const listPatientsAction = createAction({
  name: 'list_patients',
  displayName: 'List Patients',
  description: 'Search Open Dental patient summaries with an identifying or change filter.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    birthdate: Property.ShortText({ displayName: 'Birthdate', description: 'YYYY-MM-DD.', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    dateTStamp: Property.ShortText({ displayName: 'Changed Since', description: 'Open Dental DateTStamp value.', required: false }),
    hideInactive: Property.Checkbox({ displayName: 'Hide Inactive Patients', required: false, defaultValue: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'Open Dental remote API maximum is 100.', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patNum?: number
      firstName?: string
      lastName?: string
      birthdate?: string
      phone?: string
      email?: string
      dateTStamp?: string
      hideInactive?: boolean
      limit?: number
      offset?: number
    }
    requireAnyFilter(
      {
        patNum: props.patNum,
        firstName: props.firstName,
        lastName: props.lastName,
        birthdate: props.birthdate,
        phone: props.phone,
        email: props.email,
        dateTStamp: props.dateTStamp,
      },
      'Provide at least one patient identity or Changed Since filter.',
    )
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/patients/Simple', {
      query: {
        PatNum: props.patNum,
        FName: props.firstName,
        LName: props.lastName,
        Birthdate: props.birthdate,
        Phone: props.phone,
        Email: props.email,
        DateTStamp: props.dateTStamp,
        HideInactive: props.hideInactive ?? true,
        Limit: boundedLimit(props.limit),
        Offset: props.offset ?? 0,
      },
    })
  },
})

const getPatientAction = createAction({
  name: 'get_patient',
  displayName: 'Get Patient',
  description: 'Get one Open Dental patient by PatNum.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { patNum: number }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/patients/${props.patNum}`)
  },
})

const createPatientAction = createAction({
  name: 'create_patient',
  displayName: 'Create Patient',
  description: 'Create a minimal Open Dental patient record.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    birthdate: Property.ShortText({ displayName: 'Birthdate', description: 'YYYY-MM-DD.', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    wirelessPhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
    homePhone: Property.ShortText({ displayName: 'Home Phone', required: false }),
    primaryProviderNum: Property.Number({ displayName: 'Primary Provider Number', required: false }),
    clinicNum: Property.Number({ displayName: 'Clinic Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      firstName: string
      lastName: string
      birthdate?: string
      email?: string
      wirelessPhone?: string
      homePhone?: string
      primaryProviderNum?: number
      clinicNum?: number
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/patients', {
      method: 'POST',
      body: {
        FName: props.firstName,
        LName: props.lastName,
        Birthdate: props.birthdate,
        Email: props.email,
        WirelessPhone: props.wirelessPhone,
        HmPhone: props.homePhone,
        PriProv: props.primaryProviderNum,
        ClinicNum: props.clinicNum,
      },
    })
  },
})

const updatePatientAction = createAction({
  name: 'update_patient',
  displayName: 'Update Patient',
  description: 'Update documented Open Dental patient demographic/contact fields.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    preferredName: Property.ShortText({ displayName: 'Preferred Name', required: false }),
    patientStatus: Property.StaticDropdown({
      displayName: 'Patient Status',
      required: false,
      options: { options: [
        { label: 'Patient', value: 'Patient' },
        { label: 'Non-Patient', value: 'NonPatient' },
        { label: 'Inactive', value: 'Inactive' },
        { label: 'Archived', value: 'Archived' },
        { label: 'Deleted', value: 'Deleted' },
      ] },
    }),
    gender: Property.StaticDropdown({
      displayName: 'Gender',
      required: false,
      options: { options: [
        { label: 'Male', value: 'Male' },
        { label: 'Female', value: 'Female' },
        { label: 'Other', value: 'Other' },
        { label: 'Unknown', value: 'Unknown' },
      ] },
    }),
    birthdate: Property.ShortText({ displayName: 'Birthdate', description: 'YYYY-MM-DD.', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    wirelessPhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
    homePhone: Property.ShortText({ displayName: 'Home Phone', required: false }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    zip: Property.ShortText({ displayName: 'ZIP', required: false }),
    primaryProviderNum: Property.Number({ displayName: 'Primary Provider Number', required: false }),
    clinicNum: Property.Number({ displayName: 'Clinic Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patNum: number
      firstName?: string
      lastName?: string
      preferredName?: string
      patientStatus?: string
      gender?: string
      birthdate?: string
      email?: string
      wirelessPhone?: string
      homePhone?: string
      address?: string
      city?: string
      state?: string
      zip?: string
      primaryProviderNum?: number
      clinicNum?: number
    }
    const body = cleanObject({
      FName: props.firstName,
      LName: props.lastName,
      Preferred: props.preferredName,
      PatStatus: props.patientStatus,
      Gender: props.gender,
      Birthdate: props.birthdate,
      Email: props.email,
      WirelessPhone: props.wirelessPhone,
      HmPhone: props.homePhone,
      Address: props.address,
      City: props.city,
      State: props.state,
      Zip: props.zip,
      PriProv: props.primaryProviderNum,
      ClinicNum: props.clinicNum,
    })
    requireAnyFilter(body, 'Provide at least one patient field to update.')
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/patients/${props.patNum}`, {
      method: 'PUT',
      body,
    })
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List Open Dental appointments by patient, date window, or change timestamp.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: false }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: false }),
    dateStart: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    dateEnd: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    dateTStamp: Property.ShortText({ displayName: 'Changed Since', description: 'Open Dental DateTStamp value.', required: false }),
    clinicNum: Property.Number({ displayName: 'Clinic Number', required: false }),
    operatoryNum: Property.Number({ displayName: 'Operatory Number', required: false }),
    appointmentStatus: Property.ShortText({ displayName: 'Appointment Status', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patNum?: number
      date?: string
      dateStart?: string
      dateEnd?: string
      dateTStamp?: string
      clinicNum?: number
      operatoryNum?: number
      appointmentStatus?: string
      limit?: number
      offset?: number
    }
    requireAnyFilter(
      { patNum: props.patNum, date: props.date, dateStart: props.dateStart, dateEnd: props.dateEnd, dateTStamp: props.dateTStamp },
      'Provide Patient Number, Date, Start/End Date, or Changed Since.',
    )
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/appointments', {
      query: {
        PatNum: props.patNum,
        date: props.date,
        dateStart: props.dateStart,
        dateEnd: props.dateEnd,
        DateTStamp: props.dateTStamp,
        ClinicNum: props.clinicNum,
        Op: props.operatoryNum,
        AptStatus: props.appointmentStatus,
        Limit: boundedLimit(props.limit),
        Offset: props.offset ?? 0,
      },
    })
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Get one Open Dental appointment by AptNum.',
  requireAuth: true,
  props: {
    aptNum: Property.Number({ displayName: 'Appointment Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { aptNum: number }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/appointments/${props.aptNum}`)
  },
})

const listAsapAppointmentsAction = createAction({
  name: 'list_asap_appointments',
  displayName: 'List ASAP Appointments',
  description: 'List Open Dental appointments marked as ASAP priority.',
  requireAuth: true,
  props: {
    clinicNum: Property.Number({ displayName: 'Clinic Number', required: false }),
    providerNum: Property.Number({ displayName: 'Provider Number', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      clinicNum?: number
      providerNum?: number
      limit?: number
      offset?: number
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/appointments/ASAP', {
      query: {
        ClinicNum: props.clinicNum,
        ProvNum: props.providerNum,
        Limit: boundedLimit(props.limit),
        Offset: props.offset ?? 0,
      },
    })
  },
})

const listAppointmentSlotsAction = createAction({
  name: 'list_appointment_slots',
  displayName: 'List Appointment Slots',
  description: 'Find Open Dental open schedule slots for future booking.',
  requireAuth: true,
  props: {
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD. Must be today or future.', required: false }),
    dateStart: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    dateEnd: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    lengthMinutes: Property.Number({ displayName: 'Minimum Length Minutes', required: false }),
    providerNum: Property.Number({ displayName: 'Provider Number', required: false }),
    operatoryNum: Property.Number({ displayName: 'Operatory Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      date?: string
      dateStart?: string
      dateEnd?: string
      lengthMinutes?: number
      providerNum?: number
      operatoryNum?: number
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/appointments/Slots', {
      query: {
        date: props.date,
        dateStart: props.dateStart,
        dateEnd: props.dateEnd,
        lengthMinutes: props.lengthMinutes,
        ProvNum: props.providerNum,
        OpNum: props.operatoryNum,
      },
    })
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a basic Open Dental appointment without clinical note content.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: true }),
    aptDateTime: Property.ShortText({ displayName: 'Appointment Date Time', description: 'Open Dental date-time value.', required: true }),
    providerNum: Property.Number({ displayName: 'Provider Number', required: true }),
    operatoryNum: Property.Number({ displayName: 'Operatory Number', required: true }),
    pattern: Property.ShortText({ displayName: 'Pattern', description: 'Open Dental appointment pattern.', required: false }),
    appointmentTypeNum: Property.Number({ displayName: 'Appointment Type Number', required: false }),
    clinicNum: Property.Number({ displayName: 'Clinic Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patNum: number
      aptDateTime: string
      providerNum: number
      operatoryNum: number
      pattern?: string
      appointmentTypeNum?: number
      clinicNum?: number
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/appointments', {
      method: 'POST',
      body: {
        PatNum: props.patNum,
        AptDateTime: props.aptDateTime,
        ProvNum: props.providerNum,
        Op: props.operatoryNum,
        Pattern: props.pattern,
        AppointmentTypeNum: props.appointmentTypeNum,
        ClinicNum: props.clinicNum,
      },
    })
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update documented Open Dental appointment scheduling fields.',
  requireAuth: true,
  props: {
    aptNum: Property.Number({ displayName: 'Appointment Number', required: true }),
    aptDateTime: Property.ShortText({ displayName: 'Appointment Date Time', description: 'Open Dental date-time value.', required: false }),
    providerNum: Property.Number({ displayName: 'Provider Number', required: false }),
    hygienistProviderNum: Property.Number({ displayName: 'Hygienist Provider Number', required: false }),
    operatoryNum: Property.Number({ displayName: 'Operatory Number', required: false }),
    pattern: Property.ShortText({ displayName: 'Pattern', description: 'Open Dental appointment pattern.', required: false }),
    confirmedDefNum: Property.Number({ displayName: 'Confirmed Definition Number', required: false }),
    appointmentTypeNum: Property.Number({ displayName: 'Appointment Type Number', required: false }),
    clinicNum: Property.Number({ displayName: 'Clinic Number', required: false }),
    appointmentStatus: Property.StaticDropdown({
      displayName: 'Appointment Status',
      required: false,
      options: { options: [
        { label: 'Scheduled', value: 'Scheduled' },
        { label: 'Complete', value: 'Complete' },
        { label: 'Unscheduled List', value: 'UnschedList' },
        { label: 'Broken', value: 'Broken' },
        { label: 'Planned', value: 'Planned' },
        { label: 'Patient Note', value: 'PtNote' },
        { label: 'Patient Note Completed', value: 'PtNoteCompleted' },
      ] },
    }),
    priority: Property.StaticDropdown({
      displayName: 'Priority',
      required: false,
      options: { options: [
        { label: 'Normal', value: 'Normal' },
        { label: 'ASAP', value: 'ASAP' },
      ] },
    }),
    assistantEmployeeNum: Property.Number({ displayName: 'Assistant Employee Number', required: false }),
    unscheduledStatusDefNum: Property.Number({ displayName: 'Unscheduled Status Definition Number', required: false }),
    isHygiene: Property.Checkbox({ displayName: 'Is Hygiene Appointment', required: false }),
    isNewPatient: Property.Checkbox({ displayName: 'Is New Patient', required: false }),
    dateTimeArrived: Property.ShortText({ displayName: 'Arrival Time', description: 'HH:mm:ss.', required: false }),
    dateTimeSeated: Property.ShortText({ displayName: 'Seated Time', description: 'HH:mm:ss.', required: false }),
    dateTimeDismissed: Property.ShortText({ displayName: 'Dismissed Time', description: 'HH:mm:ss.', required: false }),
    colorOverride: Property.ShortText({ displayName: 'Color Override', description: 'Comma-separated RGB values, or 0 to clear.', required: false }),
    note: Property.LongText({ displayName: 'Note', description: 'Overwrites the appointment note.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      aptNum: number
      aptDateTime?: string
      providerNum?: number
      hygienistProviderNum?: number
      operatoryNum?: number
      pattern?: string
      confirmedDefNum?: number
      appointmentTypeNum?: number
      clinicNum?: number
      appointmentStatus?: string
      priority?: string
      assistantEmployeeNum?: number
      unscheduledStatusDefNum?: number
      isHygiene?: boolean
      isNewPatient?: boolean
      dateTimeArrived?: string
      dateTimeSeated?: string
      dateTimeDismissed?: string
      colorOverride?: string
      note?: string
    }
    const body = cleanObject({
      AptDateTime: props.aptDateTime,
      ProvNum: props.providerNum,
      ProvHyg: props.hygienistProviderNum,
      Op: props.operatoryNum,
      Pattern: props.pattern,
      Confirmed: props.confirmedDefNum,
      AppointmentTypeNum: props.appointmentTypeNum,
      ClinicNum: props.clinicNum,
      AptStatus: props.appointmentStatus,
      Priority: props.priority,
      Assistant: props.assistantEmployeeNum,
      UnschedStatus: props.unscheduledStatusDefNum,
      IsHygiene: props.isHygiene,
      IsNewPatient: props.isNewPatient,
      DateTimeArrived: props.dateTimeArrived,
      DateTimeSeated: props.dateTimeSeated,
      DateTimeDismissed: props.dateTimeDismissed,
      colorOverride: props.colorOverride,
      Note: props.note,
    })
    requireAnyFilter(body, 'Provide at least one appointment field to update.')
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/appointments/${props.aptNum}`, {
      method: 'PUT',
      body,
    })
  },
})

const breakAppointmentAction = createAction({
  name: 'break_appointment',
  displayName: 'Break Appointment',
  description: 'Mark an Open Dental appointment as broken, optionally sending it to the unscheduled list.',
  requireAuth: true,
  props: {
    aptNum: Property.Number({ displayName: 'Appointment Number', required: true }),
    sendToUnscheduledList: Property.Checkbox({ displayName: 'Send To Unscheduled List', required: false, defaultValue: true }),
    breakType: Property.StaticDropdown({
      displayName: 'Break Type',
      description: 'Optional. Only use when the office has configured broken appointment procedures.',
      required: false,
      options: { options: [
        { label: 'Missed', value: 'Missed' },
        { label: 'Cancelled', value: 'Cancelled' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      aptNum: number
      sendToUnscheduledList?: boolean
      breakType?: string
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/appointments/${props.aptNum}/Break`, {
      method: 'PUT',
      body: {
        sendToUnscheduledList: props.sendToUnscheduledList ?? true,
        breakType: props.breakType,
      },
    })
  },
})

const appendAppointmentNoteAction = createAction({
  name: 'append_appointment_note',
  displayName: 'Append Appointment Note',
  description: 'Append a new line of text to an existing Open Dental appointment note.',
  requireAuth: true,
  props: {
    aptNum: Property.Number({ displayName: 'Appointment Number', required: true }),
    note: Property.LongText({ displayName: 'Note', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { aptNum: number; note: string }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/appointments/${props.aptNum}/Note`, {
      method: 'PUT',
      body: { Note: props.note },
    })
  },
})

const confirmAppointmentAction = createAction({
  name: 'confirm_appointment',
  displayName: 'Confirm Appointment',
  description: 'Update the Open Dental appointment confirmation status using a confirm value or definition number.',
  requireAuth: true,
  props: {
    aptNum: Property.Number({ displayName: 'Appointment Number', required: true }),
    confirmVal: Property.StaticDropdown({
      displayName: 'Confirm Value',
      required: false,
      options: { options: [
        { label: 'None', value: 'None' },
        { label: 'Sent', value: 'Sent' },
        { label: 'Confirmed', value: 'Confirmed' },
        { label: 'Not Accepted', value: 'Not Accepted' },
        { label: 'Failed', value: 'Failed' },
      ] },
    }),
    definitionNum: Property.Number({ displayName: 'Definition Number', description: 'Open Dental definition.DefNum where Category=2.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { aptNum: number; confirmVal?: string; definitionNum?: number }
    if (!props.confirmVal && props.definitionNum === undefined) {
      throw new Error('Provide Confirm Value or Definition Number.')
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/appointments/${props.aptNum}/Confirm`, {
      method: 'PUT',
      body: props.definitionNum === undefined ? { confirmVal: props.confirmVal } : { defNum: props.definitionNum },
    })
  },
})

const listProvidersAction = createAction({
  name: 'list_providers',
  displayName: 'List Providers',
  description: 'List Open Dental providers.',
  requireAuth: true,
  props: {},
  async run(context) {
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/providers')
  },
})

const listOperatoriesAction = createAction({
  name: 'list_operatories',
  displayName: 'List Operatories',
  description: 'List Open Dental operatories.',
  requireAuth: true,
  props: {},
  async run(context) {
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/operatories')
  },
})

const listAppointmentTypesAction = createAction({
  name: 'list_appointment_types',
  displayName: 'List Appointment Types',
  description: 'List Open Dental appointment types.',
  requireAuth: true,
  props: {},
  async run(context) {
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/appointmenttypes')
  },
})

const createCommlogAction = createAction({
  name: 'create_commlog',
  displayName: 'Create Communication Log',
  description: 'Create an Open Dental communication log entry for a patient.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: true }),
    note: Property.LongText({ displayName: 'Note', required: true }),
    commType: Property.ShortText({ displayName: 'Communication Type', description: 'Open Dental commType value, for example ApptRelated.', required: false }),
    commDateTime: Property.ShortText({ displayName: 'Communication Date Time', description: 'Open Dental date-time value.', required: false }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      options: { options: [
        { label: 'Phone', value: 'Phone' },
        { label: 'Text', value: 'Text' },
        { label: 'Email', value: 'Email' },
        { label: 'Mail', value: 'Mail' },
      ] },
    }),
    sentOrReceived: Property.StaticDropdown({
      displayName: 'Sent Or Received',
      required: false,
      defaultValue: 'Sent',
      options: { options: [
        { label: 'Sent', value: 'Sent' },
        { label: 'Received', value: 'Received' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patNum: number
      note: string
      commType?: string
      commDateTime?: string
      mode?: string
      sentOrReceived?: string
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/commlogs', {
      method: 'POST',
      body: {
        PatNum: props.patNum,
        Note: props.note,
        commType: props.commType,
        CommDateTime: props.commDateTime,
        Mode_: props.mode,
        SentOrReceived: props.sentOrReceived ?? 'Sent',
      },
    })
  },
})

const updateCommlogAction = createAction({
  name: 'update_commlog',
  displayName: 'Update Communication Log',
  description: 'Overwrite an Open Dental communication log note. Open Dental clears any existing signature.',
  requireAuth: true,
  props: {
    commlogNum: Property.Number({ displayName: 'Communication Log Number', required: true }),
    note: Property.LongText({ displayName: 'Note', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { commlogNum: number; note: string }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/commlogs/${props.commlogNum}`, {
      method: 'PUT',
      body: { Note: props.note },
    })
  },
})

const createRecallAction = createAction({
  name: 'create_recall',
  displayName: 'Create Recall',
  description: 'Create an Open Dental recall for a patient.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: true }),
    recallTypeNum: Property.Number({ displayName: 'Recall Type Number', required: true }),
    recallInterval: Property.ShortText({ displayName: 'Recall Interval', description: 'Example: 0y6m0w1d.', required: false }),
    recallStatus: Property.Number({ displayName: 'Recall Status Definition Number', required: false }),
    dateDue: Property.ShortText({ displayName: 'Date Due', description: 'YYYY-MM-DD.', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patNum: number
      recallTypeNum: number
      recallInterval?: string
      recallStatus?: number
      dateDue?: string
      note?: string
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/recalls', {
      method: 'POST',
      body: {
        PatNum: props.patNum,
        RecallTypeNum: props.recallTypeNum,
        RecallInterval: props.recallInterval,
        RecallStatus: props.recallStatus,
        DateDue: props.dateDue,
        Note: props.note,
      },
    })
  },
})

const updateRecallAction = createAction({
  name: 'update_recall',
  displayName: 'Update Recall',
  description: 'Update an Open Dental recall by RecallNum.',
  requireAuth: true,
  props: {
    recallNum: Property.Number({ displayName: 'Recall Number', required: true }),
    dateDue: Property.ShortText({ displayName: 'Date Due', description: 'YYYY-MM-DD.', required: false }),
    recallInterval: Property.ShortText({ displayName: 'Recall Interval', description: 'Example: 0y6m0w1d.', required: false }),
    recallStatus: Property.Number({ displayName: 'Recall Status Definition Number', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      recallNum: number
      dateDue?: string
      recallInterval?: string
      recallStatus?: number
      note?: string
    }
    const body = cleanObject({
      DateDue: props.dateDue,
      RecallInterval: props.recallInterval,
      RecallStatus: props.recallStatus,
      Note: props.note,
    })
    requireAnyFilter(body, 'Provide at least one recall field to update.')
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, `/recalls/${props.recallNum}`, {
      method: 'PUT',
      body,
    })
  },
})

const updateRecallStatusAction = createAction({
  name: 'update_recall_status',
  displayName: 'Update Recall Status',
  description: 'Update a patient recall status by patient and recall type.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: true }),
    recallType: Property.ShortText({ displayName: 'Recall Type', description: 'Example: Prophy or Perio.', required: true }),
    recallStatus: Property.Number({ displayName: 'Recall Status Definition Number', required: false }),
    commlogMode: Property.StaticDropdown({
      displayName: 'Communication Log Mode',
      required: false,
      options: { options: [
        { label: 'None', value: 'None' },
        { label: 'Phone', value: 'Phone' },
        { label: 'Email', value: 'Email' },
        { label: 'Text', value: 'Text' },
        { label: 'Phone and Text', value: 'PhoneAndText' },
      ] },
    }),
    commlogNote: Property.LongText({ displayName: 'Communication Log Note', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patNum: number
      recallType: string
      recallStatus?: number
      commlogMode?: string
      commlogNote?: string
    }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/recalls/Status', {
      method: 'PUT',
      body: {
        PatNum: props.patNum,
        recallType: props.recallType,
        RecallStatus: props.recallStatus,
        commlogMode: props.commlogMode,
        commlogNote: props.commlogNote,
      },
    })
  },
})

const switchRecallTypeAction = createAction({
  name: 'switch_recall_type',
  displayName: 'Switch Recall Type',
  description: 'Switch a patient recall between Prophy and Perio in Open Dental.',
  requireAuth: true,
  props: {
    patNum: Property.Number({ displayName: 'Patient Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { patNum: number }
    return openDentalRequest(context.auth as unknown as OpenDentalAuth, '/recalls/SwitchType', {
      method: 'PUT',
      body: { PatNum: props.patNum },
    })
  },
})

const databaseEventReceivedTrigger = createTrigger({
  name: 'database_event_received',
  displayName: 'Database Event Received',
  description: 'Receive Open Dental API subscription events for a selected scheduling or patient table.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    watchTable: Property.StaticDropdown({
      displayName: 'Watch Table',
      required: true,
      options: {
        options: [
          { label: 'Appointments', value: 'Appointment' },
          { label: 'Patients', value: 'Patient' },
          { label: 'Recalls', value: 'Recall' },
          { label: 'Communication Logs', value: 'Commlog' },
        ],
      },
    }),
    workstation: Property.ShortText({
      displayName: 'Workstation',
      description: 'Open Dental requires Workstation on current subscription APIs.',
      required: true,
    }),
    pollingSeconds: Property.Number({ displayName: 'Polling Seconds', required: false, defaultValue: 60 }),
    dateTimeStart: Property.ShortText({ displayName: 'Event Start Time', description: 'Optional Open Dental DateTimeStart value.', required: false }),
  },
  sampleData: {
    TableName: 'Appointment',
    FKey: 123,
    DateTimeEntry: '2026-01-01 12:00:00',
  },
  async onEnable(context) {
    const props = context.propsValue as unknown as {
      watchTable: string
      workstation: string
      pollingSeconds?: number
      dateTimeStart?: string
    }
    const result = await openDentalRequest(context.auth as unknown as OpenDentalAuth, '/subscriptions', {
      method: 'POST',
      body: {
        EndPointUrl: context.webhookUrl,
        Workstation: props.workstation,
        WatchTable: props.watchTable,
        PollingSeconds: props.pollingSeconds ?? 60,
        DateTimeStart: props.dateTimeStart,
      },
    })
    const subscriptionNum = result?.SubscriptionNum ?? result?.subscriptionNum ?? result?.id
    if (subscriptionNum !== undefined && subscriptionNum !== null) {
      await context.store.put('openDentalSubscriptionNum', String(subscriptionNum))
    }
  },
  async onDisable(context) {
    const subscriptionNum = await context.store.get('openDentalSubscriptionNum') as string | undefined
    if (subscriptionNum) {
      try {
        await openDentalRequest(context.auth as unknown as OpenDentalAuth, `/subscriptions/${subscriptionNum}`, { method: 'DELETE' })
      } catch {
        // Open Dental may already have removed the subscription; disable should still clear local state.
      }
    }
    await context.store.delete('openDentalSubscriptionNum')
  },
  async run(context) {
    return [context.payload.body]
  },
})

export const openDental = createPiece({
  displayName: 'Open Dental',
  description: 'Dental practice management API for patients, appointments, providers, and event subscriptions.',
  logoUrl: 'https://weavz.io/integrations/open-dental.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Open Dental API Keys',
    description: 'Use the Open Dental REST API Developer Key and Customer Key. The default base URL is the official remote API v1 endpoint.',
    required: true,
    props: {
      developerKey: PieceAuth.SecretText({ displayName: 'Developer Key', required: true }),
      customerKey: PieceAuth.SecretText({ displayName: 'Customer Key', required: true }),
      baseUrl: Property.ShortText({
        displayName: 'Base URL',
        description: 'Optional. Include /api/v1 when using a local or service endpoint.',
        required: false,
        defaultValue: DEFAULT_BASE_URL,
      }),
    },
  }),
  actions: [
    listPatientsAction,
    getPatientAction,
    createPatientAction,
    updatePatientAction,
    listAppointmentsAction,
    getAppointmentAction,
    listAsapAppointmentsAction,
    listAppointmentSlotsAction,
    createAppointmentAction,
    updateAppointmentAction,
    breakAppointmentAction,
    appendAppointmentNoteAction,
    confirmAppointmentAction,
    listProvidersAction,
    listOperatoriesAction,
    listAppointmentTypesAction,
    createCommlogAction,
    updateCommlogAction,
    createRecallAction,
    updateRecallAction,
    updateRecallStatusAction,
    switchRecallTypeAction,
  ],
  triggers: [databaseEventReceivedTrigger],
})
