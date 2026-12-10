import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const ATTENTIVE_BASE_URL = 'https://api.attentivemobile.com'

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `${path}?${text}` : path
}

async function attentiveRequest(apiKey: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  const response = await fetch(`${ATTENTIVE_BASE_URL}${appendQuery(path, options.query)}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  let data: unknown = { success: response.ok, status: response.status }
  if (text.trim()) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { raw: text }
    }
  }
  if (!response.ok) throw new Error(`Attentive API error (${response.status}): ${text || response.statusText}`)
  return data
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function userFromProps(props: Record<string, unknown>): Record<string, unknown> {
  const user: Record<string, unknown> = {}
  if (props.email) user.email = props.email
  if (props.phone) user.phone = props.phone
  const externalIdentifiers = parseJsonObject(props.externalIdentifiers, 'External Identifiers')
  if (externalIdentifiers) user.externalIdentifiers = externalIdentifiers
  if (Object.keys(user).length === 0) {
    throw new Error('Provide at least one user identifier: email, phone, or external identifiers.')
  }
  return user
}

const subscribeUserAction = createAction({
  name: 'subscribe_user',
  displayName: 'Subscribe User',
  description: 'Opt a user in to Attentive email or SMS subscription messaging. Requires confirmed consent and a compliant sign-up source.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', description: 'E.164 format for SMS, for example +15555550100.', required: false }),
    externalIdentifiers: Property.Json({ displayName: 'External Identifiers', description: 'Optional Attentive externalIdentifiers object.', required: false }),
    signUpSourceId: Property.ShortText({ displayName: 'Sign-Up Source ID', description: 'Required unless locale and subscription type resolve exactly one API opt-in unit.', required: false }),
    locale: Property.Json({ displayName: 'Locale', description: 'Optional locale object used with Subscription Type when no sign-up source ID is supplied.', required: false }),
    subscriptionType: Property.StaticDropdown({
      displayName: 'Subscription Type',
      required: true,
      defaultValue: 'MARKETING',
      options: { options: [{ label: 'Marketing', value: 'MARKETING' }, { label: 'Transactional', value: 'TRANSACTIONAL' }] },
    }),
    singleOptIn: Property.Checkbox({ displayName: 'Single Opt-In', description: 'Only enable when Attentive has approved this consent flow.', required: false, defaultValue: false }),
    confirmConsent: Property.Checkbox({ displayName: 'Confirm Consent', description: 'Confirm the user provided required legal consent for this opt-in.', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    if (props.confirmConsent !== true) throw new Error('Confirm Consent must be checked before creating a subscription.')
    return attentiveRequest(context.auth as unknown as string, '/v1/subscriptions', {
      method: 'POST',
      body: {
        user: userFromProps(props),
        signUpSourceId: props.signUpSourceId || undefined,
        locale: parseJsonObject(props.locale, 'Locale'),
        subscriptionType: props.subscriptionType,
        singleOptIn: props.singleOptIn === true,
      },
    })
  },
})

const unsubscribeUserAction = createAction({
  name: 'unsubscribe_user',
  displayName: 'Unsubscribe User',
  description: 'Unsubscribe a user from Attentive email or SMS subscriptions by exact identifier.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', description: 'E.164 format for SMS, for example +15555550100.', required: false }),
    externalIdentifiers: Property.Json({ displayName: 'External Identifiers', required: false }),
    subscriptions: Property.Json({ displayName: 'Subscriptions', description: 'Optional array of subscription type/channel objects. Omit to unsubscribe all matching subscriptions.', required: false }),
    notification: Property.Json({ displayName: 'Notification Override', required: false }),
    confirmUnsubscribe: Property.Checkbox({ displayName: 'Confirm Unsubscribe', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    if (props.confirmUnsubscribe !== true) throw new Error('Confirm Unsubscribe must be checked before unsubscribing a user.')
    return attentiveRequest(context.auth as unknown as string, '/v1/subscriptions/unsubscribe', {
      method: 'POST',
      body: {
        user: userFromProps(props),
        subscriptions: parseJsonArray(props.subscriptions, 'Subscriptions'),
        notification: parseJsonObject(props.notification, 'Notification Override'),
      },
    })
  },
})

const upsertUserAttributesAction = createAction({
  name: 'upsert_user_attributes',
  displayName: 'Create or Update User Attributes',
  description: 'Create or update one Attentive user with identifiers, attributes, custom properties, and optional subscriptions.',
  requireAuth: true,
  props: {
    identifiers: Property.Json({ displayName: 'Identifiers', description: 'Attentive identifiers object. Avoid duplicate values that could bridge users.', required: true }),
    attributes: Property.Json({ displayName: 'Attributes', required: false }),
    customProperties: Property.Json({ displayName: 'Custom Properties', description: 'Flat object of custom properties. Arrays and maps are not supported by Attentive.', required: false }),
    subscriptions: Property.Json({ displayName: 'Subscriptions', description: 'Optional subscriptions array with compliant sign-up source details.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return attentiveRequest(context.auth as unknown as string, '/v2/user/attributes', {
      method: 'POST',
      body: {
        identifiers: parseJsonObject(props.identifiers, 'Identifiers'),
        attributes: parseJsonObject(props.attributes, 'Attributes'),
        customProperties: parseJsonObject(props.customProperties, 'Custom Properties'),
        subscriptions: parseJsonArray(props.subscriptions, 'Subscriptions'),
      },
    })
  },
})

const setCustomAttributesAction = createAction({
  name: 'set_custom_attributes',
  displayName: 'Set Custom Attributes',
  description: 'Set custom Attentive attributes for one user.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', description: 'E.164 format for SMS, for example +15555550100.', required: false }),
    externalIdentifiers: Property.Json({ displayName: 'External Identifiers', required: false }),
    properties: Property.Json({ displayName: 'Properties', description: 'Flat object of custom attribute values.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return attentiveRequest(context.auth as unknown as string, '/v1/attributes/custom', {
      method: 'POST',
      body: {
        user: userFromProps(props),
        properties: parseJsonObject(props.properties, 'Properties'),
      },
    })
  },
})

const getCustomAttributesAction = createAction({
  name: 'get_custom_attributes',
  displayName: 'Get Custom Attributes',
  description: 'Get custom attributes for one Attentive user by email or phone. Provide exactly one identifier.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', description: 'E.164 format. The plus sign is encoded automatically.', required: false }),
  },
  async run(context) {
    const { email, phone } = context.propsValue as { email?: string; phone?: string }
    if ((email && phone) || (!email && !phone)) throw new Error('Provide exactly one of Email or Phone.')
    return attentiveRequest(context.auth as unknown as string, '/v1/attributes/custom', { query: { email, phone } })
  },
})

const sendCustomEventAction = createAction({
  name: 'send_custom_event',
  displayName: 'Send Custom Event',
  description: 'Send a custom behavioral event to Attentive journeys.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', description: 'E.164 format for SMS, for example +15555550100.', required: false }),
    externalIdentifiers: Property.Json({ displayName: 'External Identifiers', required: false }),
    type: Property.ShortText({ displayName: 'Event Type', required: true }),
    occurredAt: Property.ShortText({ displayName: 'Occurred At', description: 'ISO-8601 timestamp.', required: false }),
    properties: Property.Json({ displayName: 'Properties', description: 'Event properties object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return attentiveRequest(context.auth as unknown as string, '/v1/events/custom', {
      method: 'POST',
      body: {
        user: userFromProps(props),
        type: props.type,
        occurredAt: props.occurredAt || undefined,
        properties: parseJsonObject(props.properties, 'Properties') ?? {},
      },
    })
  },
})

const sendPurchaseEventAction = createAction({
  name: 'send_purchase_event',
  displayName: 'Send Purchase Event',
  description: 'Send an ecommerce purchase event to Attentive.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', description: 'E.164 format for SMS, for example +15555550100.', required: false }),
    externalIdentifiers: Property.Json({ displayName: 'External Identifiers', required: false }),
    orderId: Property.ShortText({ displayName: 'Order ID', required: true }),
    items: Property.Json({ displayName: 'Items', description: 'Array of purchased item objects.', required: true }),
    occurredAt: Property.ShortText({ displayName: 'Occurred At', description: 'ISO-8601 timestamp. Events older than 12 hours may not trigger journeys.', required: false }),
    salesChannel: Property.Json({ displayName: 'Sales Channel', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return attentiveRequest(context.auth as unknown as string, '/v1/events/ecommerce/purchase', {
      method: 'POST',
      body: {
        user: userFromProps(props),
        orderId: props.orderId,
        items: parseJsonArray(props.items, 'Items'),
        occurredAt: props.occurredAt || undefined,
        salesChannel: parseJsonObject(props.salesChannel, 'Sales Channel'),
      },
    })
  },
})

function webhookTrigger(name: string, displayName: string, description: string, sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData,
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      return [context.payload.body]
    },
  })
}

const subscribedTrigger = webhookTrigger('subscribed', 'Subscribed', 'Receives Attentive email.subscribed and sms.subscribed webhook payloads configured in Attentive.', {
  type: 'sms.subscribed',
  timestamp: 1632945178104,
  subscriber: { phone: '+15555555555', email: 'customer@example.com' },
  subscription: { type: 'MARKETING' },
})

const unsubscribedTrigger = webhookTrigger('unsubscribed', 'Unsubscribed', 'Receives Attentive email.unsubscribed and sms.unsubscribed webhook payloads configured in Attentive.', {
  type: 'sms.unsubscribed',
  timestamp: 1632945178104,
  subscriber: { phone: '+15555555555' },
  subscription: { type: 'MARKETING' },
})

const messageLinkClickedTrigger = webhookTrigger('message_link_clicked', 'Message Link Clicked', 'Receives Attentive email.message_link_click and sms.message_link_click webhook payloads configured in Attentive.', {
  type: 'sms.message_link_click',
  timestamp: 1632945178104,
  subscriber: { phone: '+15555555555' },
  message: { channel: 'TEXT' },
})

export const attentive = createPiece({
  displayName: 'Attentive',
  description: 'SMS and email marketing APIs for subscriptions, attributes, custom events, purchases, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/attentive.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMERCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Attentive custom app API key with the required Subscribers, Attributes, Custom Events, and eCommerce permissions.',
    required: true,
  }),
  actions: [
    subscribeUserAction,
    unsubscribeUserAction,
    upsertUserAttributesAction,
    setCustomAttributesAction,
    getCustomAttributesAction,
    sendCustomEventAction,
    sendPurchaseEventAction,
  ],
  triggers: [
    subscribedTrigger,
    unsubscribedTrigger,
    messageLinkClickedTrigger,
  ],
})
