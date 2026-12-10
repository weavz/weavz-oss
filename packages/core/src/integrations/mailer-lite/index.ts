import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://connect.mailerlite.com/api'

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function appendQuery(url: URL, query?: Record<string, unknown>) {
  if (!query) return
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text.trim()) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

async function mailerLiteRequest(apiKey: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' && data !== null
      ? ((data as Record<string, unknown>).message ?? (data as Record<string, unknown>).errors)
      : data
    throw new Error(`MailerLite API error (${response.status}): ${JSON.stringify(detail ?? response.statusText)}`)
  }
  return data
}

const listSubscribersAction = createAction({
  name: 'list_subscribers',
  displayName: 'List Subscribers',
  description: 'List MailerLite subscribers with optional status and pagination filters.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Cursor from meta.next_cursor or links.next.', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Unsubscribed', value: 'unsubscribed' },
          { label: 'Unconfirmed', value: 'unconfirmed' },
          { label: 'Bounced', value: 'bounced' },
          { label: 'Junk', value: 'junk' },
        ],
      },
    }),
    includeGroups: Property.Checkbox({ displayName: 'Include Groups', description: 'Include subscriber group memberships.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; cursor?: string; status?: string; includeGroups?: boolean }
    return mailerLiteRequest(secretTextValue(context.auth, 'MailerLite API token'), '/subscribers', {
      query: {
        limit: props.limit ?? 50,
        cursor: props.cursor,
        'filter[status]': props.status,
        include: props.includeGroups ? 'groups' : undefined,
      },
    })
  },
})

const upsertSubscriberAction = createAction({
  name: 'upsert_subscriber',
  displayName: 'Upsert Subscriber',
  description: 'Create or update a MailerLite subscriber.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    fields: Property.Json({ displayName: 'Fields', description: 'Optional field values object.', required: false }),
    groups: Property.Json({ displayName: 'Groups', description: 'Optional array of group IDs.', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional subscriber status accepted by MailerLite.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      email: string; fields?: Record<string, unknown>; groups?: Array<string | number>; status?: string
    }
    return mailerLiteRequest(secretTextValue(context.auth, 'MailerLite API token'), '/subscribers', {
      method: 'POST',
      body: {
        email: props.email,
        ...(props.fields ? { fields: props.fields } : {}),
        ...(Array.isArray(props.groups) && props.groups.length > 0 ? { groups: props.groups } : {}),
        ...(props.status ? { status: props.status } : {}),
      },
    })
  },
})

const getSubscriberAction = createAction({
  name: 'get_subscriber',
  displayName: 'Get Subscriber',
  description: 'Get a MailerLite subscriber by subscriber ID or email address.',
  requireAuth: true,
  props: {
    subscriberIdOrEmail: Property.ShortText({ displayName: 'Subscriber ID or Email', required: true }),
  },
  async run(context) {
    const { subscriberIdOrEmail } = context.propsValue as unknown as { subscriberIdOrEmail: string }
    return mailerLiteRequest(secretTextValue(context.auth, 'MailerLite API token'), `/subscribers/${encodeURIComponent(subscriberIdOrEmail)}`)
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List MailerLite groups.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { limit, page } = context.propsValue as unknown as { limit?: number; page?: number }
    return mailerLiteRequest(secretTextValue(context.auth, 'MailerLite API token'), '/groups', {
      query: { limit: limit ?? 50, page: page ?? 1 },
    })
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List MailerLite campaigns.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    status: Property.ShortText({ displayName: 'Status', description: 'Optional campaign status filter.', required: false }),
    type: Property.ShortText({ displayName: 'Type', description: 'Optional campaign type filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; page?: number; status?: string; type?: string }
    return mailerLiteRequest(secretTextValue(context.auth, 'MailerLite API token'), '/campaigns', {
      query: { limit: props.limit ?? 50, page: props.page ?? 1, 'filter[status]': props.status, 'filter[type]': props.type },
    })
  },
})

export const mailerLite = createPiece({
  displayName: 'MailerLite',
  description: 'Email marketing subscribers, groups, and campaign reporting.',
  logoUrl: 'https://weavz.io/integrations/mailer-lite.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'MailerLite API token from Integrations > API.',
    required: true,
  }),
  actions: [listSubscribersAction, upsertSubscriberAction, getSubscriberAction, listGroupsAction, listCampaignsAction],
  triggers: [],
})
