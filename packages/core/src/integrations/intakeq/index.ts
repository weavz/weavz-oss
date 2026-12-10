import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://intakeq.com/api/v1'

function appendQuery(url: string, query?: Record<string, QueryValue>): string {
  if (!query) return url
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const queryString = params.toString()
  return queryString ? `${url}?${queryString}` : url
}

function cleanObject(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== ''),
  )
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function toDateString(date = new Date()): string {
  return date.toISOString().slice(0, 10)
}

async function intakeqRequest(
  token: string,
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
      'X-Auth-Key': token,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(cleanObject(options.body)) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) {
    throw new Error(`IntakeQ API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

async function intakeqDownload(token: string, path: string) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'GET',
    headers: {
      'X-Auth-Key': token,
      Accept: '*/*',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`IntakeQ download error (${response.status}): ${error || response.statusText}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  return {
    contentType: response.headers.get('content-type') || 'application/octet-stream',
    contentLength: response.headers.get('content-length'),
    fileBase64: bytesToBase64(bytes),
  }
}

function summaryQuery(props: {
  client?: string
  startDate?: string
  endDate?: string
  page?: number
  all?: boolean
  clientId?: string
  externalClientId?: string
  updatedSince?: string
  deletedOnly?: boolean
}): Record<string, QueryValue> {
  return {
    client: props.client,
    startDate: props.startDate,
    endDate: props.endDate,
    page: Math.max(1, Number(props.page ?? 1)),
    all: props.all || undefined,
    clientId: props.clientId,
    externalClientId: props.externalClientId,
    updatedSince: props.updatedSince,
    deletedOnly: props.deletedOnly || undefined,
  }
}

function arrayResult(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const result = objectValue(value)
  if (Array.isArray(result?.Items)) return result.Items.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  if (Array.isArray(result?.Data)) return result.Data.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  return []
}

function itemKey(item: Record<string, unknown>): string {
  const id = item.Id ?? item.id ?? item.IntakeId ?? item.intakeId ?? item.FormId ?? item.formId
  return id === undefined || id === null ? JSON.stringify(item).slice(0, 200) : String(id)
}

function itemSignature(item: Record<string, unknown>): string {
  return JSON.stringify(item)
}

const getClientAction = createAction({
  name: 'get_client',
  displayName: 'Get Client',
  description: 'Get an IntakeQ client by ID.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId: string }
    return intakeqRequest(context.auth as unknown as string, `/clients/${props.clientId}`)
  },
})

const queryClientsAction = createAction({
  name: 'query_clients',
  displayName: 'Query Clients',
  description: 'Query IntakeQ clients by search, dates, external ID, or deleted status.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', description: 'Name, email, or numeric client ID.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    includeProfile: Property.Checkbox({ displayName: 'Include Profile', required: false, defaultValue: false }),
    dateCreatedStart: Property.ShortText({ displayName: 'Date Created Start', description: 'YYYY-MM-DD.', required: false }),
    dateCreatedEnd: Property.ShortText({ displayName: 'Date Created End', description: 'YYYY-MM-DD.', required: false }),
    dateUpdatedStart: Property.ShortText({ displayName: 'Date Updated Start', description: 'YYYY-MM-DD.', required: false }),
    dateUpdatedEnd: Property.ShortText({ displayName: 'Date Updated End', description: 'YYYY-MM-DD.', required: false }),
    externalClientId: Property.ShortText({ displayName: 'External Client ID', required: false }),
    deletedOnly: Property.Checkbox({ displayName: 'Deleted Only', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      search?: string
      page?: number
      includeProfile?: boolean
      dateCreatedStart?: string
      dateCreatedEnd?: string
      dateUpdatedStart?: string
      dateUpdatedEnd?: string
      externalClientId?: string
      deletedOnly?: boolean
    }
    return intakeqRequest(context.auth as unknown as string, '/clients', {
      query: {
        search: props.search,
        page: Math.max(1, Number(props.page ?? 1)),
        includeProfile: props.includeProfile || undefined,
        dateCreatedStart: props.dateCreatedStart,
        dateCreatedEnd: props.dateCreatedEnd,
        dateUpdatedStart: props.dateUpdatedStart,
        dateUpdatedEnd: props.dateUpdatedEnd,
        externalClientId: props.externalClientId,
        deletedOnly: props.deletedOnly || undefined,
      },
    })
  },
})

const createClientAction = createAction({
  name: 'create_client',
  displayName: 'Create Client',
  description: 'Create a minimal IntakeQ client.',
  requireAuth: true,
  props: {
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    externalClientId: Property.ShortText({ displayName: 'External Client ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      firstName: string
      lastName: string
      email: string
      phone?: string
      externalClientId?: string
    }
    return intakeqRequest(context.auth as unknown as string, '/clients', {
      method: 'POST',
      body: {
        FirstName: props.firstName,
        LastName: props.lastName,
        Email: props.email,
        Phone: props.phone,
        ExternalClientId: props.externalClientId,
      },
    })
  },
})

const saveClientAction = createAction({
  name: 'save_client',
  displayName: 'Save Client',
  description: 'Create or update an IntakeQ client. Provide Client ID to update an existing client.',
  requireAuth: true,
  props: {
    clientId: Property.Number({ displayName: 'Client ID', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: true }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    dateOfBirthUnixMs: Property.Number({ displayName: 'Date Of Birth Unix Milliseconds', required: false }),
    gender: Property.ShortText({ displayName: 'Gender', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    practitionerId: Property.ShortText({ displayName: 'Practitioner ID', required: false }),
    externalClientId: Property.ShortText({ displayName: 'External Client ID', required: false }),
    streetAddress: Property.ShortText({ displayName: 'Street Address', required: false }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    stateShort: Property.ShortText({ displayName: 'State Short', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: false }),
    postalCode: Property.ShortText({ displayName: 'Postal Code', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      clientId?: number
      firstName: string
      lastName: string
      email?: string
      phone?: string
      dateOfBirthUnixMs?: number
      gender?: string
      archived?: boolean
      practitionerId?: string
      externalClientId?: string
      streetAddress?: string
      city?: string
      stateShort?: string
      country?: string
      postalCode?: string
    }
    return intakeqRequest(context.auth as unknown as string, '/clients', {
      method: 'POST',
      body: {
        ClientId: props.clientId,
        FirstName: props.firstName,
        LastName: props.lastName,
        Name: `${props.firstName} ${props.lastName}`.trim(),
        Email: props.email,
        Phone: props.phone,
        DateOfBirth: props.dateOfBirthUnixMs,
        Gender: props.gender,
        Archived: props.archived,
        PractitionerId: props.practitionerId,
        ExternalClientId: props.externalClientId,
        StreetAddress: props.streetAddress,
        City: props.city,
        StateShort: props.stateShort,
        Country: props.country,
        PostalCode: props.postalCode,
      },
    })
  },
})

const addClientTagAction = createAction({
  name: 'add_client_tag',
  displayName: 'Add Client Tag',
  description: 'Add a tag to an IntakeQ client, creating the tag if needed.',
  requireAuth: true,
  props: {
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
    tag: Property.ShortText({ displayName: 'Tag', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId: number; tag: string }
    return intakeqRequest(context.auth as unknown as string, '/clientTags', {
      method: 'POST',
      body: { ClientId: props.clientId, Tag: props.tag },
    })
  },
})

const removeClientTagAction = createAction({
  name: 'remove_client_tag',
  displayName: 'Remove Client Tag',
  description: 'Remove a tag from an IntakeQ client.',
  requireAuth: true,
  props: {
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
    tag: Property.ShortText({ displayName: 'Tag', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId: number; tag: string }
    return intakeqRequest(context.auth as unknown as string, '/clientTags', {
      method: 'DELETE',
      query: { clientId: props.clientId, tag: props.tag },
    })
  },
})

const getClientDiagnosesAction = createAction({
  name: 'get_client_diagnoses',
  displayName: 'Get Client Diagnoses',
  description: 'List diagnoses for an IntakeQ client.',
  requireAuth: true,
  props: {
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId: number }
    return intakeqRequest(context.auth as unknown as string, `/client/${props.clientId}/diagnoses`)
  },
})

const getSubmissionsAction = createAction({
  name: 'get_submissions',
  displayName: 'Get Intake Summaries',
  description: 'Query IntakeQ intake form summaries. This does not fetch full intake form contents.',
  requireAuth: true,
  props: {
    client: Property.ShortText({ displayName: 'Client Search', description: 'Name or email partial match.', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    externalClientId: Property.ShortText({ displayName: 'External Client ID', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'YYYY-MM-DD.', required: false }),
    deletedOnly: Property.Checkbox({ displayName: 'Deleted Only', required: false, defaultValue: false }),
    all: Property.Checkbox({ displayName: 'Include All Statuses', required: false, defaultValue: false }),
    page: Property.Number({ displayName: 'Page', description: 'IntakeQ returns at most 100 records per page.', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      client?: string
      clientId?: string
      externalClientId?: string
      startDate?: string
      endDate?: string
      updatedSince?: string
      deletedOnly?: boolean
      all?: boolean
      page?: number
    }
    return intakeqRequest(context.auth as unknown as string, '/intakes/summary', { query: summaryQuery(props) })
  },
})

const getFullIntakeAction = createAction({
  name: 'get_full_intake',
  displayName: 'Get Full Intake',
  description: 'Get a full IntakeQ intake form JSON payload by intake ID.',
  requireAuth: true,
  props: {
    intakeId: Property.ShortText({ displayName: 'Intake ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { intakeId: string }
    return intakeqRequest(context.auth as unknown as string, `/intakes/${props.intakeId}`)
  },
})

const downloadIntakePdfAction = createAction({
  name: 'download_intake_pdf',
  displayName: 'Download Intake PDF',
  description: 'Download a complete IntakeQ intake package PDF as base64.',
  requireAuth: true,
  props: {
    intakeId: Property.ShortText({ displayName: 'Intake ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { intakeId: string }
    return intakeqDownload(context.auth as unknown as string, `/intakes/${props.intakeId}/pdf`)
  },
})

const downloadConsentPdfAction = createAction({
  name: 'download_consent_pdf',
  displayName: 'Download Consent PDF',
  description: 'Download an IntakeQ consent form PDF as base64.',
  requireAuth: true,
  props: {
    intakeId: Property.ShortText({ displayName: 'Intake ID', required: true }),
    consentFormId: Property.ShortText({ displayName: 'Consent Form ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { intakeId: string; consentFormId: string }
    return intakeqDownload(context.auth as unknown as string, `/intakes/${props.intakeId}/consent/${props.consentFormId}/pdf`)
  },
})

const sendQuestionnaireAction = createAction({
  name: 'send_questionnaire',
  displayName: 'Send Questionnaire',
  description: 'Send an IntakeQ intake package by email or SMS.',
  requireAuth: true,
  props: {
    questionnaireId: Property.ShortText({ displayName: 'Questionnaire ID', required: true }),
    clientId: Property.Number({ displayName: 'Client ID', required: false }),
    clientName: Property.ShortText({ displayName: 'Client Name', required: false }),
    clientEmail: Property.ShortText({ displayName: 'Client Email', required: false }),
    clientPhone: Property.ShortText({ displayName: 'Client Phone', description: 'Use with empty Client Email to send by SMS.', required: false }),
    practitionerId: Property.ShortText({ displayName: 'Practitioner ID', required: false }),
    externalClientId: Property.ShortText({ displayName: 'External Client ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      questionnaireId: string
      clientId?: number
      clientName?: string
      clientEmail?: string
      clientPhone?: string
      practitionerId?: string
      externalClientId?: string
    }
    if (!props.clientId && !props.externalClientId && !props.clientName) {
      throw new Error('Provide Client ID, External Client ID, or Client Name.')
    }
    if (!props.clientId && !props.externalClientId && !props.clientEmail && !props.clientPhone) {
      throw new Error('Provide Client Email or Client Phone when not using Client ID or External Client ID.')
    }
    return intakeqRequest(context.auth as unknown as string, '/intakes/send', {
      method: 'POST',
      body: {
        QuestionnaireId: props.questionnaireId,
        ClientId: props.clientId,
        ClientName: props.clientName,
        ClientEmail: props.clientEmail,
        ClientPhone: props.clientPhone,
        PractitionerId: props.practitionerId,
        ExternalClientId: props.externalClientId,
      },
    })
  },
})

const resendQuestionnaireAction = createAction({
  name: 'resend_questionnaire',
  displayName: 'Resend Questionnaire',
  description: 'Resend an existing IntakeQ intake package by the original or selected delivery method.',
  requireAuth: true,
  props: {
    intakeId: Property.ShortText({ displayName: 'Intake ID', required: true }),
    deliveryMethod: Property.StaticDropdown({
      displayName: 'Delivery Method',
      required: false,
      options: { options: [
        { label: 'Reuse Previous Method', value: '' },
        { label: 'Email', value: 'email' },
        { label: 'SMS', value: 'sms' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { intakeId: string; deliveryMethod?: string }
    return intakeqRequest(context.auth as unknown as string, '/intakes/resend', {
      method: 'POST',
      body: {
        IntakeId: props.intakeId,
        DeliveryMethod: props.deliveryMethod || undefined,
      },
    })
  },
})

const getAppointmentsAction = createAction({
  name: 'get_appointments',
  displayName: 'Get Appointments',
  description: 'List IntakeQ appointments with optional date and status filters.',
  requireAuth: true,
  props: {
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Confirmed', value: 'Confirmed' },
        { label: 'Pending', value: 'Pending' },
        { label: 'Cancelled', value: 'Cancelled' },
      ] },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { startDate?: string; endDate?: string; status?: string; page?: number }
    return intakeqRequest(context.auth as unknown as string, '/appointments', {
      query: {
        startDate: props.startDate,
        endDate: props.endDate,
        status: props.status,
        page: props.page ?? 1,
      },
    })
  },
})

const getInvoicesAction = createAction({
  name: 'get_invoices',
  displayName: 'Get Invoices',
  description: 'List IntakeQ invoices with optional client and status filters.',
  requireAuth: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [
        { label: 'Paid', value: 'Paid' },
        { label: 'Unpaid', value: 'Unpaid' },
        { label: 'Overdue', value: 'Overdue' },
      ] },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId?: string; status?: string; page?: number }
    return intakeqRequest(context.auth as unknown as string, '/invoices', {
      query: {
        clientId: props.clientId,
        status: props.status,
        page: props.page ?? 1,
      },
    })
  },
})

const listFoldersAction = createAction({
  name: 'list_folders',
  displayName: 'List Folders',
  description: 'List IntakeQ file folders.',
  requireAuth: true,
  props: {},
  async run(context) {
    return intakeqRequest(context.auth as unknown as string, '/folders')
  },
})

const listFilesAction = createAction({
  name: 'list_files',
  displayName: 'List Client Files',
  description: 'List files attached to an IntakeQ client.',
  requireAuth: true,
  props: {
    clientId: Property.Number({ displayName: 'Client ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { clientId: number }
    return intakeqRequest(context.auth as unknown as string, '/files', { query: { clientId: props.clientId } })
  },
})

const downloadFileAction = createAction({
  name: 'download_file',
  displayName: 'Download File',
  description: 'Download an IntakeQ file as base64.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileId: string }
    return intakeqDownload(context.auth as unknown as string, `/files/${props.fileId}`)
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete an IntakeQ file by ID.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { fileId: string }
    return intakeqRequest(context.auth as unknown as string, `/files/${props.fileId}`, { method: 'DELETE' })
  },
})

const listPractitionersAction = createAction({
  name: 'list_practitioners',
  displayName: 'List Practitioners',
  description: 'List IntakeQ practitioners for the account.',
  requireAuth: true,
  props: {},
  async run(context) {
    return intakeqRequest(context.auth as unknown as string, '/practitioners')
  },
})

const intakeSubmittedTrigger = createTrigger({
  name: 'intake_submitted',
  displayName: 'Intake Submitted',
  description: 'Receive IntakeQ submission webhooks configured in the IntakeQ account.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { Id: '123', ClientName: 'Jane Smith', Status: 'Submitted' },
  async onEnable(context) {
    await context.store.put('intakeqWebhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('intakeqWebhookUrl')
  },
  async run(context) {
    const body = objectValue(context.payload.body) ?? { body: context.payload.body }
    return [{ ...body, _intakeq_manual_webhook: true }]
  },
})

const newOrUpdatedIntakeSummaryTrigger = createTrigger({
  name: 'new_or_updated_intake_summary',
  displayName: 'New or Updated Intake Summary',
  description: 'Poll IntakeQ intake summaries using the updatedSince summary filter.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    client: Property.ShortText({ displayName: 'Client Search', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID', required: false }),
    externalClientId: Property.ShortText({ displayName: 'External Client ID', required: false }),
    updatedSince: Property.ShortText({ displayName: 'Initial Updated Since', description: 'YYYY-MM-DD. Defaults to today on enable.', required: false }),
    all: Property.Checkbox({ displayName: 'Include All Statuses', required: false, defaultValue: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  sampleData: { Id: '123', ClientName: 'Jane Smith', Status: 'Submitted', DateSubmitted: '2026-01-01' },
  async onEnable(context) {
    const props = context.propsValue as unknown as {
      client?: string
      clientId?: string
      externalClientId?: string
      updatedSince?: string
      all?: boolean
      page?: number
    }
    const since = props.updatedSince || toDateString()
    const result = await intakeqRequest(context.auth as unknown as string, '/intakes/summary', {
      query: summaryQuery({ ...props, updatedSince: since }),
    })
    const signatures: Record<string, string> = {}
    for (const item of arrayResult(result)) signatures[itemKey(item)] = itemSignature(item)
    await context.store.put('intakeqSummarySignatures', signatures)
    await context.store.put('intakeqSummarySinceDate', since)
  },
  async onDisable(context) {
    await context.store.delete('intakeqSummarySignatures')
    await context.store.delete('intakeqSummarySinceDate')
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      client?: string
      clientId?: string
      externalClientId?: string
      updatedSince?: string
      all?: boolean
      page?: number
    }
    const storedSince = await context.store.get('intakeqSummarySinceDate') as string | undefined
    const since = props.updatedSince || storedSince || toDateString()
    const previous = (await context.store.get('intakeqSummarySignatures') as Record<string, string> | undefined) ?? {}
    const result = await intakeqRequest(context.auth as unknown as string, '/intakes/summary', {
      query: summaryQuery({ ...props, updatedSince: since }),
    })
    const next: Record<string, string> = {}
    const changed: Record<string, unknown>[] = []
    for (const item of arrayResult(result)) {
      const key = itemKey(item)
      const signature = itemSignature(item)
      next[key] = signature
      if (previous[key] !== signature) changed.push({ ...item, _triggerEvent: 'intakeq-summary-updated' })
    }
    await context.store.put('intakeqSummarySignatures', next)
    await context.store.put('intakeqSummarySinceDate', toDateString())
    return changed
  },
})

export const intakeq = createPiece({
  displayName: 'IntakeQ',
  description: 'Online intake forms and practice management for health practitioners.',
  logoUrl: 'https://weavz.io/integrations/intakeq.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your IntakeQ API key sent with the X-Auth-Key header.',
    required: true,
  }),
  actions: [
    queryClientsAction,
    getClientAction,
    createClientAction,
    saveClientAction,
    addClientTagAction,
    removeClientTagAction,
    getClientDiagnosesAction,
    getSubmissionsAction,
    getFullIntakeAction,
    downloadIntakePdfAction,
    downloadConsentPdfAction,
    sendQuestionnaireAction,
    resendQuestionnaireAction,
    getAppointmentsAction,
    getInvoicesAction,
    listFoldersAction,
    listFilesAction,
    downloadFileAction,
    deleteFileAction,
    listPractitionersAction,
  ],
  triggers: [intakeSubmittedTrigger, newOrUpdatedIntakeSummaryTrigger],
})
