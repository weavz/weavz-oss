import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

const BASE_URL = 'https://receivers.leadrouter.realgeeks.com'

type RealGeeksAuth = {
  username?: string
  password?: string
  baseUrl?: string
}

type HttpMethod = 'GET' | 'POST' | 'PATCH'

function authProps(auth: unknown): RealGeeksAuth {
  if (auth && typeof auth === 'object' && 'props' in auth) return ((auth as { props?: RealGeeksAuth }).props ?? {}) as RealGeeksAuth
  return (auth ?? {}) as RealGeeksAuth
}

function baseUrl(auth: RealGeeksAuth) {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'Real Geeks base URL', BASE_URL)
}

function encodeSegment(value: string) {
  return encodeURIComponent(value)
}

function sitePath(siteUuid: string, path: string) {
  return `/rest/sites/${encodeSegment(siteUuid)}${path}`
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function realGeeksRequest(auth: unknown, siteUuid: string, path: string, method: HttpMethod = 'GET', body?: Record<string, unknown> | unknown[]) {
  const props = authProps(auth)
  if (!props.username || !props.password) throw new Error('Real Geeks username and password are required.')
  const response = await fetch(`${baseUrl(props)}${sitePath(siteUuid, path)}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${props.username}:${props.password}`)}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) throw new Error(`Real Geeks API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

function headerValue(headers: unknown, name: string) {
  if (!headers || typeof headers !== 'object') return ''
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === target) return Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '')
  }
  return ''
}

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false
  let result = 0
  for (let i = 0; i < a.length; i += 1) result |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return result === 0
}

async function hmacSha256Hex(secret: string, body: string) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(body))
  return bytesToHex(new Uint8Array(signature))
}

async function verifyRealGeeksSignature(secret: string | undefined, payload: { headers?: unknown; rawBody?: unknown; body?: unknown }) {
  if (!secret) return undefined
  const signature = headerValue(payload.headers, 'X-Lead-Router-Signature').toLowerCase()
  const rawBody = typeof payload.rawBody === 'string'
    ? payload.rawBody
    : typeof payload.body === 'string'
      ? payload.body
      : ''
  if (!signature || !rawBody) return false
  const expected = await hmacSha256Hex(secret, rawBody)
  return timingSafeEqual(expected.toLowerCase(), signature)
}

const realGeeksAuth = PieceAuth.CustomAuth({
  displayName: 'Real Geeks Basic Auth',
  description: 'Credentials issued by Real Geeks for the Incoming Leads API.',
  required: true,
  props: {
    username: Property.ShortText({ displayName: 'Username', required: true }),
    password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'Optional override. Defaults to https://receivers.leadrouter.realgeeks.com.',
      required: false,
    }),
  },
})

const createLeadAction = createAction({
  name: 'create_lead',
  displayName: 'Create Lead',
  description: 'Create or upsert a Real Geeks lead through the Incoming Leads API.',
  requireAuth: true,
  props: {
    siteUuid: Property.ShortText({ displayName: 'Site UUID', required: true }),
    source: Property.ShortText({ displayName: 'Source', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    activities: Property.Json({ displayName: 'Activities', description: 'Optional Real Geeks activity array.', required: false }),
    extraFields: Property.Json({ displayName: 'Additional Lead Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      siteUuid: string
      source: string
      firstName?: string
      lastName?: string
      email?: string
      phone?: string
      activities?: unknown[]
      extraFields?: Record<string, unknown>
    }
    return realGeeksRequest(context.auth, props.siteUuid, '/leads', 'POST', {
      source: props.source,
      first_name: props.firstName,
      last_name: props.lastName,
      email: props.email,
      phone: props.phone,
      activities: props.activities,
      ...(props.extraFields ?? {}),
    })
  },
})

const getLeadAction = createAction({
  name: 'get_lead',
  displayName: 'Get Lead',
  description: 'Get a Real Geeks lead by ID, including assignment activities.',
  requireAuth: true,
  props: {
    siteUuid: Property.ShortText({ displayName: 'Site UUID', required: true }),
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
  },
  async run(context) {
    const { siteUuid, leadId } = context.propsValue as unknown as { siteUuid: string; leadId: string }
    return realGeeksRequest(context.auth, siteUuid, `/leads/${encodeSegment(leadId)}`)
  },
})

const updateLeadAction = createAction({
  name: 'update_lead',
  displayName: 'Update Lead',
  description: 'Patch an existing Real Geeks lead. Included activities are appended, not deleted.',
  requireAuth: true,
  props: {
    siteUuid: Property.ShortText({ displayName: 'Site UUID', required: true }),
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    body: Property.Json({ displayName: 'Lead Patch Body', required: true }),
  },
  async run(context) {
    const { siteUuid, leadId, body } = context.propsValue as unknown as { siteUuid: string; leadId: string; body: Record<string, unknown> }
    return realGeeksRequest(context.auth, siteUuid, `/leads/${encodeSegment(leadId)}`, 'PATCH', body)
  },
})

const addActivitiesAction = createAction({
  name: 'add_activities',
  displayName: 'Add Activities',
  description: 'Add one or more Real Geeks activities to an existing lead.',
  requireAuth: true,
  props: {
    siteUuid: Property.ShortText({ displayName: 'Site UUID', required: true }),
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    activities: Property.Json({ displayName: 'Activities', description: 'Array of Real Geeks activity objects.', required: true }),
  },
  async run(context) {
    const { siteUuid, leadId, activities } = context.propsValue as unknown as { siteUuid: string; leadId: string; activities: unknown[] }
    return realGeeksRequest(context.auth, siteUuid, `/leads/${encodeSegment(leadId)}/activities`, 'POST', activities)
  },
})

const assignLeadAction = createAction({
  name: 'assign_lead',
  displayName: 'Assign Lead',
  description: 'Assign a Real Geeks lead to a user by adding the documented was_assigned activity.',
  requireAuth: true,
  props: {
    siteUuid: Property.ShortText({ displayName: 'Site UUID', required: true }),
    leadId: Property.ShortText({ displayName: 'Lead ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
  },
  async run(context) {
    const { siteUuid, leadId, userId, description } = context.propsValue as unknown as {
      siteUuid: string
      leadId: string
      userId: string
      description?: string
    }
    return realGeeksRequest(context.auth, siteUuid, `/leads/${encodeSegment(leadId)}/activities`, 'POST', [{
      type: 'was_assigned',
      user: { id: userId },
      description,
    }])
  },
})

const createPotentialSellerLeadAction = createAction({
  name: 'create_potential_seller_lead',
  displayName: 'Create Potential Seller Lead',
  description: 'Create an anonymous Real Geeks potential seller lead.',
  requireAuth: true,
  props: {
    siteUuid: Property.ShortText({ displayName: 'Site UUID', required: true }),
    body: Property.Json({ displayName: 'Potential Seller Lead Body', required: true }),
  },
  async run(context) {
    const { siteUuid, body } = context.propsValue as unknown as { siteUuid: string; body: Record<string, unknown> }
    return realGeeksRequest(context.auth, siteUuid, '/potential-seller-leads', 'POST', body)
  },
})

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List Real Geeks Lead Manager CRM users for a site.',
  requireAuth: true,
  props: {
    siteUuid: Property.ShortText({ displayName: 'Site UUID', required: true }),
  },
  async run(context) {
    const { siteUuid } = context.propsValue as unknown as { siteUuid: string }
    return realGeeksRequest(context.auth, siteUuid, '/users')
  },
})

function realGeeksWebhookTrigger(name: string, displayName: string, actionFilter: string, sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description: `Receive Real Geeks ${displayName.toLowerCase()} webhook payloads from an Outgoing Leads API destination.`,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {
      secret: Property.ShortText({
        displayName: 'Webhook Secret',
        description: 'Optional Real Geeks destination secret. When raw body is available, Weavz verifies X-Lead-Router-Signature.',
        required: false,
      }),
      requireValidSignature: Property.Checkbox({
        displayName: 'Require Valid Signature',
        description: 'Drop events if the signature is missing or cannot be verified.',
        required: false,
        defaultValue: false,
      }),
    },
    sampleData,
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      const props = context.propsValue as unknown as { secret?: string; requireValidSignature?: boolean }
      const signatureVerified = await verifyRealGeeksSignature(props.secret, context.payload)
      if (props.requireValidSignature && signatureVerified !== true) return []
      const action = headerValue(context.payload.headers, 'X-Lead-Router-Action')
      if (action && action !== actionFilter) return []
      const body = context.payload.body as Record<string, unknown>
      return [{
        ...body,
        _real_geeks_action: action || actionFilter,
        ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
      }]
    },
  })
}

const leadCreatedTrigger = realGeeksWebhookTrigger('lead_created', 'Lead Created', 'created', { id: 'lead-id', source: 'Website' })
const leadUpdatedTrigger = realGeeksWebhookTrigger('lead_updated', 'Lead Updated', 'updated', { id: 'lead-id', email: 'lead@example.com' })
const activityAddedTrigger = realGeeksWebhookTrigger('activity_added', 'Activity Added', 'activity_added', { id: 'lead-id', activities: [{ type: 'visited' }] })
const userUpdatedTrigger = realGeeksWebhookTrigger('user_updated', 'User Updated', 'user_updated', { id: '1111', name: 'Agent Name' })
const integrationEnabledTrigger = realGeeksWebhookTrigger('integration_enabled', 'Integration Enabled', 'integration_enabled', { partner_id: 'acct_123' })

export const realGeeks = createPiece({
  displayName: 'Real Geeks',
  description: 'Real estate lead routing, Lead Manager CRM lead/activity mutations, users, assignments, and signed outgoing lead webhooks.',
  logoUrl: 'https://weavz.io/integrations/real-geeks.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: realGeeksAuth,
  actions: [createLeadAction, getLeadAction, updateLeadAction, addActivitiesAction, assignLeadAction, createPotentialSellerLeadAction, listUsersAction],
  triggers: [leadCreatedTrigger, leadUpdatedTrigger, activityAddedTrigger, userUpdatedTrigger, integrationEnabledTrigger],
})
