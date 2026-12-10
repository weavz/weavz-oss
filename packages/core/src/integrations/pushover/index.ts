import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.pushover.net/1'

function getAuth(context: { auth: unknown }): { apiToken: string; userKey: string } {
  return context.auth as any
}

async function pushoverRequest(path: string, method = 'GET', body?: Record<string, unknown>) {
  const url = method === 'GET' && body
    ? `${BASE_URL}${path}?${new URLSearchParams(body as Record<string, string>)}`
    : `${BASE_URL}${path}`
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Pushover API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const sendNotificationAction = createAction({
  name: 'send_notification',
  displayName: 'Send Notification',
  description: 'Send a push notification via Pushover',
  requireAuth: true,
  props: {
    message: Property.LongText({ displayName: 'Message', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    priority: Property.StaticDropdown({
      displayName: 'Priority', required: false, defaultValue: '0',
      options: {
        options: [
          { label: 'Lowest', value: '-2' },
          { label: 'Low', value: '-1' },
          { label: 'Normal', value: '0' },
          { label: 'High', value: '1' },
          { label: 'Emergency', value: '2' },
        ],
      },
    }),
    sound: Property.ShortText({ displayName: 'Sound', description: 'Notification sound name', required: false }),
    url: Property.ShortText({ displayName: 'URL', description: 'Supplementary URL to include', required: false }),
    device: Property.ShortText({ displayName: 'Device', description: 'Target device name (leave blank for all devices)', required: false }),
  },
  async run(context) {
    const { message, title, priority, sound, url, device } = context.propsValue as unknown as {
      message: string; title?: string; priority?: string; sound?: string; url?: string; device?: string
    }
    const auth = getAuth(context)
    return pushoverRequest('/messages.json', 'POST', {
      token: auth.apiToken,
      user: auth.userKey,
      message,
      ...(title && { title }),
      ...(priority && { priority: Number(priority) }),
      ...(sound && { sound }),
      ...(url && { url }),
      ...(device && { device }),
    })
  },
})

const validateUserAction = createAction({
  name: 'validate_user',
  displayName: 'Validate User',
  description: 'Validate the user key and API token with Pushover',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = getAuth(context)
    return pushoverRequest('/users/validate.json', 'POST', {
      token: auth.apiToken,
      user: auth.userKey,
    })
  },
})

const getReceiptAction = createAction({
  name: 'get_receipt',
  displayName: 'Get Receipt',
  description: 'Check the status of an emergency priority notification',
  requireAuth: true,
  props: {
    receipt: Property.ShortText({ displayName: 'Receipt', description: 'Receipt ID from an emergency notification', required: true }),
  },
  async run(context) {
    const { receipt } = context.propsValue as unknown as { receipt: string }
    const auth = getAuth(context)
    return pushoverRequest(`/receipts/${receipt}.json?token=${auth.apiToken}`)
  },
})

export const pushover = createPiece({
  displayName: 'Pushover',
  description: 'Simple push notification service for real-time alerts',
  logoUrl: 'https://weavz.io/integrations/pushover.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Pushover API token and user key',
    required: true,
    props: {
      apiToken: Property.ShortText({ displayName: 'API Token', required: true }),
      userKey: Property.ShortText({ displayName: 'User Key', required: true }),
    },
  }),
  actions: [sendNotificationAction, validateUserAction, getReceiptAction],
  triggers: [],
})
