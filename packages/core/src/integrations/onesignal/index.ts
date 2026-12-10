import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://onesignal.com/api/v1'

async function onesignalRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Basic ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`OneSignal API error (${response.status}): ${error}`)
  }
  return response.json()
}

const sendNotificationAction = createAction({
  name: 'send_notification',
  displayName: 'Send Notification',
  description: 'Send a push notification to users',
  requireAuth: true,
  props: {
    appId: Property.ShortText({ displayName: 'App ID', description: 'Your OneSignal app ID', required: true }),
    contents: Property.ShortText({ displayName: 'Message', description: 'The notification message content', required: true }),
    headings: Property.ShortText({ displayName: 'Title', description: 'The notification title', required: false }),
    includedSegments: Property.ShortText({ displayName: 'Included Segments', description: 'Comma-separated segments (e.g., Subscribed Users, Active Users)', required: false }),
    includePlayerIds: Property.LongText({ displayName: 'Player IDs', description: 'Comma-separated player IDs to target specific devices', required: false }),
  },
  async run(context) {
    const { appId, contents, headings, includedSegments, includePlayerIds } = context.propsValue as unknown as {
      appId: string; contents: string; headings?: string; includedSegments?: string; includePlayerIds?: string
    }
    const body: Record<string, unknown> = {
      app_id: appId,
      contents: { en: contents },
    }
    if (headings) body.headings = { en: headings }
    if (includePlayerIds) {
      body.include_player_ids = includePlayerIds.split(',').map(id => id.trim())
    } else {
      body.included_segments = includedSegments
        ? includedSegments.split(',').map(s => s.trim())
        : ['Subscribed Users']
    }
    return onesignalRequest(context.auth as unknown as string, '/notifications', 'POST', body)
  },
})

const listNotificationsAction = createAction({
  name: 'list_notifications',
  displayName: 'List Notifications',
  description: 'List recent notifications sent from your app',
  requireAuth: true,
  props: {
    appId: Property.ShortText({ displayName: 'App ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { appId, limit, offset } = context.propsValue as unknown as { appId: string; limit?: number; offset?: number }
    const params = new URLSearchParams({
      app_id: appId,
      limit: String(limit ?? 50),
      offset: String(offset ?? 0),
    })
    return onesignalRequest(context.auth as unknown as string, `/notifications?${params}`)
  },
})

const listDevicesAction = createAction({
  name: 'list_devices',
  displayName: 'List Devices',
  description: 'List devices/players registered with your app',
  requireAuth: true,
  props: {
    appId: Property.ShortText({ displayName: 'App ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 300 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { appId, limit, offset } = context.propsValue as unknown as { appId: string; limit?: number; offset?: number }
    const params = new URLSearchParams({
      app_id: appId,
      limit: String(limit ?? 300),
      offset: String(offset ?? 0),
    })
    return onesignalRequest(context.auth as unknown as string, `/players?${params}`)
  },
})

const getNotificationAction = createAction({
  name: 'get_notification',
  displayName: 'Get Notification',
  description: 'Get details of a specific notification',
  requireAuth: true,
  props: {
    appId: Property.ShortText({ displayName: 'App ID', required: true }),
    notificationId: Property.ShortText({ displayName: 'Notification ID', required: true }),
  },
  async run(context) {
    const { appId, notificationId } = context.propsValue as unknown as { appId: string; notificationId: string }
    return onesignalRequest(context.auth as unknown as string, `/notifications/${notificationId}?app_id=${appId}`)
  },
})

export const onesignal = createPiece({
  displayName: 'OneSignal',
  description: 'Push notification and in-app messaging service',
  logoUrl: 'https://cdn.activepieces.com/pieces/onesignal.png',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'REST API Key',
    description: 'Your OneSignal REST API key',
    required: true,
  }),
  actions: [sendNotificationAction, listNotificationsAction, listDevicesAction, getNotificationAction],
  triggers: [],
})
