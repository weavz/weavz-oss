import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://platform.ringcentral.com/restapi/v1.0'

type JsonObject = Record<string, unknown>
type PollingStore = {
  get<T = unknown>(key: string): Promise<T | null>
  put<T = unknown>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
}

function accessToken(auth: unknown) {
  return (auth as { access_token: string }).access_token
}

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function toQuery(params: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

function stripRecordingFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripRecordingFields)
  const object = objectValue(value)
  if (!object) return value
  const stripped: JsonObject = {}
  for (const [key, item] of Object.entries(object)) {
    if (key === 'recording' || key === 'recordings' || key === 'contentUri') continue
    stripped[key] = stripRecordingFields(item)
  }
  return stripped
}

async function ringcentralRequest(accessTokenValue: string, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessTokenValue}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`RingCentral API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return {}
  return response.json()
}

function callLogRecords(data: unknown) {
  const records = objectValue(data)?.records
  return Array.isArray(records) ? records.filter((record): record is JsonObject => Boolean(objectValue(record))) : []
}

async function pollChanges(
  store: PollingStore,
  storeKey: string,
  records: JsonObject[],
  idValue: (record: JsonObject, fallback: string) => string,
  stateValue: (record: JsonObject) => string,
  dedupePrefix: string,
) {
  const previous = objectValue(await store.get(storeKey)) ?? {}
  const next: Record<string, string> = {}
  const events: JsonObject[] = []
  records.forEach((record, index) => {
    const id = idValue(record, String(index))
    const version = stateValue(record)
    next[id] = version
    if (previous[id] && previous[id] !== version) {
      events.push({ ...record, _change_type: 'updated', _dedupe_key: `${dedupePrefix}:${id}:${version}` })
    } else if (!previous[id]) {
      events.push({ ...record, _change_type: 'created', _dedupe_key: `${dedupePrefix}:${id}:${version}` })
    }
  })
  await store.put(storeKey, { ...previous, ...next })
  return Object.keys(previous).length === 0 ? [] : events
}

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send an SMS message from a RingCentral phone number.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From Number', description: 'RingCentral sending phone number in E.164 format.', required: true }),
    to: Property.ShortText({ displayName: 'To Number', description: 'Recipient phone number in E.164 format.', required: true }),
    text: Property.LongText({ displayName: 'Message', description: 'SMS message text.', required: true }),
  },
  async run(context) {
    const { from, to, text } = context.propsValue as unknown as { from: string; to: string; text: string }
    return ringcentralRequest(accessToken(context.auth), '/account/~/extension/~/sms', 'POST', {
      from: { phoneNumber: from },
      to: [{ phoneNumber: to }],
      text,
    })
  },
})

const getCallLogAction = createAction({
  name: 'get_call_log',
  displayName: 'Get Call Log',
  description: 'List call log records for the authenticated extension. Recording details are omitted unless explicitly requested.',
  requireAuth: true,
  props: {
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      options: { options: [{ label: 'Inbound', value: 'Inbound' }, { label: 'Outbound', value: 'Outbound' }] },
    }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: false,
      options: { options: [{ label: 'Voice', value: 'Voice' }, { label: 'Fax', value: 'Fax' }] },
    }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'ISO date-time lower bound, e.g. 2026-06-01T00:00:00Z.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'ISO date-time upper bound.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    includeRecordingDetails: Property.Checkbox({
      displayName: 'Include Recording Details',
      description: 'Return recording metadata/content links when RingCentral includes them in call log records.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      direction?: string
      type?: string
      dateFrom?: string
      dateTo?: string
      page?: number
      perPage?: number
      includeRecordingDetails?: boolean
    }
    const data = await ringcentralRequest(accessToken(context.auth), `/account/~/extension/~/call-log${toQuery({
      direction: props.direction,
      type: props.type,
      dateFrom: props.dateFrom,
      dateTo: props.dateTo,
      page: props.page ?? 1,
      perPage: props.perPage ?? 25,
    })}`)
    return props.includeRecordingDetails ? data : stripRecordingFields(data)
  },
})

const getCallRecordAction = createAction({
  name: 'get_call_record',
  displayName: 'Get Call Record',
  description: 'Get one call log record by telephony session or record ID. Recording details are omitted unless explicitly requested.',
  requireAuth: true,
  props: {
    recordId: Property.ShortText({ displayName: 'Record ID', description: 'Call log record ID.', required: true }),
    includeRecordingDetails: Property.Checkbox({
      displayName: 'Include Recording Details',
      description: 'Return recording metadata/content links if present on the call record.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { recordId, includeRecordingDetails } = context.propsValue as unknown as { recordId: string; includeRecordingDetails?: boolean }
    const data = await ringcentralRequest(accessToken(context.auth), `/account/~/extension/~/call-log/${encodeURIComponent(recordId)}`)
    return includeRecordingDetails ? data : stripRecordingFields(data)
  },
})

const listExtensionsAction = createAction({
  name: 'list_extensions',
  displayName: 'List Extensions',
  description: 'List account extensions and users.',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: { options: [{ label: 'Enabled', value: 'Enabled' }, { label: 'Disabled', value: 'Disabled' }, { label: 'Not Activated', value: 'NotActivated' }, { label: 'Unassigned', value: 'Unassigned' }] },
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { status, page, perPage } = context.propsValue as unknown as { status?: string; page?: number; perPage?: number }
    return ringcentralRequest(accessToken(context.auth), `/account/~/extension${toQuery({ status, page: page ?? 1, perPage: perPage ?? 25 })}`)
  },
})

const listPhoneNumbersAction = createAction({
  name: 'list_phone_numbers',
  displayName: 'List Phone Numbers',
  description: 'List RingCentral phone numbers for the account or authenticated extension.',
  requireAuth: true,
  props: {
    scope: Property.StaticDropdown({
      displayName: 'Scope',
      required: false,
      defaultValue: 'extension',
      options: { options: [{ label: 'My Extension', value: 'extension' }, { label: 'Account', value: 'account' }] },
    }),
    usageType: Property.ShortText({ displayName: 'Usage Type', description: 'Optional RingCentral usage type filter.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { scope, usageType, page, perPage } = context.propsValue as unknown as { scope?: string; usageType?: string; page?: number; perPage?: number }
    const ownerPath = scope === 'account' ? '/account/~/phone-number' : '/account/~/extension/~/phone-number'
    return ringcentralRequest(accessToken(context.auth), `${ownerPath}${toQuery({ usageType, page: page ?? 1, perPage: perPage ?? 25 })}`)
  },
})

const listMessageStoreAction = createAction({
  name: 'list_message_store',
  displayName: 'List Message Store',
  description: 'List SMS, fax, voicemail, and pager message records. Message bodies are included by RingCentral response shape.',
  requireAuth: true,
  props: {
    messageType: Property.StaticDropdown({
      displayName: 'Message Type',
      required: false,
      options: { options: [{ label: 'SMS', value: 'SMS' }, { label: 'Fax', value: 'Fax' }, { label: 'Voice Mail', value: 'VoiceMail' }, { label: 'Pager', value: 'Pager' }] },
    }),
    direction: Property.StaticDropdown({
      displayName: 'Direction',
      required: false,
      options: { options: [{ label: 'Inbound', value: 'Inbound' }, { label: 'Outbound', value: 'Outbound' }] },
    }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'ISO date-time lower bound.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'ISO date-time upper bound.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { messageType?: string; direction?: string; dateFrom?: string; dateTo?: string; page?: number; perPage?: number }
    return ringcentralRequest(accessToken(context.auth), `/account/~/extension/~/message-store${toQuery({
      messageType: props.messageType,
      direction: props.direction,
      dateFrom: props.dateFrom,
      dateTo: props.dateTo,
      page: props.page ?? 1,
      perPage: props.perPage ?? 25,
    })}`)
  },
})

const newCallLogRecordTrigger = createTrigger({
  name: 'new_or_updated_call_log_record',
  displayName: 'New or Updated Call Log Record',
  description: 'Poll RingCentral call logs and emit records created or changed after the initial baseline. Recording details are not included.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'Optional ISO lower bound used on each poll.', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('ringcentralCallLogState', {})
  },
  async onDisable(context) {
    await context.store.delete('ringcentralCallLogState')
  },
  async run(context) {
    const props = context.propsValue as unknown as { dateFrom?: string; perPage?: number }
    const data = await ringcentralRequest(accessToken(context.auth), `/account/~/extension/~/call-log${toQuery({
      dateFrom: props.dateFrom,
      perPage: props.perPage ?? 50,
    })}`)
    const records = stripRecordingFields(callLogRecords(data)) as JsonObject[]
    return pollChanges(
      context.store as PollingStore,
      'ringcentralCallLogState',
      records,
      (record, fallback) => String(record.id ?? record.telephonySessionId ?? fallback),
      record => String(record.lastModifiedTime ?? record.startTime ?? record.result ?? ''),
      'ringcentral:call-log',
    )
  },
})

export const ringcentral = createPiece({
  displayName: 'RingCentral',
  description: 'Cloud communications platform for voice, SMS, call logs, and account users.',
  logoUrl: 'https://weavz.io/integrations/ringcentral.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your RingCentral account.',
    required: true,
    authUrl: 'https://platform.ringcentral.com/restapi/oauth/authorize',
    tokenUrl: 'https://platform.ringcentral.com/restapi/oauth/token',
    scope: ['SMS', 'ReadCallLog', 'ReadAccounts', 'ReadMessages'],
  }),
  actions: [sendSmsAction, getCallLogAction, getCallRecordAction, listExtensionsAction, listPhoneNumbersAction, listMessageStoreAction],
  triggers: [newCallLogRecordTrigger],
})
