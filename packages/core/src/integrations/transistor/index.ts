import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type TransistorAuth = {
  apiKey: string
}

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.transistor.fm/v1'

// Official Transistor API docs checked 2026-06-20:
// https://developers.transistor.fm/
// API version/base path: /v1. The API follows JSON:API and accepts JSON or form-encoded bodies.

const authMarkdown = `
## Transistor API setup

Create an API key from the Account Area of your Transistor Dashboard and paste it here.

Transistor authenticates API requests with the \`x-api-key\` HTTP header. This integration uses API-key auth and does not ask for OAuth client credentials.
`

export const transistorAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      description: 'Transistor API key. Sent as the x-api-key request header.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await transistorRequest(getAuth(auth), '')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Transistor API key: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): TransistorAuth {
  if (typeof auth === 'string') return { apiKey: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: TransistorAuth }).props
    : auth as TransistorAuth | undefined
  if (!value?.apiKey) throw new Error('Transistor API key is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function addParam(params: URLSearchParams, key: string, value: unknown) {
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasValue(item)) params.append(key, String(item))
    }
    return
  }
  if (hasValue(value)) params.set(key, String(value))
}

function queryString(params: URLSearchParams): string {
  const query = params.toString()
  return query ? `?${query}` : ''
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) addParam(params, key, value)
  return `${path}${queryString(params)}`
}

function cleanQuery(values: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      const items = value.filter(hasValue)
      if (items.length) cleaned[key] = items
      continue
    }
    cleaned[key] = value
  }
  return cleaned
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function booleanDropdownValue(value: unknown): boolean | undefined {
  if (value === 'true') return true
  if (value === 'false') return false
  return undefined
}

function addFormValue(params: URLSearchParams, key: string, value: unknown) {
  if (hasValue(value)) params.set(key, String(value))
}

function episodeForm(props: JsonObject, includeShowId: boolean): URLSearchParams {
  const params = new URLSearchParams()
  if (includeShowId) addFormValue(params, 'episode[show_id]', props.showId)
  addFormValue(params, 'episode[title]', props.title)
  addFormValue(params, 'episode[summary]', props.summary)
  addFormValue(params, 'episode[description]', props.description)
  addFormValue(params, 'episode[audio_url]', props.audioUrl)
  addFormValue(params, 'episode[author]', props.author)
  addFormValue(params, 'episode[image_url]', props.imageUrl)
  addFormValue(params, 'episode[keywords]', props.keywords)
  addFormValue(params, 'episode[number]', props.number)
  addFormValue(params, 'episode[season]', props.season)
  addFormValue(params, 'episode[type]', props.type)
  addFormValue(params, 'episode[alternate_url]', props.alternateUrl)
  addFormValue(params, 'episode[video_url]', props.videoUrl)
  addFormValue(params, 'episode[explicit]', props.explicit === true ? true : booleanDropdownValue(props.explicit))
  addFormValue(params, 'episode[email_notifications]', booleanDropdownValue(props.emailNotifications))
  addFormValue(params, 'episode[increment_number]', props.incrementNumber === true ? true : undefined)
  return params
}

async function transistorRequest(
  auth: TransistorAuth,
  path: string,
  method = 'GET',
  body?: URLSearchParams | JsonObject,
  queryParams?: JsonObject,
): Promise<unknown> {
  const isForm = body instanceof URLSearchParams
  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers: {
      Accept: 'application/json',
      'x-api-key': auth.apiKey,
      ...(body ? { 'Content-Type': isForm ? 'application/x-www-form-urlencoded' : 'application/json' } : {}),
    },
    ...(body ? { body: isForm ? body.toString() : JSON.stringify(body) } : {}),
  })

  const text = await response.text()
  let parsed: unknown = {}
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown
    } catch {
      parsed = { body: text }
    }
  }

  if (!response.ok) {
    const parsedObject = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as JsonObject : {}
    const retryAfter = response.status === 429 ? ' Transistor blocks access for 10 seconds after a rate-limit response.' : ''
    const message = String(parsedObject.message ?? parsedObject.error ?? parsedObject.detail ?? (text || response.statusText))
    throw new Error(`Transistor API error (${response.status}): ${message}.${retryAfter}`)
  }

  return parsed
}

const pageProps = {
  page: Property.Number({ displayName: 'Page', description: 'Transistor pagination page. Defaults to 0.', required: false, defaultValue: 0 }),
  perPage: Property.Number({ displayName: 'Per Page', description: 'Resources per page. Defaults to 10.', required: false, defaultValue: 10 }),
}

const booleanDropdownOptions = {
  options: [
    { label: 'True', value: 'true' },
    { label: 'False', value: 'false' },
  ],
}

const episodeTypeOptions = {
  options: [
    { label: 'Full', value: 'full' },
    { label: 'Trailer', value: 'trailer' },
    { label: 'Bonus', value: 'bonus' },
  ],
}

const listShowsAction = createAction({
  name: 'list_shows',
  displayName: 'List Shows',
  description: 'List shows available to the API key.',
  auth: transistorAuth,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    private: Property.StaticDropdown({ displayName: 'Private', required: false, options: booleanDropdownOptions }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return transistorRequest(getAuth(context.auth), '/shows', 'GET', undefined, cleanQuery({
      query: props.query,
      private: props.private,
      'pagination[page]': props.page,
      'pagination[per]': props.perPage,
    }))
  },
})

const getShowAction = createAction({
  name: 'get_show',
  displayName: 'Get Show',
  description: 'Retrieve a single Transistor show by ID or slug.',
  auth: transistorAuth,
  props: {
    showId: Property.ShortText({ displayName: 'Show ID or Slug', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { showId: string }
    return transistorRequest(getAuth(context.auth), `/shows/${encodeSegment(props.showId)}`)
  },
})

const listEpisodesAction = createAction({
  name: 'list_episodes',
  displayName: 'List Episodes',
  description: 'List podcast episodes, optionally filtered by show, status, and search query.',
  auth: transistorAuth,
  props: {
    showId: Property.ShortText({ displayName: 'Show ID or Slug', required: false }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Draft', value: 'draft' },
          { label: 'Scheduled', value: 'scheduled' },
          { label: 'Published', value: 'published' },
        ],
      },
    }),
    order: Property.StaticDropdown({
      displayName: 'Order',
      required: false,
      defaultValue: 'desc',
      options: { options: [{ label: 'Newest First', value: 'desc' }, { label: 'Oldest First', value: 'asc' }] },
    }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return transistorRequest(getAuth(context.auth), '/episodes', 'GET', undefined, cleanQuery({
      show_id: props.showId,
      query: props.query,
      status: props.status,
      order: props.order,
      'pagination[page]': props.page,
      'pagination[per]': props.perPage,
    }))
  },
})

const getEpisodeAction = createAction({
  name: 'get_episode',
  displayName: 'Get Episode',
  description: 'Retrieve a single Transistor episode.',
  auth: transistorAuth,
  props: {
    episodeId: Property.ShortText({ displayName: 'Episode ID', required: true }),
    includeShow: Property.Checkbox({ displayName: 'Include Show', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { episodeId: string; includeShow?: boolean }
    return transistorRequest(getAuth(context.auth), `/episodes/${encodeSegment(props.episodeId)}`, 'GET', undefined, props.includeShow ? { 'include[]': ['show'] } : undefined)
  },
})

const createEpisodeDraftAction = createAction({
  name: 'create_episode_draft',
  displayName: 'Create Episode Draft',
  description: 'Create a new draft episode for a Transistor show.',
  auth: transistorAuth,
  props: {
    showId: Property.ShortText({ displayName: 'Show ID or Slug', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    description: Property.LongText({ displayName: 'Description', description: 'Longer episode description. HTML is accepted by Transistor.', required: false }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', description: 'Public audio URL. The local upload authorization workflow is intentionally not included.', required: false }),
    author: Property.ShortText({ displayName: 'Author', required: false }),
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: false }),
    keywords: Property.ShortText({ displayName: 'Keywords', description: 'Comma-separated keywords.', required: false }),
    number: Property.Number({ displayName: 'Episode Number', required: false }),
    season: Property.Number({ displayName: 'Season Number', required: false }),
    type: Property.StaticDropdown({ displayName: 'Episode Type', required: false, defaultValue: 'full', options: episodeTypeOptions }),
    explicit: Property.Checkbox({ displayName: 'Explicit', required: false, defaultValue: false }),
    incrementNumber: Property.Checkbox({ displayName: 'Increment Number', description: 'Automatically set the number to the next episode number of the current season.', required: false, defaultValue: false }),
    alternateUrl: Property.ShortText({ displayName: 'Alternate URL', required: false }),
    videoUrl: Property.ShortText({ displayName: 'Video URL', description: 'YouTube video URL for episode pages.', required: false }),
    emailNotifications: Property.StaticDropdown({ displayName: 'Email Notifications', required: false, options: booleanDropdownOptions }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return transistorRequest(getAuth(context.auth), '/episodes', 'POST', episodeForm(props, true))
  },
})

const updateEpisodeMetadataAction = createAction({
  name: 'update_episode_metadata',
  displayName: 'Update Episode Metadata',
  description: 'Update safe metadata fields for a Transistor episode. Publishing is handled by Transistor separately and is intentionally not included.',
  auth: transistorAuth,
  props: {
    episodeId: Property.ShortText({ displayName: 'Episode ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    summary: Property.LongText({ displayName: 'Summary', required: false }),
    description: Property.LongText({ displayName: 'Description', description: 'Longer episode description. HTML is accepted by Transistor.', required: false }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', description: 'Public audio URL. The local upload authorization workflow is intentionally not included.', required: false }),
    author: Property.ShortText({ displayName: 'Author', required: false }),
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: false }),
    keywords: Property.ShortText({ displayName: 'Keywords', description: 'Comma-separated keywords.', required: false }),
    number: Property.Number({ displayName: 'Episode Number', required: false }),
    season: Property.Number({ displayName: 'Season Number', required: false }),
    type: Property.StaticDropdown({ displayName: 'Episode Type', required: false, options: episodeTypeOptions }),
    explicit: Property.StaticDropdown({ displayName: 'Explicit', required: false, options: booleanDropdownOptions }),
    alternateUrl: Property.ShortText({ displayName: 'Alternate URL', required: false }),
    videoUrl: Property.ShortText({ displayName: 'Video URL', description: 'YouTube video URL for episode pages.', required: false }),
    emailNotifications: Property.StaticDropdown({ displayName: 'Email Notifications', required: false, options: booleanDropdownOptions }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { episodeId: string }
    const body = episodeForm(props, false)
    if (!Array.from(body.keys()).length) throw new Error('At least one episode metadata field is required.')
    return transistorRequest(getAuth(context.auth), `/episodes/${encodeSegment(props.episodeId)}`, 'PATCH', body)
  },
})

const listSubscribersAction = createAction({
  name: 'list_subscribers',
  displayName: 'List Subscribers',
  description: 'List private podcast subscribers for a Transistor show.',
  auth: transistorAuth,
  props: {
    showId: Property.ShortText({ displayName: 'Show ID or Slug', required: true }),
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    activated: Property.StaticDropdown({ displayName: 'Activated', required: false, options: booleanDropdownOptions }),
    ...pageProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return transistorRequest(getAuth(context.auth), '/subscribers', 'GET', undefined, cleanQuery({
      show_id: props.showId,
      query: props.query,
      activated: props.activated,
      'pagination[page]': props.page,
      'pagination[per]': props.perPage,
    }))
  },
})

const getShowAnalyticsAction = createAction({
  name: 'get_show_analytics',
  displayName: 'Get Show Analytics',
  description: 'Get daily download analytics for a Transistor show.',
  auth: transistorAuth,
  props: {
    showId: Property.ShortText({ displayName: 'Show ID or Slug', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Date in dd-mm-yyyy format. Required by Transistor when an end date is provided.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'Date in dd-mm-yyyy format. Required by Transistor when a start date is provided.', required: false }),
    includeShow: Property.Checkbox({ displayName: 'Include Show', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject & { showId: string; includeShow?: boolean }
    return transistorRequest(getAuth(context.auth), `/analytics/${encodeSegment(props.showId)}`, 'GET', undefined, cleanQuery({
      start_date: props.startDate,
      end_date: props.endDate,
      'include[]': props.includeShow ? ['show'] : undefined,
    }))
  },
})

export const transistor = createPiece({
  displayName: 'Transistor.fm',
  description: 'Podcast hosting, private podcasts, episode management, subscribers, and analytics.',
  logoUrl: 'https://transistor.nyc3.digitaloceanspaces.com/logos/navy/transistor-circle-logo.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: transistorAuth,
  actions: [
    listShowsAction,
    getShowAction,
    listEpisodesAction,
    getEpisodeAction,
    createEpisodeDraftAction,
    updateEpisodeMetadataAction,
    listSubscribersAction,
    getShowAnalyticsAction,
  ],
  triggers: [],
})
