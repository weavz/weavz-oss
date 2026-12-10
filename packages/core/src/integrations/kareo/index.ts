import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type KareoAuth = { customerKey: string; username: string; password: string }
type JsonObject = Record<string, unknown>

const BASE_URL = 'https://webservice.kareo.com/services/soap/2.1/KareoServices.svc'

function escapeXml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown, fieldName: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${fieldName} must be valid JSON.`)
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${fieldName} must be a JSON object.`)
}

function xmlElement(name: string, value: unknown): string {
  if (!hasValue(value)) return ''
  if (Array.isArray(value)) return value.map(item => xmlElement(name, item)).join('')
  if (value && typeof value === 'object') {
    return `<kar:${name}>${Object.entries(value as JsonObject).map(([key, entry]) => xmlElement(key, entry)).join('')}</kar:${name}>`
  }
  return `<kar:${name}>${escapeXml(value)}</kar:${name}>`
}

function xmlObject(value: JsonObject | undefined): string {
  return value ? Object.entries(value).map(([key, entry]) => xmlElement(key, entry)).join('') : ''
}

function resourceXml(resourceName: string, fields: JsonObject, extra?: JsonObject): string {
  return `<kar:${resourceName}>${xmlObject({ ...fields, ...(extra ?? {}) })}</kar:${resourceName}>`
}

function filterXml(filterName: string, fields: JsonObject): string {
  return `<kar:Fields><kar:${filterName}>${xmlObject(fields)}</kar:${filterName}></kar:Fields>`
}

function requireAnyFilter(fields: JsonObject, message: string) {
  if (!Object.values(fields).some(hasValue)) throw new Error(message)
}

function buildSoapEnvelope(auth: KareoAuth, action: string, params: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:kar="http://www.kareo.com/api/schemas/">
  <soap:Header/>
  <soap:Body>
    <kar:${action}>
      <kar:request>
        <kar:RequestHeader>
          <kar:CustomerKey>${escapeXml(auth.customerKey)}</kar:CustomerKey>
          <kar:User>${escapeXml(auth.username)}</kar:User>
          <kar:Password>${escapeXml(auth.password)}</kar:Password>
        </kar:RequestHeader>
        ${params}
      </kar:request>
    </kar:${action}>
  </soap:Body>
</soap:Envelope>`
}

async function kareoRequest(auth: KareoAuth, action: string, params: string) {
  const envelope = buildSoapEnvelope(auth, action, params)
  const response = await fetch(BASE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: `http://www.kareo.com/api/schemas/${action}`,
    },
    body: envelope,
  })
  const xml = await response.text()
  if (!response.ok) {
    throw new Error(`Tebra/Kareo API error (${response.status}): ${xml || response.statusText}`)
  }
  return { xml }
}

const listPatientsAction = createAction({
  name: 'list_patients',
  displayName: 'List Patients',
  description: 'Search Tebra/Kareo patients with explicit identity or changed-date filters.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    patientId: Property.ShortText({ displayName: 'Patient ID', required: false }),
    patientExternalId: Property.ShortText({ displayName: 'Patient External ID', required: false }),
    practiceName: Property.ShortText({ displayName: 'Practice Name', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'Optional changed-since date/time supported by the Tebra SOAP API.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      firstName?: string
      lastName?: string
      patientId?: string
      patientExternalId?: string
      practiceName?: string
      updatedSince?: string
    }
    const filters = {
      FirstName: props.firstName,
      LastName: props.lastName,
      PatientID: props.patientId,
      PatientExternalID: props.patientExternalId,
      PracticeName: props.practiceName,
      LastModifiedDate: props.updatedSince,
    }
    requireAnyFilter(filters, 'Provide at least one patient filter.')
    return kareoRequest(context.auth as unknown as KareoAuth, 'GetPatients', filterXml('PatientFieldFilter', filters))
  },
})

const getPatientAction = createAction({
  name: 'get_patient',
  displayName: 'Get Patient',
  description: 'Get one Tebra/Kareo patient by patient ID or external ID.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: false }),
    patientExternalId: Property.ShortText({ displayName: 'Patient External ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { patientId?: string; patientExternalId?: string }
    requireAnyFilter(props as JsonObject, 'Provide Patient ID or Patient External ID.')
    return kareoRequest(context.auth as unknown as KareoAuth, 'GetPatient', `<kar:Filter>${xmlObject({
      PatientID: props.patientId,
      PatientExternalID: props.patientExternalId,
    })}</kar:Filter>`)
  },
})

const createPatientAction = createAction({
  name: 'create_patient',
  displayName: 'Create Patient',
  description: 'Create a Tebra/Kareo patient with demographics and optional official Patient fields.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    practiceName: Property.ShortText({ displayName: 'Practice Name', required: true }),
    dateOfBirth: Property.ShortText({ displayName: 'Date of Birth', description: 'YYYY-MM-DD or provider-supported date format.', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
    patientExternalId: Property.ShortText({ displayName: 'Patient External ID', required: false }),
    additionalPatientFields: Property.Json({ displayName: 'Additional Patient Fields', description: 'Optional official Patient fields from Tebra SOAP docs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      firstName: string
      lastName: string
      practiceName: string
      dateOfBirth?: string
      email?: string
      mobilePhone?: string
      patientExternalId?: string
      additionalPatientFields?: unknown
    }
    return kareoRequest(context.auth as unknown as KareoAuth, 'CreatePatient', resourceXml('Patient', {
      FirstName: props.firstName,
      LastName: props.lastName,
      PracticeName: props.practiceName,
      DOB: props.dateOfBirth,
      EmailAddress: props.email,
      MobilePhone: props.mobilePhone,
      PatientExternalID: props.patientExternalId,
    }, objectValue(props.additionalPatientFields, 'Additional Patient Fields')))
  },
})

const updatePatientAction = createAction({
  name: 'update_patient',
  displayName: 'Update Patient',
  description: 'Update Tebra/Kareo patient demographics or other official Patient fields.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    mobilePhone: Property.ShortText({ displayName: 'Mobile Phone', required: false }),
    patientExternalId: Property.ShortText({ displayName: 'Patient External ID', required: false }),
    additionalPatientFields: Property.Json({ displayName: 'Additional Patient Fields', description: 'Optional official Patient fields from Tebra SOAP docs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patientId: string
      firstName?: string
      lastName?: string
      email?: string
      mobilePhone?: string
      patientExternalId?: string
      additionalPatientFields?: unknown
    }
    return kareoRequest(context.auth as unknown as KareoAuth, 'UpdatePatient', resourceXml('Patient', {
      PatientID: props.patientId,
      FirstName: props.firstName,
      LastName: props.lastName,
      EmailAddress: props.email,
      MobilePhone: props.mobilePhone,
      PatientExternalID: props.patientExternalId,
    }, objectValue(props.additionalPatientFields, 'Additional Patient Fields')))
  },
})

const listAppointmentsAction = createAction({
  name: 'list_appointments',
  displayName: 'List Appointments',
  description: 'List Tebra/Kareo appointments by date, patient, provider, practice, or changed-date filters.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    patientId: Property.ShortText({ displayName: 'Patient ID', required: false }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: false }),
    practiceName: Property.ShortText({ displayName: 'Practice Name', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      startDate?: string
      endDate?: string
      patientId?: string
      providerId?: string
      practiceName?: string
      updatedSince?: string
    }
    const filters = {
      StartDate: props.startDate,
      EndDate: props.endDate,
      PatientID: props.patientId,
      ProviderID: props.providerId,
      PracticeName: props.practiceName,
      LastModifiedDate: props.updatedSince,
    }
    requireAnyFilter(filters, 'Provide at least one appointment filter.')
    return kareoRequest(context.auth as unknown as KareoAuth, 'GetAppointments', filterXml('AppointmentFieldFilter', filters))
  },
})

const getAppointmentAction = createAction({
  name: 'get_appointment',
  displayName: 'Get Appointment',
  description: 'Get one Tebra/Kareo appointment by appointment ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string }
    return kareoRequest(context.auth as unknown as KareoAuth, 'GetAppointment', `<kar:Filter>${xmlElement('AppointmentID', props.appointmentId)}</kar:Filter>`)
  },
})

const createAppointmentAction = createAction({
  name: 'create_appointment',
  displayName: 'Create Appointment',
  description: 'Create a Tebra/Kareo appointment.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: true }),
    practiceName: Property.ShortText({ displayName: 'Practice Name', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date/Time', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date/Time', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    additionalAppointmentFields: Property.Json({ displayName: 'Additional Appointment Fields', description: 'Optional official Appointment fields from Tebra SOAP docs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patientId: string
      providerId: string
      practiceName: string
      startDate: string
      endDate: string
      reason?: string
      notes?: string
      additionalAppointmentFields?: unknown
    }
    return kareoRequest(context.auth as unknown as KareoAuth, 'CreateAppointment', resourceXml('Appointment', {
      PatientID: props.patientId,
      ProviderID: props.providerId,
      PracticeName: props.practiceName,
      StartDate: props.startDate,
      EndDate: props.endDate,
      Reason: props.reason,
      Notes: props.notes,
    }, objectValue(props.additionalAppointmentFields, 'Additional Appointment Fields')))
  },
})

const updateAppointmentAction = createAction({
  name: 'update_appointment',
  displayName: 'Update Appointment',
  description: 'Update a Tebra/Kareo appointment.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
    patientId: Property.ShortText({ displayName: 'Patient ID', required: false }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date/Time', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date/Time', required: false }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    additionalAppointmentFields: Property.Json({ displayName: 'Additional Appointment Fields', description: 'Optional official Appointment fields from Tebra SOAP docs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      appointmentId: string
      patientId?: string
      providerId?: string
      startDate?: string
      endDate?: string
      reason?: string
      notes?: string
      additionalAppointmentFields?: unknown
    }
    return kareoRequest(context.auth as unknown as KareoAuth, 'UpdateAppointment', resourceXml('Appointment', {
      AppointmentID: props.appointmentId,
      PatientID: props.patientId,
      ProviderID: props.providerId,
      StartDate: props.startDate,
      EndDate: props.endDate,
      Reason: props.reason,
      Notes: props.notes,
    }, objectValue(props.additionalAppointmentFields, 'Additional Appointment Fields')))
  },
})

const deleteAppointmentAction = createAction({
  name: 'delete_appointment',
  displayName: 'Delete Appointment',
  description: 'Delete a Tebra/Kareo appointment by appointment ID.',
  requireAuth: true,
  props: {
    appointmentId: Property.ShortText({ displayName: 'Appointment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appointmentId: string }
    return kareoRequest(context.auth as unknown as KareoAuth, 'DeleteAppointment', `<kar:Appointment>${xmlElement('AppointmentID', props.appointmentId)}</kar:Appointment>`)
  },
})

const createEncounterAction = createAction({
  name: 'create_encounter',
  displayName: 'Create Encounter',
  description: 'Create a Tebra/Kareo encounter using official Encounter fields.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: true }),
    practiceName: Property.ShortText({ displayName: 'Practice Name', required: true }),
    encounterFields: Property.Json({ displayName: 'Encounter Fields', description: 'Official Encounter fields from Tebra SOAP docs, such as provider, service date, diagnosis, and procedure data.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { patientId: string; practiceName: string; encounterFields: unknown }
    return kareoRequest(context.auth as unknown as KareoAuth, 'CreateEncounter', resourceXml('Encounter', {
      PatientID: props.patientId,
      PracticeName: props.practiceName,
    }, objectValue(props.encounterFields, 'Encounter Fields')))
  },
})

const createPaymentAction = createAction({
  name: 'create_payment',
  displayName: 'Create Payment',
  description: 'Create a Tebra/Kareo payment using official Payment fields.',
  requireAuth: true,
  props: {
    patientId: Property.ShortText({ displayName: 'Patient ID', required: false }),
    practiceName: Property.ShortText({ displayName: 'Practice Name', required: true }),
    amount: Property.ShortText({ displayName: 'Amount', required: true }),
    paymentDate: Property.ShortText({ displayName: 'Payment Date', required: true }),
    paymentFields: Property.Json({ displayName: 'Payment Fields', description: 'Optional official Payment fields from Tebra SOAP docs.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      patientId?: string
      practiceName: string
      amount: string
      paymentDate: string
      paymentFields?: unknown
    }
    return kareoRequest(context.auth as unknown as KareoAuth, 'CreatePayment', resourceXml('Payment', {
      PatientID: props.patientId,
      PracticeName: props.practiceName,
      Amount: props.amount,
      PaymentDate: props.paymentDate,
    }, objectValue(props.paymentFields, 'Payment Fields')))
  },
})

const appointmentChangedTrigger = createTrigger({
  name: 'appointment_changed',
  displayName: 'Appointment Changed',
  description: 'Poll Tebra/Kareo appointments by changed-date filters. Tebra documents polling because it does not push webhook events.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    practiceName: Property.ShortText({ displayName: 'Practice Name', required: true }),
    providerId: Property.ShortText({ displayName: 'Provider ID', required: false }),
  },
  sampleData: {
    xml: '<Appointments><AppointmentData><AppointmentID>12345</AppointmentID><StartDate>2026-01-15T10:00:00</StartDate></AppointmentData></Appointments>',
  },
  async onEnable(context) {
    await context.store.put('kareoAppointmentLastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('kareoAppointmentLastPoll')
  },
  async run(context) {
    const props = context.propsValue as unknown as { practiceName: string; providerId?: string }
    const since = (await context.store.get('kareoAppointmentLastPoll') as string | undefined) ?? new Date(0).toISOString()
    const result = await kareoRequest(context.auth as unknown as KareoAuth, 'GetAppointments', filterXml('AppointmentFieldFilter', {
      PracticeName: props.practiceName,
      ProviderID: props.providerId,
      LastModifiedDate: since,
    }))
    await context.store.put('kareoAppointmentLastPoll', new Date().toISOString())
    return [{ ...result, _triggerEvent: 'tebra-kareo-appointment-changed' }]
  },
})

export const kareo = createPiece({
  displayName: 'Tebra / Kareo',
  description: 'Tebra SOAP API for Kareo practice management patients, appointments, encounters, and payments.',
  logoUrl: 'https://weavz.io/integrations/kareo.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Tebra SOAP API Credentials',
    description: 'Customer key plus Tebra/Kareo username and password for the SOAP API.',
    required: true,
    props: {
      customerKey: PieceAuth.SecretText({
        displayName: 'Customer Key',
        description: 'Generated by a Tebra system administrator.',
        required: true,
      }),
      username: Property.ShortText({
        displayName: 'Username',
        required: true,
      }),
      password: PieceAuth.SecretText({
        displayName: 'Password',
        required: true,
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
    createAppointmentAction,
    updateAppointmentAction,
    deleteAppointmentAction,
    createEncounterAction,
    createPaymentAction,
  ],
  triggers: [appointmentChangedTrigger],
})
