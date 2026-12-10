import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

type JsonRecord = Record<string, unknown>

const BASE_URL = 'https://graph.facebook.com/v25.0'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function accessToken(auth: unknown): string {
  return oauthAccessToken(auth, 'Instagram Business OAuth access token')
}

function safeJsonParse(value: string): unknown {
  if (!value) return { success: true }
  try {
    return JSON.parse(value)
  } catch {
    return { body: value }
  }
}

function cleanPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    throw new Error('Instagram Graph API path must be relative, for example /me/accounts.')
  }
  return trimmed
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(`https://weavz.local${cleanPath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, toGraphValue(value))
  }
  return `${url.pathname}${url.search}`
}

function toGraphValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(item => String(item)).join(',')
  if (isRecord(value)) return JSON.stringify(value)
  return String(value)
}

function formBody(body?: JsonRecord): string | undefined {
  if (!body) return undefined
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, toGraphValue(value))
  }
  const text = params.toString()
  return text || undefined
}

async function graphRequest(
  authOrToken: unknown,
  path: string,
  options: {
    method?: string
    query?: JsonRecord
    body?: JsonRecord
  } = {},
): Promise<any> {
  const method = options.method ?? 'GET'
  const token = typeof authOrToken === 'string' ? authOrToken : accessToken(authOrToken)
  const urlPath = appendQuery(path, { ...(options.query ?? {}), access_token: token })
  const response = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    ...(method !== 'GET' && method !== 'DELETE' ? { body: formBody(options.body) } : {}),
  })
  const text = await response.text()
  const data = safeJsonParse(text)
  if (!response.ok) {
    throw new Error(`Instagram Graph API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

function legacyAccountSelection(value: unknown): { id?: string; accessToken?: string } | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' ? value.id.trim() : undefined
  const accessTokenValue = typeof value.accessToken === 'string'
    ? value.accessToken.trim()
    : typeof value.access_token === 'string'
      ? value.access_token.trim()
      : undefined
  return id || accessTokenValue ? { id, accessToken: accessTokenValue } : null
}

function instagramAccountFromPage(page: JsonRecord): InstagramAccount | null {
  const account = isRecord(page.instagram_business_account) ? page.instagram_business_account : undefined
  const igUserId = typeof account?.id === 'string' ? account.id : undefined
  const token = typeof page.access_token === 'string' ? page.access_token : undefined
  if (!account || !igUserId || !token) return null
  return {
    igUserId,
    accessToken: token,
    pageId: typeof page.id === 'string' ? page.id : undefined,
    pageName: typeof page.name === 'string' ? page.name : undefined,
    username: typeof account.username === 'string' ? account.username : undefined,
    profilePictureUrl: typeof account.profile_picture_url === 'string' ? account.profile_picture_url : undefined,
  }
}

type InstagramAccount = {
  igUserId: string
  accessToken: string
  pageId?: string
  pageName?: string
  username?: string
  profilePictureUrl?: string
}

async function listBusinessAccounts(auth: unknown): Promise<{ accounts: InstagramAccount[]; raw: any }> {
  const raw = await graphRequest(auth, '/me/accounts', {
    query: {
      fields: 'id,name,access_token,tasks,instagram_business_account{id,username,name,profile_picture_url}',
      limit: 100,
    },
  })
  return {
    raw,
    accounts: (Array.isArray(raw?.data) ? raw.data : [])
      .filter(isRecord)
      .map(instagramAccountFromPage)
      .filter((value: InstagramAccount | null): value is InstagramAccount => Boolean(value)),
  }
}

async function resolveAccount(
  auth: unknown,
  input: { page?: unknown; pageId?: string; igUserId?: string; allowUserToken?: boolean },
): Promise<InstagramAccount> {
  const legacy = legacyAccountSelection(input.page)
  const legacyId = legacy?.id
  if (legacyId && legacy?.accessToken) return { igUserId: legacyId, accessToken: legacy.accessToken }

  const pageId = input.pageId?.trim()
  if (pageId) {
    const page = await graphRequest(auth, `/${encodeURIComponent(pageId)}`, {
      query: { fields: 'id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}' },
    })
    if (isRecord(page)) {
      const account = instagramAccountFromPage(page)
      if (account) return account
    }
  }

  const desiredIgUserId = input.igUserId?.trim() || legacyId
  const { accounts } = await listBusinessAccounts(auth)
  const match = desiredIgUserId
    ? accounts.find(account => account.igUserId === desiredIgUserId)
    : accounts[0]
  if (match) return match

  if (desiredIgUserId && input.allowUserToken) {
    return { igUserId: desiredIgUserId, accessToken: accessToken(auth) }
  }

  throw new Error('Could not resolve an Instagram professional account. Provide Page, Page ID, or Instagram User ID connected to a Facebook Page returned by /me/accounts.')
}

function boundedLimit(value: unknown, fallback = 25, max = 100): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.floor(parsed), 1), max)
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}".`)
}

function elementsFrom(data: any): JsonRecord[] {
  if (Array.isArray(data?.data)) return data.data.filter(isRecord)
  if (Array.isArray(data?.elements)) return data.elements.filter(isRecord)
  return []
}

function entityTime(item: JsonRecord, keys = ['timestamp']): number {
  for (const key of keys) {
    const value = item[key]
    if (typeof value === 'string') {
      const parsed = Date.parse(value)
      if (Number.isFinite(parsed)) return parsed
    }
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return 0
}

function csvOrArray(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean).join(',')
  if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean).join(',')
  return undefined
}

async function sleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

async function getContainerStatus(token: string, containerId: string): Promise<any> {
  return graphRequest(token, `/${encodeURIComponent(containerId)}`, {
    query: { fields: 'id,status,status_code' },
  })
}

async function waitForFinished(token: string, containerId: string, checks: number): Promise<any> {
  const capped = Math.min(Math.max(Math.floor(Number(checks) || 0), 0), 5)
  let status = await getContainerStatus(token, containerId)
  for (let i = 0; i < capped && status?.status_code !== 'FINISHED'; i += 1) {
    await sleep(5000)
    status = await getContainerStatus(token, containerId)
  }
  return status
}

async function publishContainer(token: string, igUserId: string, creationId: string): Promise<any> {
  return graphRequest(token, `/${encodeURIComponent(igUserId)}/media_publish`, {
    method: 'POST',
    body: { creation_id: creationId },
  })
}

const accountSelectionProp = Property.Json({
  displayName: 'Page',
  description: 'Legacy Page selection value from older flows, usually { "id": "<ig-user-id>", "accessToken": "<page-token>" }. Use IG User ID or Page ID for new agent-built flows.',
  required: false,
})

const igUserIdProp = Property.ShortText({
  displayName: 'IG User ID',
  description: 'Instagram professional account ID. If omitted, Weavz resolves it from Page or /me/accounts.',
  required: false,
})

const pageIdProp = Property.ShortText({
  displayName: 'Page ID',
  description: 'Facebook Page ID connected to the Instagram professional account.',
  required: false,
})

const mediaFields = 'id,caption,media_type,media_product_type,media_url,permalink,thumbnail_url,timestamp,username,comments_count,like_count'
const commentFields = 'id,text,timestamp,username,like_count,hidden,media,parent_id,replies{id,text,timestamp,username}'

const listBusinessAccountsAction = createAction({
  name: 'list_business_accounts',
  displayName: 'List Business Accounts',
  description: 'List Instagram professional accounts connected to Facebook Pages the user can access.',
  requireAuth: true,
  props: {},
  async run(context) {
    const result = await listBusinessAccounts(context.auth)
    return { data: result.accounts, paging: result.raw?.paging }
  },
})

const getProfileAction = createAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Get an Instagram professional account profile.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    fields: Property.ShortText({
      displayName: 'Fields',
      required: false,
      defaultValue: 'id,username,name,biography,website,followers_count,media_count,profile_picture_url',
    }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; fields?: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}`, {
      query: { fields: props.fields || 'id,username,name,biography,website,followers_count,media_count,profile_picture_url' },
    })
  },
})

const listMediaAction = createAction({
  name: 'list_media',
  displayName: 'List Media',
  description: 'List media for an Instagram professional account.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: mediaFields }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; fields?: string; limit?: number; after?: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      query: {
        fields: props.fields || mediaFields,
        limit: boundedLimit(props.limit),
        after: props.after,
      },
    })
  },
})

const getMediaAction = createAction({
  name: 'get_media',
  displayName: 'Get Media',
  description: 'Get details for an Instagram media object.',
  requireAuth: true,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    fields: Property.ShortText({
      displayName: 'Fields',
      required: false,
      defaultValue: 'id,caption,comments_count,like_count,media_type,media_product_type,media_url,permalink,thumbnail_url,timestamp,username,total_comments_count,total_like_count',
    }),
  },
  async run(context) {
    const props = context.propsValue as { mediaId: string; page?: unknown; pageId?: string; igUserId?: string; fields?: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.mediaId)}`, {
      query: {
        fields: props.fields || 'id,caption,comments_count,like_count,media_type,media_product_type,media_url,permalink,thumbnail_url,timestamp,username,total_comments_count,total_like_count',
      },
    })
  },
})

const createMediaContainerAction = createAction({
  name: 'create_media_container',
  displayName: 'Create Media Container',
  description: 'Create an Instagram media container for a photo, reel, story, carousel item, or carousel parent.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    mediaType: Property.StaticDropdown({
      displayName: 'Media Type',
      required: true,
      defaultValue: 'IMAGE',
      options: {
        options: [
          { label: 'Image', value: 'IMAGE' },
          { label: 'Reel', value: 'REELS' },
          { label: 'Carousel', value: 'CAROUSEL' },
          { label: 'Stories', value: 'STORIES' },
        ],
      },
    }),
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: false }),
    videoUrl: Property.ShortText({ displayName: 'Video URL', required: false }),
    caption: Property.LongText({ displayName: 'Caption', required: false }),
    altText: Property.LongText({ displayName: 'Alt Text', required: false }),
    isCarouselItem: Property.Checkbox({ displayName: 'Is Carousel Item', required: false }),
    children: Property.ShortText({ displayName: 'Children Container IDs', description: 'Comma-separated child container IDs for carousel parent containers.', required: false }),
    shareToFeed: Property.Checkbox({ displayName: 'Share To Feed', required: false }),
    locationId: Property.ShortText({ displayName: 'Location ID', required: false }),
    userTags: Property.Json({ displayName: 'User Tags', required: false }),
    productTags: Property.Json({ displayName: 'Product Tags', required: false }),
    collaborators: Property.Json({ displayName: 'Collaborators', required: false }),
    coverUrl: Property.ShortText({ displayName: 'Cover URL', required: false }),
    audioName: Property.ShortText({ displayName: 'Audio Name', required: false }),
    thumbOffset: Property.Number({ displayName: 'Thumbnail Offset', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      page?: unknown
      pageId?: string
      igUserId?: string
      mediaType: string
      imageUrl?: string
      videoUrl?: string
      caption?: string
      altText?: string
      isCarouselItem?: boolean
      children?: string
      shareToFeed?: boolean
      locationId?: string
      userTags?: unknown
      productTags?: unknown
      collaborators?: unknown
      coverUrl?: string
      audioName?: string
      thumbOffset?: number
    }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      method: 'POST',
      body: {
        media_type: props.mediaType,
        image_url: props.imageUrl,
        video_url: props.videoUrl,
        caption: props.caption,
        alt_text: props.altText,
        is_carousel_item: props.isCarouselItem,
        children: props.children,
        share_to_feed: props.shareToFeed,
        location_id: props.locationId,
        user_tags: props.userTags,
        product_tags: props.productTags,
        collaborators: props.collaborators,
        cover_url: props.coverUrl,
        audio_name: props.audioName,
        thumb_offset: props.thumbOffset,
      },
    })
  },
})

const getContainerStatusAction = createAction({
  name: 'get_container_status',
  displayName: 'Get Container Status',
  description: 'Check the processing status for an Instagram media container.',
  requireAuth: true,
  props: {
    containerId: Property.ShortText({ displayName: 'Container ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
  },
  async run(context) {
    const props = context.propsValue as { containerId: string; page?: unknown; pageId?: string; igUserId?: string }
    const account = await resolveAccount(context.auth, props)
    return getContainerStatus(account.accessToken, props.containerId)
  },
})

const publishMediaAction = createAction({
  name: 'publish_media',
  displayName: 'Publish Media',
  description: 'Publish an Instagram media container that is ready.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    creationId: Property.ShortText({ displayName: 'Creation ID', description: 'Media container ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; creationId: string }
    const account = await resolveAccount(context.auth, props)
    return publishContainer(account.accessToken, account.igUserId, props.creationId)
  },
})

const uploadPhotoAction = createAction({
  name: 'upload_photo',
  displayName: 'Upload Photo',
  description: 'Create and publish a photo to an Instagram professional account. Keeps the legacy action name.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    photo: Property.ShortText({ displayName: 'Photo URL', description: 'A publicly reachable JPG URL.', required: true }),
    caption: Property.LongText({ displayName: 'Caption', required: false }),
    altText: Property.LongText({ displayName: 'Alt Text', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; photo: string; caption?: string; altText?: string }
    const account = await resolveAccount(context.auth, props)
    const container = await graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      method: 'POST',
      body: { image_url: props.photo, caption: props.caption, alt_text: props.altText },
    }) as { id?: string }
    if (!container.id) throw new Error('Instagram did not return a media container ID.')
    const published = await publishContainer(account.accessToken, account.igUserId, container.id)
    return { container, published }
  },
})

const uploadReelAction = createAction({
  name: 'upload_reel',
  displayName: 'Upload Reel',
  description: 'Create a reel container and publish it when processing is already finished, or after a short optional wait. Keeps the legacy action name without a long Worker-blocking poll loop.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    video: Property.ShortText({ displayName: 'Video URL', description: 'A publicly reachable video URL.', required: true }),
    caption: Property.LongText({ displayName: 'Caption', required: false }),
    shareToFeed: Property.Checkbox({ displayName: 'Share To Feed', required: false, defaultValue: true }),
    coverUrl: Property.ShortText({ displayName: 'Cover URL', required: false }),
    waitStatusChecks: Property.Number({ displayName: 'Wait Status Checks', description: 'Optional 5-second status checks before publishing, capped at 5.', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as {
      page?: unknown
      pageId?: string
      igUserId?: string
      video: string
      caption?: string
      shareToFeed?: boolean
      coverUrl?: string
      waitStatusChecks?: number
    }
    const account = await resolveAccount(context.auth, props)
    const container = await graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      method: 'POST',
      body: {
        media_type: 'REELS',
        video_url: props.video,
        caption: props.caption,
        share_to_feed: props.shareToFeed ?? true,
        cover_url: props.coverUrl,
      },
    }) as { id?: string }
    if (!container.id) throw new Error('Instagram did not return a reel container ID.')
    const status = await waitForFinished(account.accessToken, container.id, props.waitStatusChecks ?? 0)
    if (status?.status_code === 'FINISHED') {
      const published = await publishContainer(account.accessToken, account.igUserId, container.id)
      return { container, status, published }
    }
    return {
      container,
      status,
      published: null,
      nextStep: 'Run get_container_status until status_code is FINISHED, then run publish_media with this container id.',
    }
  },
})

const publishPhotoAction = createAction({
  name: 'publish_photo',
  displayName: 'Publish Photo',
  description: 'Create and publish an Instagram photo.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: true }),
    caption: Property.LongText({ displayName: 'Caption', required: false }),
    altText: Property.LongText({ displayName: 'Alt Text', required: false }),
    locationId: Property.ShortText({ displayName: 'Location ID', required: false }),
    userTags: Property.Json({ displayName: 'User Tags', required: false }),
    productTags: Property.Json({ displayName: 'Product Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; imageUrl: string; caption?: string; altText?: string; locationId?: string; userTags?: unknown; productTags?: unknown }
    const account = await resolveAccount(context.auth, props)
    const container = await graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      method: 'POST',
      body: {
        image_url: props.imageUrl,
        caption: props.caption,
        alt_text: props.altText,
        location_id: props.locationId,
        user_tags: props.userTags,
        product_tags: props.productTags,
      },
    }) as { id?: string }
    if (!container.id) throw new Error('Instagram did not return a media container ID.')
    const published = await publishContainer(account.accessToken, account.igUserId, container.id)
    return { container, published }
  },
})

const publishReelAction = createAction({
  name: 'publish_reel',
  displayName: 'Publish Reel',
  description: 'Create a reel container and publish it when ready.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    videoUrl: Property.ShortText({ displayName: 'Video URL', required: true }),
    caption: Property.LongText({ displayName: 'Caption', required: false }),
    shareToFeed: Property.Checkbox({ displayName: 'Share To Feed', required: false, defaultValue: true }),
    collaborators: Property.Json({ displayName: 'Collaborators', required: false }),
    coverUrl: Property.ShortText({ displayName: 'Cover URL', required: false }),
    audioName: Property.ShortText({ displayName: 'Audio Name', required: false }),
    thumbOffset: Property.Number({ displayName: 'Thumbnail Offset', required: false }),
    waitStatusChecks: Property.Number({ displayName: 'Wait Status Checks', description: 'Optional 5-second status checks before publishing, capped at 5.', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as {
      page?: unknown
      pageId?: string
      igUserId?: string
      videoUrl: string
      caption?: string
      shareToFeed?: boolean
      collaborators?: unknown
      coverUrl?: string
      audioName?: string
      thumbOffset?: number
      waitStatusChecks?: number
    }
    const account = await resolveAccount(context.auth, props)
    const container = await graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      method: 'POST',
      body: {
        media_type: 'REELS',
        video_url: props.videoUrl,
        caption: props.caption,
        share_to_feed: props.shareToFeed ?? true,
        collaborators: props.collaborators,
        cover_url: props.coverUrl,
        audio_name: props.audioName,
        thumb_offset: props.thumbOffset,
      },
    }) as { id?: string }
    if (!container.id) throw new Error('Instagram did not return a reel container ID.')
    const status = await waitForFinished(account.accessToken, container.id, props.waitStatusChecks ?? 0)
    if (status?.status_code !== 'FINISHED') {
      return {
        container,
        status,
        published: null,
        nextStep: 'Run get_container_status until status_code is FINISHED, then run publish_media with this container id.',
      }
    }
    const published = await publishContainer(account.accessToken, account.igUserId, container.id)
    return { container, status, published }
  },
})

const publishCarouselAction = createAction({
  name: 'publish_carousel',
  displayName: 'Publish Carousel',
  description: 'Create and publish an Instagram carousel parent from existing child media container IDs.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    children: Property.Json({ displayName: 'Children Container IDs', description: 'Array or comma-separated string of child container IDs.', required: true }),
    caption: Property.LongText({ displayName: 'Caption', required: false }),
    shareToFeed: Property.Checkbox({ displayName: 'Share To Feed', required: false }),
    collaborators: Property.Json({ displayName: 'Collaborators', required: false }),
    locationId: Property.ShortText({ displayName: 'Location ID', required: false }),
    productTags: Property.Json({ displayName: 'Product Tags', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; children: unknown; caption?: string; shareToFeed?: boolean; collaborators?: unknown; locationId?: string; productTags?: unknown }
    const childIds = csvOrArray(props.children)
    if (!childIds) throw new Error('At least one child container ID is required.')
    const account = await resolveAccount(context.auth, props)
    const container = await graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      method: 'POST',
      body: {
        media_type: 'CAROUSEL',
        children: childIds,
        caption: props.caption,
        share_to_feed: props.shareToFeed,
        collaborators: props.collaborators,
        location_id: props.locationId,
        product_tags: props.productTags,
      },
    }) as { id?: string }
    if (!container.id) throw new Error('Instagram did not return a carousel container ID.')
    const published = await publishContainer(account.accessToken, account.igUserId, container.id)
    return { container, published }
  },
})

const deleteMediaAction = createAction({
  name: 'delete_media',
  displayName: 'Delete Media',
  description: 'Delete an Instagram media object when Meta permits removal by the account owner.',
  requireAuth: true,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the media ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaId: string; page?: unknown; pageId?: string; igUserId?: string; confirmation: string }
    requireConfirmation(props.confirmation, `DELETE ${props.mediaId}`)
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.mediaId)}`, { method: 'DELETE' })
  },
})

const setCommentsEnabledAction = createAction({
  name: 'set_comments_enabled',
  displayName: 'Set Comments Enabled',
  description: 'Enable or disable comments on an Instagram media object owned by the connected account.',
  requireAuth: true,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    enabled: Property.Checkbox({ displayName: 'Comments Enabled', required: true, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaId: string; page?: unknown; pageId?: string; igUserId?: string; enabled: boolean }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.mediaId)}`, {
      method: 'POST',
      body: { comment_enabled: props.enabled },
    })
  },
})

const listMediaCommentsAction = createAction({
  name: 'list_media_comments',
  displayName: 'List Media Comments',
  description: 'List comments on an Instagram media object.',
  requireAuth: true,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: commentFields }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { mediaId: string; page?: unknown; pageId?: string; igUserId?: string; fields?: string; limit?: number; after?: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.mediaId)}/comments`, {
      query: {
        fields: props.fields || commentFields,
        limit: boundedLimit(props.limit),
        after: props.after,
      },
    })
  },
})

const createMediaCommentAction = createAction({
  name: 'create_media_comment',
  displayName: 'Create Media Comment',
  description: 'Create a comment on media owned by the connected Instagram professional account.',
  requireAuth: true,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    message: Property.LongText({ displayName: 'Message', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { mediaId: string; page?: unknown; pageId?: string; igUserId?: string; message: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.mediaId)}/comments`, {
      method: 'POST',
      body: { message: props.message },
    })
  },
})

const replyToCommentAction = createAction({
  name: 'reply_to_comment',
  displayName: 'Reply To Comment',
  description: 'Reply to an Instagram comment.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    message: Property.LongText({ displayName: 'Message', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { commentId: string; page?: unknown; pageId?: string; igUserId?: string; message: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.commentId)}/replies`, {
      method: 'POST',
      body: { message: props.message },
    })
  },
})

const listCommentRepliesAction = createAction({
  name: 'list_comment_replies',
  displayName: 'List Comment Replies',
  description: 'List replies on an Instagram comment.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'id,text,timestamp,username,like_count,hidden,parent_id' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const props = context.propsValue as { commentId: string; page?: unknown; pageId?: string; igUserId?: string; fields?: string; limit?: number }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.commentId)}/replies`, {
      query: {
        fields: props.fields || 'id,text,timestamp,username,like_count,hidden,parent_id',
        limit: boundedLimit(props.limit),
      },
    })
  },
})

const hideUnhideCommentAction = createAction({
  name: 'hide_unhide_comment',
  displayName: 'Hide Or Unhide Comment',
  description: 'Hide or unhide an Instagram comment.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    hidden: Property.Checkbox({ displayName: 'Hidden', required: true, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { commentId: string; page?: unknown; pageId?: string; igUserId?: string; hidden: boolean }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.commentId)}`, {
      method: 'POST',
      body: { hide: props.hidden },
    })
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete an Instagram comment when Meta permits removal by the media owner.',
  requireAuth: true,
  props: {
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the comment ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { commentId: string; page?: unknown; pageId?: string; igUserId?: string; confirmation: string }
    requireConfirmation(props.confirmation, `DELETE ${props.commentId}`)
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.commentId)}`, { method: 'DELETE' })
  },
})

const getAccountInsightsAction = createAction({
  name: 'get_account_insights',
  displayName: 'Get Account Insights',
  description: 'Get Instagram account insights metrics.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    metrics: Property.ShortText({ displayName: 'Metrics', required: true, defaultValue: 'impressions,reach,profile_views' }),
    period: Property.StaticDropdown({
      displayName: 'Period',
      required: false,
      options: {
        options: [
          { label: 'Day', value: 'day' },
          { label: 'Week', value: 'week' },
          { label: 'Days 28', value: 'days_28' },
          { label: 'Lifetime', value: 'lifetime' },
        ],
      },
    }),
    since: Property.ShortText({ displayName: 'Since', required: false }),
    until: Property.ShortText({ displayName: 'Until', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; metrics: string; period?: string; since?: string; until?: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/insights`, {
      query: {
        metric: props.metrics,
        period: props.period,
        since: props.since,
        until: props.until,
      },
    })
  },
})

const getMediaInsightsAction = createAction({
  name: 'get_media_insights',
  displayName: 'Get Media Insights',
  description: 'Get Instagram media insights metrics.',
  requireAuth: true,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    metrics: Property.ShortText({ displayName: 'Metrics', required: true, defaultValue: 'impressions,reach,engagement,saved,video_views' }),
  },
  async run(context) {
    const props = context.propsValue as { mediaId: string; page?: unknown; pageId?: string; igUserId?: string; metrics: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(props.mediaId)}/insights`, {
      query: { metric: props.metrics },
    })
  },
})

const getPublishingLimitAction = createAction({
  name: 'get_content_publishing_limit',
  displayName: 'Get Content Publishing Limit',
  description: 'Get Instagram content publishing quota usage and configuration.',
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    since: Property.ShortText({ displayName: 'Since', required: false }),
    fields: Property.ShortText({ displayName: 'Fields', required: false, defaultValue: 'quota_usage,config' }),
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; since?: string; fields?: string }
    const account = await resolveAccount(context.auth, props)
    return graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/content_publishing_limit`, {
      query: {
        fields: props.fields || 'quota_usage,config',
        since: props.since,
      },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Instagram Graph API call. Mutating methods require an exact confirmation string.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative Graph API path, for example /me/accounts.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    confirmation: Property.ShortText({ displayName: 'Mutation Confirmation', description: 'For non-GET calls, type METHOD followed by the path, for example DELETE /123.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      method: string
      path: string
      query?: JsonRecord
      body?: JsonRecord
      page?: unknown
      pageId?: string
      igUserId?: string
      confirmation?: string
    }
    if (props.method !== 'GET') requireConfirmation(props.confirmation, `${props.method} ${props.path}`)
    const token = (props.page || props.pageId || props.igUserId)
      ? (await resolveAccount(context.auth, props)).accessToken
      : accessToken(context.auth)
    return graphRequest(token, props.path, {
      method: props.method,
      query: isRecord(props.query) ? props.query : undefined,
      body: isRecord(props.body) ? props.body : undefined,
    })
  },
})

const newMediaTrigger = createTrigger({
  name: 'new_media',
  displayName: 'New Media',
  description: 'Triggers when the Instagram professional account publishes new media.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
  },
  sampleData: {
    id: '17900000000000000',
    media_type: 'IMAGE',
    permalink: 'https://www.instagram.com/p/example/',
    timestamp: '2026-01-01T12:00:00+0000',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string }
    const account = await resolveAccount(context.auth, props)
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const result = await graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      query: { fields: mediaFields, limit: 100 },
    })
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item) > lastPoll)
  },
})

const newOrUpdatedMediaTrigger = createTrigger({
  name: 'new_or_updated_media',
  displayName: 'New Or Updated Media',
  description: 'Triggers when recently listed Instagram media appears newer than the last poll timestamp.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
  },
  sampleData: {
    id: '17900000000000000',
    media_type: 'REELS',
    timestamp: '2026-01-01T12:00:00+0000',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string }
    const account = await resolveAccount(context.auth, props)
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const result = await graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/media`, {
      query: { fields: mediaFields, limit: 100 },
    })
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item) > lastPoll)
  },
})

const newCommentOnMediaTrigger = createTrigger({
  name: 'new_comment_on_media',
  displayName: 'New Comment On Media',
  description: 'Triggers when a selected Instagram media object receives a new comment.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    mediaId: Property.ShortText({ displayName: 'Media ID', required: true }),
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
  },
  sampleData: {
    id: '18000000000000000',
    text: 'Great post',
    timestamp: '2026-01-01T12:05:00+0000',
    username: 'example',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { mediaId: string; page?: unknown; pageId?: string; igUserId?: string }
    const account = await resolveAccount(context.auth, props)
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const result = await graphRequest(account.accessToken, `/${encodeURIComponent(props.mediaId)}/comments`, {
      query: { fields: commentFields, limit: 100 },
    })
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item) > lastPoll)
  },
})

const publishingLimitNearQuotaTrigger = createTrigger({
  name: 'publishing_limit_near_quota',
  displayName: 'Publishing Limit Near Quota',
  description: 'Triggers when Instagram content publishing quota usage is at or above the configured threshold.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    page: accountSelectionProp,
    pageId: pageIdProp,
    igUserId: igUserIdProp,
    threshold: Property.Number({ displayName: 'Threshold', description: 'Quota usage value that should trigger an event.', required: false, defaultValue: 20 }),
  },
  sampleData: {
    quota_usage: 23,
    threshold: 20,
    config: { quota_total: 25 },
  },
  async onEnable(context) {
    await context.store.put('lastQuotaEvent', '')
  },
  async onDisable(context) {
    await context.store.delete('lastQuotaEvent')
  },
  async run(context) {
    const props = context.propsValue as { page?: unknown; pageId?: string; igUserId?: string; threshold?: number }
    const account = await resolveAccount(context.auth, props)
    const result = await graphRequest(account.accessToken, `/${encodeURIComponent(account.igUserId)}/content_publishing_limit`, {
      query: { fields: 'quota_usage,config' },
    })
    const first = Array.isArray(result?.data) ? result.data[0] : result
    const quotaUsage = Number(first?.quota_usage ?? 0)
    const threshold = Number(props.threshold ?? 20)
    const fingerprint = `${quotaUsage}:${JSON.stringify(first?.config ?? {})}`
    const last = await context.store.get<string>('lastQuotaEvent')
    await context.store.put('lastQuotaEvent', fingerprint)
    if (quotaUsage >= threshold && fingerprint !== last) {
      return [{ ...first, threshold }]
    }
    return []
  },
})

export const instagramBusiness = createPiece({
  displayName: 'Instagram Business',
  description: 'Publish, inspect, moderate, delete, and monitor Instagram professional account content with the Meta Graph API.',
  logoUrl: 'https://weavz.io/integrations/instagram-business.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Facebook OAuth2',
    required: true,
    authUrl: 'https://www.facebook.com/v25.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v25.0/oauth/access_token',
    scope: [
      'instagram_basic',
      'instagram_content_publish',
      'instagram_manage_comments',
      'instagram_manage_insights',
      'pages_show_list',
      'pages_read_engagement',
    ],
  }),
  actions: [
    listBusinessAccountsAction,
    getProfileAction,
    listMediaAction,
    getMediaAction,
    createMediaContainerAction,
    getContainerStatusAction,
    publishMediaAction,
    uploadPhotoAction,
    uploadReelAction,
    publishPhotoAction,
    publishReelAction,
    publishCarouselAction,
    deleteMediaAction,
    setCommentsEnabledAction,
    listMediaCommentsAction,
    createMediaCommentAction,
    replyToCommentAction,
    listCommentRepliesAction,
    hideUnhideCommentAction,
    deleteCommentAction,
    getAccountInsightsAction,
    getMediaInsightsAction,
    getPublishingLimitAction,
    customApiCallAction,
  ],
  triggers: [
    newMediaTrigger,
    newOrUpdatedMediaTrigger,
    newCommentOnMediaTrigger,
    publishingLimitNearQuotaTrigger,
  ],
})
