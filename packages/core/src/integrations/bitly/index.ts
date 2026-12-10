import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api-ssl.bitly.com/v4'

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

async function bitlyRequest(token: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`Bitly API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const shortenLinkAction = createAction({
  name: 'shorten_link',
  displayName: 'Shorten Link',
  description: 'Shorten a long URL with Bitly.',
  requireAuth: true,
  props: {
    longUrl: Property.ShortText({ displayName: 'Long URL', required: true }),
    domain: Property.ShortText({ displayName: 'Domain', description: 'Defaults to bit.ly.', required: false }),
    groupGuid: Property.ShortText({ displayName: 'Group GUID', required: false }),
    forceNewLink: Property.Checkbox({ displayName: 'Force New Link', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { longUrl: string; domain?: string; groupGuid?: string; forceNewLink?: boolean }
    return bitlyRequest(context.auth as unknown as string, '/shorten', {
      method: 'POST',
      body: {
        long_url: props.longUrl,
        ...(props.domain ? { domain: props.domain } : {}),
        ...(props.groupGuid ? { group_guid: props.groupGuid } : {}),
        ...(props.forceNewLink !== undefined ? { force_new_link: props.forceNewLink } : {}),
      },
    })
  },
})

const createBitlinkAction = createAction({
  name: 'create_bitlink',
  displayName: 'Create Bitlink',
  description: 'Create a Bitlink with optional title, tags, custom keyword, and expiration.',
  requireAuth: true,
  props: {
    longUrl: Property.ShortText({ displayName: 'Long URL', required: false }),
    bitlinkId: Property.ShortText({ displayName: 'Existing Bitlink ID', description: 'Use domain/hash when adding a keyword to an existing Bitlink.', required: false }),
    domain: Property.ShortText({ displayName: 'Domain', description: 'Defaults to bit.ly.', required: false }),
    groupGuid: Property.ShortText({ displayName: 'Group GUID', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    keyword: Property.ShortText({ displayName: 'Custom Keyword', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    expirationAt: Property.ShortText({ displayName: 'Expiration At', description: 'ISO timestamp accepted by Bitly.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      longUrl?: string; bitlinkId?: string; domain?: string; groupGuid?: string; title?: string; keyword?: string; tags?: string[]; expirationAt?: string
    }
    if (!props.longUrl && !props.bitlinkId) throw new Error('Provide either Long URL or Existing Bitlink ID.')
    return bitlyRequest(context.auth as unknown as string, '/bitlinks', {
      method: 'POST',
      body: {
        ...(props.longUrl ? { long_url: props.longUrl } : {}),
        ...(props.bitlinkId ? { bitlink_id: props.bitlinkId } : {}),
        ...(props.domain ? { domain: props.domain } : {}),
        ...(props.groupGuid ? { group_guid: props.groupGuid } : {}),
        ...(props.title ? { title: props.title } : {}),
        ...(props.keyword ? { keyword: props.keyword } : {}),
        ...(props.tags?.length ? { tags: props.tags } : {}),
        ...(props.expirationAt ? { expiration_at: props.expirationAt } : {}),
      },
    })
  },
})

const getBitlinkAction = createAction({
  name: 'get_bitlink',
  displayName: 'Get Bitlink',
  description: 'Retrieve details for a Bitlink by domain/hash.',
  requireAuth: true,
  props: {
    bitlink: Property.ShortText({ displayName: 'Bitlink', description: 'For example bit.ly/12a4b6c.', required: true }),
  },
  async run(context) {
    const { bitlink } = context.propsValue as unknown as { bitlink: string }
    return bitlyRequest(context.auth as unknown as string, `/bitlinks/${encodeURIComponent(bitlink)}`)
  },
})

const updateBitlinkAction = createAction({
  name: 'update_bitlink',
  displayName: 'Update Bitlink',
  description: 'Update a Bitlink title, tags, archive state, destination, or expiration.',
  requireAuth: true,
  props: {
    bitlink: Property.ShortText({ displayName: 'Bitlink', required: true }),
    longUrl: Property.ShortText({ displayName: 'Long URL', required: false }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
    tags: Property.Array({ displayName: 'Tags', required: false }),
    expirationAt: Property.ShortText({ displayName: 'Expiration At', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { bitlink: string; longUrl?: string; title?: string; archived?: boolean; tags?: string[]; expirationAt?: string }
    return bitlyRequest(context.auth as unknown as string, `/bitlinks/${encodeURIComponent(props.bitlink)}`, {
      method: 'PATCH',
      body: {
        ...(props.longUrl ? { long_url: props.longUrl } : {}),
        ...(props.title ? { title: props.title } : {}),
        ...(props.archived !== undefined ? { archived: props.archived } : {}),
        ...(props.tags?.length ? { tags: props.tags } : {}),
        ...(props.expirationAt ? { expiration_at: props.expirationAt } : {}),
      },
    })
  },
})

const getClicksSummaryAction = createAction({
  name: 'get_clicks_summary',
  displayName: 'Get Clicks Summary',
  description: 'Return total click counts for a Bitlink over a selected time window.',
  requireAuth: true,
  props: {
    bitlink: Property.ShortText({ displayName: 'Bitlink', required: true }),
    unit: Property.StaticDropdown({
      displayName: 'Unit',
      required: false,
      defaultValue: 'day',
      options: { options: ['minute', 'hour', 'day', 'week', 'month'].map(value => ({ label: value, value })) },
    }),
    units: Property.Number({ displayName: 'Units', description: 'Use -1 for all available units.', required: false, defaultValue: -1 }),
    unitReference: Property.ShortText({ displayName: 'Unit Reference', description: 'Optional ISO-8601 timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { bitlink: string; unit?: string; units?: number; unitReference?: string }
    return bitlyRequest(context.auth as unknown as string, `/bitlinks/${encodeURIComponent(props.bitlink)}/clicks/summary`, {
      query: { unit: props.unit ?? 'day', units: props.units ?? -1, unit_reference: props.unitReference },
    })
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Bitly groups available to the authenticated user.',
  requireAuth: true,
  props: {
    organizationGuid: Property.ShortText({ displayName: 'Organization GUID', required: false }),
  },
  async run(context) {
    const { organizationGuid } = context.propsValue as unknown as { organizationGuid?: string }
    return bitlyRequest(context.auth as unknown as string, '/groups', { query: { organization_guid: organizationGuid } })
  },
})

export const bitly = createPiece({
  displayName: 'Bitly',
  description: 'Short links, branded Bitlinks, and link engagement metrics.',
  logoUrl: 'https://weavz.io/integrations/bitly.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Bitly API access token used as a Bearer token for API v4.',
    required: true,
  }),
  actions: [shortenLinkAction, createBitlinkAction, getBitlinkAction, updateBitlinkAction, getClicksSummaryAction, listGroupsAction],
  triggers: [],
})
