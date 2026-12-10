import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type AmiliaAuth = {
  token?: string
  origin?: string
}

type AmiliaRequestOptions = {
  method?: string
  query?: JsonObject
  body?: JsonObject
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function amiliaAuth(auth: unknown): { token: string; origin?: string } {
  const props = customAuthPropsWithLegacySecret<AmiliaAuth>(auth, (secret) => ({ token: secret }), 'Amilia authentication')
  if (!props.token?.trim()) throw new Error('Amilia bearer token is required.')
  return {
    token: props.token.trim(),
    origin: props.origin?.trim() || undefined,
  }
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

function languageValue(value: unknown): string {
  return value === 'fr' ? 'fr' : 'en'
}

function orgPath(orgIdentifier: string, path: string): string {
  return `org/${encodeURIComponent(orgIdentifier)}/${path.replace(/^\/+/, '')}`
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

async function amiliaRequest(authInput: unknown, language: string, path: string, options: AmiliaRequestOptions = {}) {
  const auth = amiliaAuth(authInput)
  const url = new URL(path.replace(/^\/+/, ''), `https://app.amilia.com/api/v3/${languageValue(language)}/`)
  appendQuery(url, options.query)
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.token}`,
      ...(auth.origin ? { 'X-Amilia-Origin': auth.origin } : {}),
      ...(options.method && options.method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Amilia API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function orgProps() {
  return {
    orgIdentifier: Property.ShortText({
      displayName: 'Organization Identifier',
      description: 'Amilia organization number or store URL identifier.',
      required: true,
    }),
    language: Property.StaticDropdown({
      displayName: 'Language',
      required: false,
      defaultValue: 'en',
      options: { options: [{ label: 'English', value: 'en' }, { label: 'French', value: 'fr' }] },
    }),
  }
}

const pagingProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 200 }),
}

const listProgramsAction = createAction({
  name: 'list_programs',
  displayName: 'List Programs',
  description: 'List programs for an Amilia organization.',
  requireAuth: true,
  props: {
    ...orgProps(),
    showHidden: Property.Checkbox({ displayName: 'Show Hidden', required: false, defaultValue: false }),
    showArchived: Property.Checkbox({ displayName: 'Show Archived', required: false, defaultValue: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { orgIdentifier: string; language?: string; showHidden?: boolean; showArchived?: boolean; page?: number; perPage?: number }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'programs'), {
      query: {
        showHidden: props.showHidden,
        showArchived: props.showArchived,
        page: props.page,
        perPage: props.perPage,
      },
    })
  },
})

const listActivitiesAction = createAction({
  name: 'list_activities',
  displayName: 'List Activities',
  description: 'List activities for an Amilia organization with optional date filters.',
  requireAuth: true,
  props: {
    ...orgProps(),
    showPastActivities: Property.Checkbox({ displayName: 'Show Past Activities', required: false, defaultValue: false }),
    from: Property.ShortText({ displayName: 'From', description: 'YYYY-MM-DD.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'YYYY-MM-DD.', required: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { orgIdentifier: string; language?: string; showPastActivities?: boolean; from?: string; to?: string; page?: number; perPage?: number }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'activities'), {
      query: {
        showPastActivities: props.showPastActivities,
        from: props.from,
        to: props.to,
        page: props.page,
        perPage: props.perPage,
      },
    })
  },
})

const listActivityPersonsAction = createAction({
  name: 'list_activity_persons',
  displayName: 'List Activity Persons',
  description: 'List persons in an activity. Medical fields are intentionally not requested by this list action.',
  requireAuth: true,
  props: {
    ...orgProps(),
    activityId: Property.Number({ displayName: 'Activity ID', required: true }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    showRegistrations: Property.Checkbox({ displayName: 'Show Registrations', required: false, defaultValue: false }),
    showCancelledRegistrations: Property.Checkbox({ displayName: 'Show Cancelled Registrations', required: false, defaultValue: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as {
      orgIdentifier: string
      language?: string
      activityId: number
      status?: string
      showRegistrations?: boolean
      showCancelledRegistrations?: boolean
      page?: number
      perPage?: number
    }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, `activities/${props.activityId}/persons`), {
      query: {
        status: props.status,
        showRegistrations: props.showRegistrations,
        showMedicalInfo: false,
        showCancelledRegistrations: props.showCancelledRegistrations,
        page: props.page,
        perPage: props.perPage,
      },
    })
  },
})

const listRegistrationsAction = createAction({
  name: 'list_registrations',
  displayName: 'List Registrations',
  description: 'List activity registrations with date or updated-date filters.',
  requireAuth: true,
  props: {
    ...orgProps(),
    showEnded: Property.Checkbox({ displayName: 'Show Ended', required: false, defaultValue: false }),
    from: Property.ShortText({ displayName: 'From', description: 'YYYY-MM-DD.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'YYYY-MM-DD.', required: false }),
    dateUpdatedFrom: Property.ShortText({ displayName: 'Date Updated From', description: 'YYYY-MM-DD.', required: false }),
    dateUpdatedTo: Property.ShortText({ displayName: 'Date Updated To', description: 'YYYY-MM-DD.', required: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as {
      orgIdentifier: string
      language?: string
      showEnded?: boolean
      from?: string
      to?: string
      dateUpdatedFrom?: string
      dateUpdatedTo?: string
      page?: number
      perPage?: number
    }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'registrations'), {
      query: {
        showEnded: props.showEnded,
        from: props.from,
        to: props.to,
        dateUpdatedFrom: props.dateUpdatedFrom,
        dateUpdatedTo: props.dateUpdatedTo,
        page: props.page,
        perPage: props.perPage,
      },
    })
  },
})

const listMembershipsAction = createAction({
  name: 'list_memberships',
  displayName: 'List Memberships',
  description: 'List memberships for an Amilia organization.',
  requireAuth: true,
  props: {
    ...orgProps(),
    showHidden: Property.Checkbox({ displayName: 'Show Hidden', required: false, defaultValue: false }),
    showActiveOnly: Property.Checkbox({ displayName: 'Show Active Only', required: false, defaultValue: true }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { orgIdentifier: string; language?: string; showHidden?: boolean; showActiveOnly?: boolean; page?: number; perPage?: number }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'memberships'), {
      query: {
        showHidden: props.showHidden,
        showActiveOnly: props.showActiveOnly,
        page: props.page,
        perPage: props.perPage,
      },
    })
  },
})

const listFacilityBookingsAction = createAction({
  name: 'list_facility_bookings',
  displayName: 'List Facility Bookings',
  description: 'List facility reservations/bookings for an Amilia organization.',
  requireAuth: true,
  props: {
    ...orgProps(),
    from: Property.ShortText({ displayName: 'From', description: 'YYYY-MM-DD.', required: false }),
    to: Property.ShortText({ displayName: 'To', description: 'YYYY-MM-DD.', required: false }),
    showCancelled: Property.Checkbox({ displayName: 'Show Cancelled', required: false, defaultValue: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { orgIdentifier: string; language?: string; from?: string; to?: string; showCancelled?: boolean; page?: number; perPage?: number }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'reservations'), {
      query: {
        from: props.from,
        to: props.to,
        showCancelled: props.showCancelled,
        page: props.page,
        perPage: props.perPage,
      },
    })
  },
})

const listAccessScansAction = createAction({
  name: 'list_access_scans',
  displayName: 'List Access Scans',
  description: 'List access scans for attendance or facility access operations.',
  requireAuth: true,
  props: {
    ...orgProps(),
    start: Property.ShortText({ displayName: 'Start', description: 'YYYY-MM-DD.', required: false }),
    end: Property.ShortText({ displayName: 'End', description: 'YYYY-MM-DD.', required: false }),
    personId: Property.Number({ displayName: 'Person ID', required: false }),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { orgIdentifier: string; language?: string; start?: string; end?: string; personId?: number; page?: number; perPage?: number }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'AccessScans'), {
      query: {
        start: props.start,
        end: props.end,
        personId: props.personId,
        page: props.page,
        perPage: props.perPage,
      },
    })
  },
})

function webhookContextProp() {
  return Property.StaticDropdown({
    displayName: 'Webhook Context',
    required: true,
    options: { options: [
      { label: 'Program', value: 'Program' },
      { label: 'Membership Purchased', value: 'MembershipPurchased' },
      { label: 'Merchandise Purchased', value: 'MerchandisePurchased' },
      { label: 'Donation Purchased', value: 'DonationPurchased' },
      { label: 'Activity', value: 'Activity' },
      { label: 'Registration', value: 'Registration' },
      { label: 'Waitlist Registration', value: 'WaitListRegistration' },
      { label: 'Facility Booking', value: 'FacilityBooking' },
    ] },
  })
}

function webhookActionProp() {
  return Property.StaticDropdown({
    displayName: 'Webhook Action',
    required: false,
    defaultValue: 'Create',
    options: { options: [
      { label: 'Create', value: 'Create' },
      { label: 'Update', value: 'Update' },
      { label: 'Delete', value: 'Delete' },
    ] },
  })
}

const listWebhookSubscriptionsAction = createAction({
  name: 'list_webhook_subscriptions',
  displayName: 'List Webhook Subscriptions',
  description: 'List Amilia webhook subscriptions for an organization, including their status.',
  requireAuth: true,
  props: {
    ...orgProps(),
    ...pagingProps,
  },
  async run(context) {
    const props = context.propsValue as { orgIdentifier: string; language?: string; page?: number; perPage?: number }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'webhooks'), {
      query: { page: props.page, perPage: props.perPage },
    })
  },
})

const createOrUpdateWebhookSubscriptionAction = createAction({
  name: 'create_or_update_webhook_subscription',
  displayName: 'Create or Update Webhook Subscription',
  description: 'Create or update an Amilia webhook subscription for one context and action.',
  requireAuth: true,
  props: {
    ...orgProps(),
    webhookName: Property.ShortText({ displayName: 'Webhook Name', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    contextName: webhookContextProp(),
    action: webhookActionProp(),
  },
  async run(context) {
    const props = context.propsValue as {
      orgIdentifier: string
      language?: string
      webhookName: string
      url: string
      contextName: string
      action?: string
    }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'webhooks'), {
      method: 'POST',
      body: {
        Name: props.webhookName,
        Url: props.url,
        Context: props.contextName,
        Version: 'V1',
        Action: props.action || 'Create',
      },
    })
  },
})

const deleteWebhookSubscriptionAction = createAction({
  name: 'delete_webhook_subscription',
  displayName: 'Delete Webhook Subscription',
  description: 'Delete an Amilia webhook subscription by subscription ID.',
  requireAuth: true,
  props: {
    ...orgProps(),
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { orgIdentifier: string; language?: string; subscriptionId: string }
    return amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, `webhooks/${encodeURIComponent(props.subscriptionId)}`), { method: 'DELETE' })
  },
})

function webhookId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as JsonObject
  const id = record.Id ?? record.id ?? record.SubscriptionId ?? record.subscriptionId
  return hasValue(id) ? String(id) : undefined
}

function createAmiliaWebhookTrigger(config: {
  name: string
  displayName: string
  description: string
  contextName: string
  sampleData: JsonObject
}) {
  return createTrigger({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      ...orgProps(),
      action: webhookActionProp(),
      webhookName: Property.ShortText({ displayName: 'Webhook Name', required: false }),
    },
    sampleData: config.sampleData,
    async onEnable(context) {
      const props = context.propsValue as { orgIdentifier: string; language?: string; action?: string; webhookName?: string }
      const result = await amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, 'webhooks'), {
        method: 'POST',
        body: {
          Name: props.webhookName || `Weavz ${config.displayName}`,
          Url: context.webhookUrl,
          Context: config.contextName,
          Version: 'V1',
          Action: props.action || 'Create',
        },
      })
      const id = webhookId(result)
      if (id) await context.store.put(`${config.name}:webhookId`, id)
    },
    async onDisable(context) {
      const props = context.propsValue as { orgIdentifier: string; language?: string }
      const id = await context.store.get(`${config.name}:webhookId`) as string | null
      if (id) {
        await amiliaRequest(context.auth, props.language ?? 'en', orgPath(props.orgIdentifier, `webhooks/${encodeURIComponent(id)}`), { method: 'DELETE' })
      }
      await context.store.delete(`${config.name}:webhookId`)
    },
    async run(context) {
      return [context.payload.body]
    },
  })
}

const registrationEventTrigger = createAmiliaWebhookTrigger({
  name: 'registration_event',
  displayName: 'Registration Event',
  description: 'Triggers when an Amilia activity registration is created, updated, or deleted.',
  contextName: 'Registration',
  sampleData: { Context: 'Registration', Action: 'Create', EventTime: '2026-06-21T12:00:00Z', Payload: { RegistrationId: 'SUB-/DI-/PL-456' } },
})

const waitlistRegistrationEventTrigger = createAmiliaWebhookTrigger({
  name: 'waitlist_registration_event',
  displayName: 'Waitlist Registration Event',
  description: 'Triggers when an Amilia waitlist registration is created, updated, or deleted.',
  contextName: 'WaitListRegistration',
  sampleData: { Context: 'WaitListRegistration', Action: 'Create', EventTime: '2026-06-21T12:00:00Z' },
})

const membershipPurchaseEventTrigger = createAmiliaWebhookTrigger({
  name: 'membership_purchase_event',
  displayName: 'Membership Purchase Event',
  description: 'Triggers when an Amilia membership purchase is created, updated, or deleted.',
  contextName: 'MembershipPurchased',
  sampleData: { Context: 'MembershipPurchased', Action: 'Create', EventTime: '2026-06-21T12:00:00Z' },
})

const facilityBookingEventTrigger = createAmiliaWebhookTrigger({
  name: 'facility_booking_event',
  displayName: 'Facility Booking Event',
  description: 'Triggers when an Amilia facility booking is created, updated, or deleted.',
  contextName: 'FacilityBooking',
  sampleData: { Context: 'FacilityBooking', Action: 'Create', EventTime: '2026-06-21T12:00:00Z' },
})

const activityEventTrigger = createAmiliaWebhookTrigger({
  name: 'activity_event',
  displayName: 'Activity Event',
  description: 'Triggers when an Amilia activity is created, updated, or deleted.',
  contextName: 'Activity',
  sampleData: { Context: 'Activity', Action: 'Update', EventTime: '2026-06-21T12:00:00Z' },
})

export const amilia = createPiece({
  displayName: 'Amilia',
  description: 'Activity, camp, recreation, membership, facility booking, and access operations from Amilia SmartRec.',
  logoUrl: 'https://weavz.io/integrations/amilia.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Amilia Authentication',
    description: 'Use an Amilia bearer JWT token from a dedicated integration account. Optional origin is sent as X-Amilia-Origin.',
    required: true,
    props: {
      token: PieceAuth.SecretText({ displayName: 'Bearer Token', required: true }),
      origin: Property.ShortText({ displayName: 'Origin Header', description: 'Optional value for X-Amilia-Origin, such as an integration email or organization name.', required: false }),
    },
  }),
  actions: [
    listProgramsAction,
    listActivitiesAction,
    listActivityPersonsAction,
    listRegistrationsAction,
    listMembershipsAction,
    listFacilityBookingsAction,
    listAccessScansAction,
    listWebhookSubscriptionsAction,
    createOrUpdateWebhookSubscriptionAction,
    deleteWebhookSubscriptionAction,
  ],
  triggers: [
    registrationEventTrigger,
    waitlistRegistrationEventTrigger,
    membershipPurchaseEventTrigger,
    facilityBookingEventTrigger,
    activityEventTrigger,
  ],
})
