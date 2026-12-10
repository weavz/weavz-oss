import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type LglRequestOptions = {
  method?: string
  query?: JsonObject
  body?: JsonObject
}

const BASE_URL = 'https://api.littlegreenlight.com/api/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function isRecord(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function cleanObject(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    cleaned[key] = value
  }
  return cleaned
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function lglRequest(auth: unknown, path: string, options: LglRequestOptions = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${secretTextValue(auth, 'Little Green Light API key')}`,
      ...(options.method && options.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Little Green Light API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function itemsFromResponse(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []
  const items = value.items
  if (Array.isArray(items)) return items.filter(isRecord)
  return []
}

const pagingProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
}

type AppealInput = {
  name?: string
  campaignId?: number
  campaignName?: string
  description?: string
  date?: string
  financialGoal?: number
  projectedAmount?: number
  appealTypeId?: number
  appealTypeName?: string
  isActive?: string
  additionalFields?: JsonObject
}

type EventInput = {
  name?: string
  campaignId?: number
  campaignName?: string
  description?: string
  date?: string
  endDate?: string
  financialGoal?: number
  projectedAmount?: number
  eventTypeId?: number
  eventTypeName?: string
  isActive?: string
  additionalFields?: JsonObject
}

function activeStateProp() {
  return Property.StaticDropdown({
    displayName: 'Active State',
    required: false,
    options: { options: [
      { label: 'Active', value: 'true' },
      { label: 'Inactive', value: 'false' },
    ] },
  })
}

function activeStateValue(value: unknown): boolean | undefined {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return undefined
}

function appealProps(nameRequired: boolean) {
  return {
    name: Property.ShortText({ displayName: 'Name', required: nameRequired }),
    campaignId: Property.Number({ displayName: 'Campaign ID', required: false }),
    campaignName: Property.ShortText({ displayName: 'Campaign Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: false }),
    financialGoal: Property.Number({ displayName: 'Financial Goal', required: false }),
    projectedAmount: Property.Number({ displayName: 'Projected Amount', required: false }),
    appealTypeId: Property.Number({ displayName: 'Appeal Type ID', required: false }),
    appealTypeName: Property.ShortText({ displayName: 'Appeal Type Name', required: false }),
    isActive: activeStateProp(),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional LGL appeal fields using API field names.', required: false }),
  }
}

function eventProps(nameRequired: boolean) {
  return {
    name: Property.ShortText({ displayName: 'Name', required: nameRequired }),
    campaignId: Property.Number({ displayName: 'Campaign ID', required: false }),
    campaignName: Property.ShortText({ displayName: 'Campaign Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    date: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    financialGoal: Property.Number({ displayName: 'Financial Goal', required: false }),
    projectedAmount: Property.Number({ displayName: 'Projected Amount', required: false }),
    eventTypeId: Property.Number({ displayName: 'Event Type ID', required: false }),
    eventTypeName: Property.ShortText({ displayName: 'Event Type Name', required: false }),
    isActive: activeStateProp(),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional LGL event fields using API field names.', required: false }),
  }
}

function appealBody(props: AppealInput): JsonObject {
  return cleanObject({
    ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
    name: props.name,
    campaign_id: props.campaignId,
    campaign_name: props.campaignName,
    description: props.description,
    date: props.date,
    financial_goal: props.financialGoal,
    projected_amount: props.projectedAmount,
    appeal_type_id: props.appealTypeId,
    appeal_type_name: props.appealTypeName,
    is_active: activeStateValue(props.isActive),
  })
}

function eventBody(props: EventInput): JsonObject {
  return cleanObject({
    ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
    name: props.name,
    campaign_id: props.campaignId,
    campaign_name: props.campaignName,
    description: props.description,
    date: props.date,
    end_date: props.endDate,
    financial_goal: props.financialGoal,
    projected_amount: props.projectedAmount,
    event_type_id: props.eventTypeId,
    event_type_name: props.eventTypeName,
    is_active: activeStateValue(props.isActive),
  })
}

const listConstituentsAction = createAction({
  name: 'list_constituents',
  displayName: 'List Constituents',
  description: 'List constituents with pagination. This can return broad donor/contact data for the connected LGL account.',
  requireAuth: true,
  props: pagingProps,
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return lglRequest(context.auth, '/constituents', { query: { limit: props.limit, offset: props.offset } })
  },
})

const searchConstituentsAction = createAction({
  name: 'search_constituents',
  displayName: 'Search Constituents',
  description: 'Search active constituents with explicit LGL query terms.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'LGL search query, for example name=brady or updated_from=2026-06-01.', required: true }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'For example name or date_updated!.', required: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { query: string; sort?: string; limit?: number; offset?: number }
    return lglRequest(context.auth, '/constituents/search', {
      query: {
        'q[]': props.query,
        sort: props.sort,
        limit: props.limit,
        offset: props.offset,
      },
    })
  },
})

const getConstituentAction = createAction({
  name: 'get_constituent',
  displayName: 'Get Constituent',
  description: 'Get one constituent by ID, including details available from Little Green Light.',
  requireAuth: true,
  props: {
    constituentId: Property.Number({ displayName: 'Constituent ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { constituentId: number }
    return lglRequest(context.auth, `/constituents/${props.constituentId}`)
  },
})

const createConstituentAction = createAction({
  name: 'create_constituent',
  displayName: 'Create Constituent',
  description: 'Create a constituent with basic individual or organization fields.',
  requireAuth: true,
  props: {
    isOrg: Property.Checkbox({ displayName: 'Organization', required: false, defaultValue: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    orgName: Property.ShortText({ displayName: 'Organization Name', required: false }),
    externalConstituentId: Property.ShortText({ displayName: 'External Constituent ID', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional LGL constituent fields using API field names.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      isOrg?: boolean
      firstName?: string
      lastName?: string
      orgName?: string
      externalConstituentId?: string
      additionalFields?: JsonObject
    }
    const body = cleanObject({
      ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
      is_org: props.isOrg,
      first_name: props.firstName,
      last_name: props.lastName,
      org_name: props.orgName,
      external_constituent_id: props.externalConstituentId,
    })
    return lglRequest(context.auth, '/constituents', { method: 'POST', body })
  },
})

const updateConstituentAction = createAction({
  name: 'update_constituent',
  displayName: 'Update Constituent',
  description: 'Update a constituent by ID with explicit fields.',
  requireAuth: true,
  props: {
    constituentId: Property.Number({ displayName: 'Constituent ID', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    orgName: Property.ShortText({ displayName: 'Organization Name', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional LGL constituent fields using API field names.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { constituentId: number; firstName?: string; lastName?: string; orgName?: string; additionalFields?: JsonObject }
    const body = cleanObject({
      ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
      first_name: props.firstName,
      last_name: props.lastName,
      org_name: props.orgName,
    })
    return lglRequest(context.auth, `/constituents/${props.constituentId}`, { method: 'PATCH', body })
  },
})

const deleteConstituentAction = createAction({
  name: 'delete_constituent',
  displayName: 'Delete Constituent',
  description: 'Delete a constituent by ID, including related objects Little Green Light deletes with that record.',
  requireAuth: true,
  props: {
    constituentId: Property.Number({ displayName: 'Constituent ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { constituentId: number }
    return lglRequest(context.auth, `/constituents/${props.constituentId}`, { method: 'DELETE' })
  },
})

const listConstituentGiftsAction = createAction({
  name: 'list_constituent_gifts',
  displayName: 'List Constituent Gifts',
  description: 'List gifts for one constituent by constituent ID with pagination.',
  requireAuth: true,
  props: {
    constituentId: Property.Number({ displayName: 'Constituent ID', required: true }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { constituentId: number; limit?: number; offset?: number }
    return lglRequest(context.auth, `/constituents/${props.constituentId}/gifts`, { query: { limit: props.limit, offset: props.offset } })
  },
})

const searchGiftsAction = createAction({
  name: 'search_gifts',
  displayName: 'Search Gifts',
  description: 'Search gifts with explicit LGL query terms such as updated_from, gift_amount, or gift_types.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'LGL gift search query, for example gift_types=in|1,7;updated_from=2026-06-01.', required: true }),
    sort: Property.ShortText({ displayName: 'Sort', description: 'For example date_updated!.', required: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { query: string; sort?: string; limit?: number; offset?: number }
    return lglRequest(context.auth, '/gifts/search', {
      query: {
        'q[]': props.query,
        sort: props.sort,
        limit: props.limit,
        offset: props.offset,
      },
    })
  },
})

const getGiftAction = createAction({
  name: 'get_gift',
  displayName: 'Get Gift',
  description: 'Get one gift by ID.',
  requireAuth: true,
  props: {
    giftId: Property.Number({ displayName: 'Gift ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { giftId: number }
    return lglRequest(context.auth, `/gifts/${props.giftId}`)
  },
})

const createGiftAction = createAction({
  name: 'create_gift',
  displayName: 'Create Gift',
  description: 'Create a gift record for a constituent. Payment card details are not accepted by this action.',
  requireAuth: true,
  props: {
    constituentId: Property.Number({ displayName: 'Constituent ID', required: true }),
    giftAmount: Property.Number({ displayName: 'Gift Amount', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: true }),
    giftTypeName: Property.ShortText({ displayName: 'Gift Type Name', required: false, defaultValue: 'Gift' }),
    giftCategoryName: Property.ShortText({ displayName: 'Gift Category Name', required: false }),
    paymentTypeName: Property.ShortText({ displayName: 'Payment Type Name', required: false }),
    campaignId: Property.Number({ displayName: 'Campaign ID', required: false }),
    fundId: Property.Number({ displayName: 'Fund ID', required: false }),
    appealId: Property.Number({ displayName: 'Appeal ID', required: false }),
    eventId: Property.Number({ displayName: 'Event ID', required: false }),
    deductibleAmount: Property.Number({ displayName: 'Deductible Amount', required: false }),
    depositDate: Property.ShortText({ displayName: 'Deposit Date', description: 'YYYY-MM-DD.', required: false }),
    depositedAmount: Property.Number({ displayName: 'Deposited Amount', required: false }),
    externalId: Property.ShortText({ displayName: 'External Gift ID', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional LGL gift fields using API field names.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      constituentId: number
      giftAmount: number
      date: string
      giftTypeName?: string
      giftCategoryName?: string
      paymentTypeName?: string
      campaignId?: number
      fundId?: number
      appealId?: number
      eventId?: number
      deductibleAmount?: number
      depositDate?: string
      depositedAmount?: number
      externalId?: string
      note?: string
      additionalFields?: JsonObject
    }
    const body = cleanObject({
      ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
      external_id: props.externalId,
      gift_type_name: props.giftTypeName,
      gift_category_name: props.giftCategoryName,
      campaign_id: props.campaignId,
      fund_id: props.fundId,
      appeal_id: props.appealId,
      event_id: props.eventId,
      received_amount: props.giftAmount,
      received_date: props.date,
      payment_type_name: props.paymentTypeName,
      deductible_amount: props.deductibleAmount,
      deposit_date: props.depositDate,
      deposited_amount: props.depositedAmount,
      note: props.note,
    })
    return lglRequest(context.auth, `/constituents/${props.constituentId}/gifts`, { method: 'POST', body })
  },
})

const updateGiftAction = createAction({
  name: 'update_gift',
  displayName: 'Update Gift',
  description: 'Update a gift by ID with explicit fields.',
  requireAuth: true,
  props: {
    giftId: Property.Number({ displayName: 'Gift ID', required: true }),
    giftAmount: Property.Number({ displayName: 'Gift Amount', required: false }),
    date: Property.ShortText({ displayName: 'Date', description: 'YYYY-MM-DD.', required: false }),
    giftTypeName: Property.ShortText({ displayName: 'Gift Type Name', required: false }),
    giftCategoryName: Property.ShortText({ displayName: 'Gift Category Name', required: false }),
    paymentTypeName: Property.ShortText({ displayName: 'Payment Type Name', required: false }),
    campaignId: Property.Number({ displayName: 'Campaign ID', required: false }),
    fundId: Property.Number({ displayName: 'Fund ID', required: false }),
    appealId: Property.Number({ displayName: 'Appeal ID', required: false }),
    eventId: Property.Number({ displayName: 'Event ID', required: false }),
    deductibleAmount: Property.Number({ displayName: 'Deductible Amount', required: false }),
    depositDate: Property.ShortText({ displayName: 'Deposit Date', description: 'YYYY-MM-DD.', required: false }),
    depositedAmount: Property.Number({ displayName: 'Deposited Amount', required: false }),
    externalId: Property.ShortText({ displayName: 'External Gift ID', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Optional LGL gift fields using API field names.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      giftId: number
      giftAmount?: number
      date?: string
      giftTypeName?: string
      giftCategoryName?: string
      paymentTypeName?: string
      campaignId?: number
      fundId?: number
      appealId?: number
      eventId?: number
      deductibleAmount?: number
      depositDate?: string
      depositedAmount?: number
      externalId?: string
      note?: string
      additionalFields?: JsonObject
    }
    const body = cleanObject({
      ...(isRecord(props.additionalFields) ? props.additionalFields : {}),
      external_id: props.externalId,
      gift_type_name: props.giftTypeName,
      gift_category_name: props.giftCategoryName,
      campaign_id: props.campaignId,
      fund_id: props.fundId,
      appeal_id: props.appealId,
      event_id: props.eventId,
      received_amount: props.giftAmount,
      received_date: props.date,
      payment_type_name: props.paymentTypeName,
      deductible_amount: props.deductibleAmount,
      deposit_date: props.depositDate,
      deposited_amount: props.depositedAmount,
      note: props.note,
    })
    return lglRequest(context.auth, `/gifts/${props.giftId}`, { method: 'PATCH', body })
  },
})

const deleteGiftAction = createAction({
  name: 'delete_gift',
  displayName: 'Delete Gift',
  description: 'Delete a gift by ID.',
  requireAuth: true,
  props: {
    giftId: Property.Number({ displayName: 'Gift ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { giftId: number }
    return lglRequest(context.auth, `/gifts/${props.giftId}`, { method: 'DELETE' })
  },
})

const listAppealsAction = createAction({
  name: 'list_appeals',
  displayName: 'List Appeals',
  description: 'List appeals with pagination.',
  requireAuth: true,
  props: pagingProps,
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return lglRequest(context.auth, '/appeals', { query: { limit: props.limit, offset: props.offset } })
  },
})

const getAppealAction = createAction({
  name: 'get_appeal',
  displayName: 'Get Appeal',
  description: 'Get one appeal by ID.',
  requireAuth: true,
  props: {
    appealId: Property.Number({ displayName: 'Appeal ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { appealId: number }
    return lglRequest(context.auth, `/appeals/${props.appealId}`)
  },
})

const createAppealAction = createAction({
  name: 'create_appeal',
  displayName: 'Create Appeal',
  description: 'Create an appeal record.',
  requireAuth: true,
  props: appealProps(true),
  async run(context) {
    const props = context.propsValue as AppealInput
    return lglRequest(context.auth, '/appeals', { method: 'POST', body: appealBody(props) })
  },
})

const updateAppealAction = createAction({
  name: 'update_appeal',
  displayName: 'Update Appeal',
  description: 'Update an appeal by ID with explicit fields.',
  requireAuth: true,
  props: {
    appealId: Property.Number({ displayName: 'Appeal ID', required: true }),
    ...appealProps(false),
  },
  async run(context) {
    const props = context.propsValue as AppealInput & { appealId: number }
    return lglRequest(context.auth, `/appeals/${props.appealId}`, { method: 'PATCH', body: appealBody(props) })
  },
})

const deleteAppealAction = createAction({
  name: 'delete_appeal',
  displayName: 'Delete Appeal',
  description: 'Delete an appeal by ID.',
  requireAuth: true,
  props: {
    appealId: Property.Number({ displayName: 'Appeal ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { appealId: number }
    return lglRequest(context.auth, `/appeals/${props.appealId}`, { method: 'DELETE' })
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List events with pagination.',
  requireAuth: true,
  props: pagingProps,
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return lglRequest(context.auth, '/events', { query: { limit: props.limit, offset: props.offset } })
  },
})

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get one event by ID.',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: number }
    return lglRequest(context.auth, `/events/${props.eventId}`)
  },
})

const createEventAction = createAction({
  name: 'create_event',
  displayName: 'Create Event',
  description: 'Create an event record.',
  requireAuth: true,
  props: eventProps(true),
  async run(context) {
    const props = context.propsValue as EventInput
    return lglRequest(context.auth, '/events', { method: 'POST', body: eventBody(props) })
  },
})

const updateEventAction = createAction({
  name: 'update_event',
  displayName: 'Update Event',
  description: 'Update an event by ID with explicit fields.',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
    ...eventProps(false),
  },
  async run(context) {
    const props = context.propsValue as EventInput & { eventId: number }
    return lglRequest(context.auth, `/events/${props.eventId}`, { method: 'PATCH', body: eventBody(props) })
  },
})

const deleteEventAction = createAction({
  name: 'delete_event',
  displayName: 'Delete Event',
  description: 'Delete an event by ID.',
  requireAuth: true,
  props: {
    eventId: Property.Number({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: number }
    return lglRequest(context.auth, `/events/${props.eventId}`, { method: 'DELETE' })
  },
})

function pollIso(value: unknown): string {
  return typeof value === 'string' && value ? value : new Date().toISOString()
}

const constituentUpdatedTrigger = createTrigger({
  name: 'constituent_updated',
  displayName: 'Constituent Updated',
  description: 'Triggers when a Little Green Light constituent is created or updated after the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    queryPrefix: Property.ShortText({ displayName: 'Additional Query Terms', description: 'Optional terms to combine before updated_from, for example membership_status=1.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('constituentUpdated:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('constituentUpdated:lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { queryPrefix?: string; limit?: number }
    const lastPoll = pollIso(await context.store.get('constituentUpdated:lastPoll'))
    const query = [props.queryPrefix, `updated_from=${lastPoll}`].filter(Boolean).join(';')
    const result = await lglRequest(context.auth, '/constituents/search', {
      query: { 'q[]': query, sort: 'date_updated!', limit: props.limit ?? 25 },
    })
    await context.store.put('constituentUpdated:lastPoll', new Date().toISOString())
    return itemsFromResponse(result)
  },
})

const giftUpdatedTrigger = createTrigger({
  name: 'gift_updated',
  displayName: 'Gift Updated',
  description: 'Triggers when a Little Green Light gift or donation is created or updated after the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    queryPrefix: Property.ShortText({ displayName: 'Additional Query Terms', description: 'Optional terms to combine before updated_from, for example gift_types=in|1,7.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  sampleData: { id: 894869, gift_amount: 100, gift_type_name: 'Gift', updated_at: '2026-06-21T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('giftUpdated:lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('giftUpdated:lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { queryPrefix?: string; limit?: number }
    const lastPoll = pollIso(await context.store.get('giftUpdated:lastPoll'))
    const query = [props.queryPrefix, `updated_from=${lastPoll}`].filter(Boolean).join(';')
    const result = await lglRequest(context.auth, '/gifts/search', {
      query: { 'q[]': query, sort: 'date_updated!', limit: props.limit ?? 25 },
    })
    await context.store.put('giftUpdated:lastPoll', new Date().toISOString())
    return itemsFromResponse(result)
  },
})

export const littleGreenLight = createPiece({
  displayName: 'Little Green Light',
  description: 'Nonprofit CRM for constituents, gifts, appeals, and events.',
  logoUrl: 'https://weavz.io/integrations/little-green-light.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Little Green Light API key. Admins can generate keys from Integration Settings.',
    required: true,
  }),
  actions: [
    listConstituentsAction,
    searchConstituentsAction,
    getConstituentAction,
    createConstituentAction,
    updateConstituentAction,
    deleteConstituentAction,
    listConstituentGiftsAction,
    searchGiftsAction,
    getGiftAction,
    createGiftAction,
    updateGiftAction,
    deleteGiftAction,
    listAppealsAction,
    getAppealAction,
    createAppealAction,
    updateAppealAction,
    deleteAppealAction,
    listEventsAction,
    getEventAction,
    createEventAction,
    updateEventAction,
    deleteEventAction,
  ],
  triggers: [constituentUpdatedTrigger, giftUpdatedTrigger],
})
