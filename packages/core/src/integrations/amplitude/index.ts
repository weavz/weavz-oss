import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps, secretTextValue } from '../auth-helpers'

const HTTPAPI_URL = 'https://api2.amplitude.com'
const DASHBOARD_URL = 'https://amplitude.com/api/2'

type AmplitudeAuth = {
  apiKey: string
  secretKey?: string
}

function getAmplitudeAuth(auth: unknown): AmplitudeAuth {
  if (typeof auth === 'string') {
    return { apiKey: secretTextValue(auth, 'Amplitude API key') }
  }
  if (auth && typeof auth === 'object' && !Array.isArray(auth) && 'secret_text' in auth) {
    return { apiKey: secretTextValue(auth, 'Amplitude API key') }
  }
  const props = customAuthProps<AmplitudeAuth>(auth, 'Amplitude authentication')
  if (!props.apiKey) throw new Error('Amplitude API key is required.')
  return props
}

function requireSecretKey(auth: AmplitudeAuth): string {
  if (!auth.secretKey) {
    throw new Error('Amplitude Secret Key must be configured on the connection for Dashboard API actions.')
  }
  return auth.secretKey
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object`)
}

async function amplitudeTrack(apiKey: string, body: Record<string, unknown>) {
  const response = await fetch(`${HTTPAPI_URL}/2/httpapi`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, ...body }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Amplitude API error (${response.status}): ${error}`)
  }
  return response.json()
}

async function amplitudeDashboard(apiKey: string, secretKey: string, path: string) {
  const credentials = btoa(`${apiKey}:${secretKey}`)
  const response = await fetch(`${DASHBOARD_URL}${path}`, {
    method: 'GET',
    headers: { 'Authorization': `Basic ${credentials}` },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Amplitude API error (${response.status}): ${error}`)
  }
  return response.json()
}

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Track an event in Amplitude via the HTTP V2 API',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', description: 'Unique user identifier (min 5 characters)', required: false }),
    deviceId: Property.ShortText({ displayName: 'Device ID', description: 'Unique device identifier (min 5 characters)', required: false }),
    eventType: Property.ShortText({ displayName: 'Event Type', required: true }),
    eventProperties: Property.Json({ displayName: 'Event Properties', required: false }),
    userProperties: Property.Json({ displayName: 'User Properties', required: false }),
  },
  async run(context) {
    const { userId, deviceId, eventType, eventProperties, userProperties } = context.propsValue as unknown as {
      userId?: string; deviceId?: string; eventType: string; eventProperties?: Record<string, unknown>; userProperties?: Record<string, unknown>
    }
    if (!userId && !deviceId) {
      throw new Error('Provide either User ID or Device ID')
    }
    const auth = getAmplitudeAuth(context.auth)
    return amplitudeTrack(auth.apiKey, {
      events: [{
        ...(userId && { user_id: userId }),
        ...(deviceId && { device_id: deviceId }),
        event_type: eventType,
        ...(eventProperties && { event_properties: parseJsonObject(eventProperties, 'Event Properties') }),
        ...(userProperties && { user_properties: parseJsonObject(userProperties, 'User Properties') }),
      }],
    })
  },
})

const identifyUserAction = createAction({
  name: 'identify_user',
  displayName: 'Identify User',
  description: 'Set user properties in Amplitude using the identify event type',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    userProperties: Property.Json({ displayName: 'User Properties', description: 'Properties to set on the user via $set operator', required: true }),
  },
  async run(context) {
    const { userId, userProperties } = context.propsValue as unknown as {
      userId: string; userProperties: Record<string, unknown>
    }
    const auth = getAmplitudeAuth(context.auth)
    return amplitudeTrack(auth.apiKey, {
      events: [{
        user_id: userId,
        event_type: '$identify',
        user_properties: { $set: parseJsonObject(userProperties, 'User Properties') },
      }],
    })
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List event types defined in an Amplitude project. Requires the Secret Key configured on the connection.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = getAmplitudeAuth(context.auth)
    return amplitudeDashboard(auth.apiKey, requireSecretKey(auth), '/events/list')
  },
})

const getUserActivityAction = createAction({
  name: 'get_user_activity',
  displayName: 'Get User Activity',
  description: 'Get a user activity stream from Amplitude. Requires the Secret Key configured on the connection.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { userId, limit } = context.propsValue as unknown as {
      userId: string; limit?: number
    }
    const auth = getAmplitudeAuth(context.auth)
    const boundedLimit = Math.min(Math.max(Number(limit ?? 100), 1), 100)
    const params = new URLSearchParams({ user: userId, limit: String(boundedLimit) })
    return amplitudeDashboard(auth.apiKey, requireSecretKey(auth), `/useractivity?${params}`)
  },
})

export const amplitude = createPiece({
  displayName: 'Amplitude',
  description: 'Digital analytics platform for tracking user behavior and product metrics',
  logoUrl: 'https://weavz.io/integrations/amplitude.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Amplitude API Keys',
    description: 'Use the project API Key for ingestion. Add the Secret Key when Dashboard API actions are needed.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', description: 'Amplitude project API key for HTTP V2 ingestion.', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', description: 'Optional Amplitude project Secret Key for Dashboard REST API actions.', required: false }),
    },
  }),
  actions: [trackEventAction, identifyUserAction, listEventsAction, getUserActivityAction],
  triggers: [],
})
