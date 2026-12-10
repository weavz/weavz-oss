import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>

const API_BASE_URL = 'https://api.linkedin.com'
const REST_BASE_URL = `${API_BASE_URL}/rest`
const LINKEDIN_VERSION = '202606'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function accessToken(auth: unknown): string {
  return oauthAccessToken(auth, 'LinkedIn OAuth access token')
}

function normalizeUrn(value: string, kind?: 'person' | 'organization'): string {
  const clean = value.trim()
  if (!clean) throw new Error('URN value is required.')
  if (clean.startsWith('urn:li:')) return clean
  if (!kind) return clean
  const id = clean.split(':').pop() || clean
  return `urn:li:${kind}:${id}`
}

function organizationId(value: string): string {
  return value.replace(/^urn:li:(organization|company):/, '').trim()
}

function encodeUrn(value: string): string {
  return encodeURIComponent(value)
}

function listParam(values: string[]): string {
  return `List(${values.filter(Boolean).join(',')})`
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.floor(parsed), min), max)
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(`https://weavz.local${path}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
  return `${url.pathname}${url.search}`
}

function safeJsonParse(value: string): unknown {
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = safeJsonParse(value)
    if (isRecord(parsed)) return parsed
  }
  if (isRecord(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function sanitizeLittleText(text: string): string {
  return text.replace(/[\(*\)\[\]\{\}<>@|~_]/gm, match => `\\${match}`)
}

function decodeBase64Url(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  return atob(padded)
}

function idTokenPayload(auth: unknown): JsonRecord | null {
  const root = isRecord(auth) ? auth : {}
  const data = isRecord(root.data) ? root.data : {}
  const props = isRecord(root.props) ? root.props : {}
  const token = typeof root.id_token === 'string'
    ? root.id_token
    : typeof data.id_token === 'string'
      ? data.id_token
      : typeof props.id_token === 'string'
        ? props.id_token
        : undefined
  const payload = token?.split('.')[1]
  if (!payload) return null
  try {
    const parsed = JSON.parse(decodeBase64Url(payload))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function personUrnFromAuth(auth: unknown, explicitPersonUrn?: string): string {
  if (explicitPersonUrn?.trim()) return normalizeUrn(explicitPersonUrn, 'person')
  const payload = idTokenPayload(auth)
  if (typeof payload?.sub === 'string' && payload.sub.trim()) return `urn:li:person:${payload.sub.trim()}`
  throw new Error('Provide Person URN, or reconnect LinkedIn with OpenID enabled so the connection includes an id_token subject.')
}

function responseHeaders(response: Response): JsonRecord {
  const headers: JsonRecord = {
    status: response.status,
    ok: response.ok,
  }
  for (const key of ['x-restli-id', 'x-linkedin-id', 'location']) {
    const value = response.headers.get(key)
    if (value) headers[key] = value
  }
  return headers
}

async function linkedinRequest(
  auth: unknown,
  path: string,
  options: {
    method?: string
    body?: JsonRecord
    query?: JsonRecord
    rest?: boolean
    extraHeaders?: Record<string, string>
  } = {},
): Promise<any> {
  const method = options.method ?? 'GET'
  const baseUrl = options.rest === false ? API_BASE_URL : REST_BASE_URL
  const response = await fetch(`${baseUrl}${appendQuery(path, options.query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'LinkedIn-Version': LINKEDIN_VERSION,
      'X-Restli-Protocol-Version': '2.0.0',
      ...(options.extraHeaders || {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = safeJsonParse(text)
  if (!response.ok) {
    throw new Error(`LinkedIn API error (${response.status}): ${text || response.statusText}`)
  }
  if (response.status === 204 || data === undefined) return responseHeaders(response)
  return isRecord(data)
    ? { ...data, _headers: responseHeaders(response) }
    : { data, _headers: responseHeaders(response) }
}

async function uploadImage(auth: unknown, ownerUrn: string, file: unknown): Promise<string> {
  const initialized = await linkedinRequest(auth, '/images', {
    method: 'POST',
    query: { action: 'initializeUpload' },
    body: {
      initializeUploadRequest: {
        owner: ownerUrn,
      },
    },
  }) as { value?: { uploadUrl?: string; image?: string } }

  const uploadUrl = initialized.value?.uploadUrl
  const imageUrn = initialized.value?.image
  if (!uploadUrl || !imageUrn) throw new Error('LinkedIn image upload initialization did not return uploadUrl and image URN.')

  const resolved = await resolveFileInput(file, { defaultFilename: 'linkedin-image', defaultMimeType: 'image/jpeg' })
  const uploadResponse = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken(auth)}`,
      'Content-Type': resolved.mimeType || 'application/octet-stream',
    },
    body: new Blob([resolved.bytes], { type: resolved.mimeType || 'application/octet-stream' }),
  })
  if (!uploadResponse.ok) {
    const text = await uploadResponse.text().catch(() => '')
    throw new Error(`LinkedIn image upload error (${uploadResponse.status}): ${text || uploadResponse.statusText}`)
  }
  return imageUrn
}

function postBody(input: {
  authorUrn: string
  commentary: string
  visibility?: string
  feedDistribution?: string
  lifecycleState?: string
  articleUrl?: string
  articleTitle?: string
  articleDescription?: string
  thumbnailUrn?: string
  mediaUrn?: string
  content?: JsonRecord
  reshareContext?: JsonRecord
}): JsonRecord {
  const body: JsonRecord = {
    author: input.authorUrn,
    lifecycleState: input.lifecycleState || 'PUBLISHED',
    commentary: sanitizeLittleText(input.commentary),
    visibility: input.visibility || 'PUBLIC',
    distribution: {
      feedDistribution: input.feedDistribution || 'MAIN_FEED',
    },
    isReshareDisabledByAuthor: false,
  }
  if (input.content && Object.keys(input.content).length > 0) {
    body.content = input.content
  } else if (input.articleUrl) {
    body.content = {
      article: {
        source: input.articleUrl,
        ...(input.articleTitle ? { title: input.articleTitle } : {}),
        ...(input.articleDescription ? { description: input.articleDescription } : {}),
        ...(input.thumbnailUrn ? { thumbnail: input.thumbnailUrn } : {}),
      },
    }
  } else if (input.mediaUrn) {
    body.content = {
      media: {
        id: input.mediaUrn,
      },
    }
  }
  if (input.reshareContext && Object.keys(input.reshareContext).length > 0) {
    body.reshareContext = input.reshareContext
  }
  return body
}

async function createPost(auth: unknown, body: JsonRecord): Promise<any> {
  return linkedinRequest(auth, '/posts', { method: 'POST', body })
}

async function listPostsByAuthor(auth: unknown, authorUrn: string, count?: number, start?: number, sortBy?: string, viewContext?: string): Promise<any> {
  return linkedinRequest(auth, '/posts', {
    query: {
      q: 'author',
      author: authorUrn,
      count: boundedInt(count, 20, 1, 100),
      start: boundedInt(start, 0, 0, 1000000),
      sortBy: sortBy || 'LAST_MODIFIED',
      viewContext: viewContext || 'AUTHOR',
    },
  })
}

function entityTime(value: JsonRecord): number {
  const candidates = [
    value.lastModifiedAt,
    value.createdAt,
    value.publishedAt,
    isRecord(value.created) ? value.created.time : undefined,
    isRecord(value.lastModified) ? value.lastModified.time : undefined,
  ]
  for (const candidate of candidates) {
    const numeric = Number(candidate)
    if (Number.isFinite(numeric)) return numeric
  }
  return 0
}

function elementsFrom(value: unknown): JsonRecord[] {
  if (isRecord(value) && Array.isArray(value.elements)) return value.elements.filter(isRecord)
  return []
}

const visibilityDropdown = Property.StaticDropdown({
  displayName: 'Visibility',
  required: false,
  defaultValue: 'PUBLIC',
  options: {
    options: [
      { label: 'Public', value: 'PUBLIC' },
      { label: 'Connections Only', value: 'CONNECTIONS' },
    ],
  },
})

const feedDistributionDropdown = Property.StaticDropdown({
  displayName: 'Feed Distribution',
  required: false,
  defaultValue: 'MAIN_FEED',
  options: {
    options: [
      { label: 'Main Feed', value: 'MAIN_FEED' },
      { label: 'Dark/Direct Sponsored Content', value: 'NONE' },
    ],
  },
})

const lifecycleStateDropdown = Property.StaticDropdown({
  displayName: 'Lifecycle State',
  required: false,
  defaultValue: 'PUBLISHED',
  options: {
    options: [
      { label: 'Published', value: 'PUBLISHED' },
    ],
  },
})

const reactionTypeDropdown = Property.StaticDropdown({
  displayName: 'Reaction Type',
  required: false,
  defaultValue: 'LIKE',
  options: {
    options: [
      { label: 'Like', value: 'LIKE' },
      { label: 'Celebrate', value: 'PRAISE' },
      { label: 'Love', value: 'EMPATHY' },
      { label: 'Insightful', value: 'INTEREST' },
      { label: 'Support', value: 'APPRECIATION' },
      { label: 'Funny', value: 'ENTERTAINMENT' },
    ],
  },
})

const getCurrentUserAction = createAction({
  name: 'get_current_user',
  displayName: 'Get Current User',
  description: 'Get the authenticated LinkedIn member profile from OpenID Connect userinfo and include decoded id_token claims when present.',
  requireAuth: true,
  props: {},
  async run(context) {
    const userinfo = await linkedinRequest(context.auth, '/v2/userinfo', { rest: false })
    return {
      userinfo,
      idTokenClaims: idTokenPayload(context.auth),
    }
  },
})

const listOrganizationAccessAction = createAction({
  name: 'list_organization_access',
  displayName: 'List Organization Access',
  description: 'List organization ACLs available to the authenticated member.',
  requireAuth: true,
  props: {
    role: Property.StaticDropdown({
      displayName: 'Role',
      required: false,
      defaultValue: 'ADMINISTRATOR',
      options: {
        options: [
          { label: 'Any', value: '' },
          { label: 'Administrator', value: 'ADMINISTRATOR' },
          { label: 'Direct Sponsored Content Poster', value: 'DIRECT_SPONSORED_CONTENT_POSTER' },
          { label: 'Recruiting Poster', value: 'RECRUITING_POSTER' },
          { label: 'Content Administrator', value: 'CONTENT_ADMINISTRATOR' },
        ],
      },
    }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      defaultValue: 'APPROVED',
      options: {
        options: [
          { label: 'Any', value: '' },
          { label: 'Approved', value: 'APPROVED' },
          { label: 'Requested', value: 'REQUESTED' },
          { label: 'Rejected', value: 'REJECTED' },
        ],
      },
    }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { role?: string; state?: string; count?: number; start?: number }
    return linkedinRequest(context.auth, '/organizationAcls', {
      query: {
        q: 'roleAssignee',
        role: props.role || undefined,
        state: props.state || undefined,
        count: boundedInt(props.count, 100, 1, 1000),
        start: boundedInt(props.start, 0, 0, 1000000),
      },
    })
  },
})

const listAdminOrganizationsAction = createAction({
  name: 'list_admin_organizations',
  displayName: 'List Admin Organizations',
  description: 'List organization pages where the authenticated member has an approved admin role, optionally expanding page details.',
  requireAuth: true,
  props: {
    includeDetails: Property.Checkbox({ displayName: 'Include Organization Details', required: false, defaultValue: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { includeDetails?: boolean; count?: number; start?: number }
    const acls = await linkedinRequest(context.auth, '/organizationAcls', {
      query: {
        q: 'roleAssignee',
        role: 'ADMINISTRATOR',
        state: 'APPROVED',
        count: boundedInt(props.count, 100, 1, 1000),
        start: boundedInt(props.start, 0, 0, 1000000),
      },
    })
    if (!props.includeDetails) return acls
    const ids = elementsFrom(acls)
      .map(item => typeof item.organization === 'string' ? organizationId(item.organization) : '')
      .filter(Boolean)
    if (!ids.length) return { acls, organizations: {} }
    const organizations = await linkedinRequest(context.auth, '/organizations', {
      query: { ids: `List(${ids.join(',')})` },
    })
    return { acls, organizations }
  },
})

const getOrganizationAction = createAction({
  name: 'get_organization',
  displayName: 'Get Organization',
  description: 'Get one LinkedIn organization page by numeric ID or organization URN.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization ID or URN', required: true }),
  },
  async run(context) {
    const { organization } = context.propsValue as { organization: string }
    return linkedinRequest(context.auth, `/organizations/${encodeURIComponent(organizationId(organization))}`)
  },
})

const lookupOrganizationsAction = createAction({
  name: 'lookup_organizations',
  displayName: 'Lookup Organizations',
  description: 'Batch lookup LinkedIn organizations by IDs.',
  requireAuth: true,
  props: {
    organizationIds: Property.Array({ displayName: 'Organization IDs', description: 'Numeric organization IDs or organization URNs.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { organizationIds: string[] }
    const ids = props.organizationIds.map(organizationId).filter(Boolean)
    return linkedinRequest(context.auth, '/organizations', { query: { ids: `List(${ids.join(',')})` } })
  },
})

const lookupOrganizationByVanityNameAction = createAction({
  name: 'lookup_organization_by_vanity_name',
  displayName: 'Lookup Organization By Vanity Name',
  description: 'Find an organization by public LinkedIn vanity name.',
  requireAuth: true,
  props: {
    vanityName: Property.ShortText({ displayName: 'Vanity Name', description: 'Example: linkedin', required: true }),
  },
  async run(context) {
    const { vanityName } = context.propsValue as { vanityName: string }
    return linkedinRequest(context.auth, '/organizations', { query: { q: 'vanityName', vanityName } })
  },
})

const createGenericPostAction = createAction({
  name: 'create_post',
  displayName: 'Create Post',
  description: 'Create a LinkedIn post with text, article, media URN, custom content JSON, or reshare context.',
  requireAuth: true,
  props: {
    authorUrn: Property.ShortText({ displayName: 'Author URN', description: 'urn:li:person:* or urn:li:organization:*', required: true }),
    commentary: Property.LongText({ displayName: 'Commentary', required: true }),
    visibility: visibilityDropdown,
    feedDistribution: feedDistributionDropdown,
    lifecycleState: Property.ShortText({ displayName: 'Lifecycle State', description: 'Optional editable lifecycle state, for example PUBLISHED.', required: false }),
    articleUrl: Property.ShortText({ displayName: 'Article URL', required: false }),
    articleTitle: Property.ShortText({ displayName: 'Article Title', required: false }),
    articleDescription: Property.LongText({ displayName: 'Article Description', required: false }),
    mediaUrn: Property.ShortText({ displayName: 'Media/Image URN', description: 'Example: urn:li:image:*', required: false }),
    contentJson: Property.Json({ displayName: 'Content JSON', description: 'Raw Posts API content object. Overrides article/media fields when provided.', required: false }),
    reshareContext: Property.Json({ displayName: 'Reshare Context JSON', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      authorUrn: string
      commentary: string
      visibility?: string
      feedDistribution?: string
      lifecycleState?: string
      articleUrl?: string
      articleTitle?: string
      articleDescription?: string
      mediaUrn?: string
      contentJson?: unknown
      reshareContext?: unknown
    }
    return createPost(context.auth, postBody({
      authorUrn: normalizeUrn(props.authorUrn),
      commentary: props.commentary,
      visibility: props.visibility,
      feedDistribution: props.feedDistribution,
      lifecycleState: props.lifecycleState,
      articleUrl: props.articleUrl,
      articleTitle: props.articleTitle,
      articleDescription: props.articleDescription,
      mediaUrn: props.mediaUrn,
      content: jsonObject(props.contentJson, 'Content JSON'),
      reshareContext: jsonObject(props.reshareContext, 'Reshare Context JSON'),
    }))
  },
})

const createMemberTextPostAction = createAction({
  name: 'create_member_text_post',
  displayName: 'Create Member Text Post',
  description: 'Create a text-only post as the authenticated member or an explicit person URN.',
  requireAuth: true,
  props: {
    personUrn: Property.ShortText({ displayName: 'Person URN', description: 'Optional when the connection has an OpenID id_token.', required: false }),
    commentary: Property.LongText({ displayName: 'Commentary', required: true }),
    visibility: visibilityDropdown,
  },
  async run(context) {
    const props = context.propsValue as { personUrn?: string; commentary: string; visibility?: string }
    return createPost(context.auth, postBody({
      authorUrn: personUrnFromAuth(context.auth, props.personUrn),
      commentary: props.commentary,
      visibility: props.visibility,
    }))
  },
})

const createMemberLinkPostAction = createAction({
  name: 'create_member_link_post',
  displayName: 'Create Member Link Post',
  description: 'Create a member post with an article URL and optional thumbnail image URN.',
  requireAuth: true,
  props: {
    personUrn: Property.ShortText({ displayName: 'Person URN', description: 'Optional when the connection has an OpenID id_token.', required: false }),
    commentary: Property.LongText({ displayName: 'Commentary', required: true }),
    articleUrl: Property.ShortText({ displayName: 'Article URL', required: true }),
    articleTitle: Property.ShortText({ displayName: 'Article Title', required: false }),
    articleDescription: Property.LongText({ displayName: 'Article Description', required: false }),
    thumbnailUrn: Property.ShortText({ displayName: 'Thumbnail Image URN', required: false }),
    visibility: visibilityDropdown,
  },
  async run(context) {
    const props = context.propsValue as {
      personUrn?: string
      commentary: string
      articleUrl: string
      articleTitle?: string
      articleDescription?: string
      thumbnailUrn?: string
      visibility?: string
    }
    return createPost(context.auth, postBody({
      authorUrn: personUrnFromAuth(context.auth, props.personUrn),
      commentary: props.commentary,
      articleUrl: props.articleUrl,
      articleTitle: props.articleTitle,
      articleDescription: props.articleDescription,
      thumbnailUrn: props.thumbnailUrn,
      visibility: props.visibility,
    }))
  },
})

const createOrganizationTextPostAction = createAction({
  name: 'create_organization_text_post',
  displayName: 'Create Organization Text Post',
  description: 'Create a text-only post as a LinkedIn organization page.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization ID or URN', required: true }),
    commentary: Property.LongText({ displayName: 'Commentary', required: true }),
    visibility: visibilityDropdown,
    feedDistribution: feedDistributionDropdown,
  },
  async run(context) {
    const props = context.propsValue as { organization: string; commentary: string; visibility?: string; feedDistribution?: string }
    return createPost(context.auth, postBody({
      authorUrn: normalizeUrn(props.organization, 'organization'),
      commentary: props.commentary,
      visibility: props.visibility,
      feedDistribution: props.feedDistribution,
    }))
  },
})

const createOrganizationLinkPostAction = createAction({
  name: 'create_organization_link_post',
  displayName: 'Create Organization Link Post',
  description: 'Create an organization page post with an article URL and optional thumbnail image URN.',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization ID or URN', required: true }),
    commentary: Property.LongText({ displayName: 'Commentary', required: true }),
    articleUrl: Property.ShortText({ displayName: 'Article URL', required: true }),
    articleTitle: Property.ShortText({ displayName: 'Article Title', required: false }),
    articleDescription: Property.LongText({ displayName: 'Article Description', required: false }),
    thumbnailUrn: Property.ShortText({ displayName: 'Thumbnail Image URN', required: false }),
    visibility: visibilityDropdown,
    feedDistribution: feedDistributionDropdown,
  },
  async run(context) {
    const props = context.propsValue as {
      organization: string
      commentary: string
      articleUrl: string
      articleTitle?: string
      articleDescription?: string
      thumbnailUrn?: string
      visibility?: string
      feedDistribution?: string
    }
    return createPost(context.auth, postBody({
      authorUrn: normalizeUrn(props.organization, 'organization'),
      commentary: props.commentary,
      articleUrl: props.articleUrl,
      articleTitle: props.articleTitle,
      articleDescription: props.articleDescription,
      thumbnailUrn: props.thumbnailUrn,
      visibility: props.visibility,
      feedDistribution: props.feedDistribution,
    }))
  },
})

const uploadImageAction = createAction({
  name: 'upload_image',
  displayName: 'Upload Image',
  description: 'Upload an image to LinkedIn and return its reusable urn:li:image:* asset URN.',
  requireAuth: true,
  props: {
    ownerUrn: Property.ShortText({ displayName: 'Owner URN', description: 'urn:li:person:* or urn:li:organization:*', required: true }),
    image: Property.File({ displayName: 'Image', description: 'File URL, data URL, base64 payload, Blob, or inline file object.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { ownerUrn: string; image: unknown }
    const imageUrn = await uploadImage(context.auth, normalizeUrn(props.ownerUrn), props.image)
    return { imageUrn }
  },
})

const createShareUpdateAction = createAction({
  name: 'create_share_update',
  displayName: 'Create Share Update',
  description: 'Compatibility action: create a member share update using LinkedIn Posts API.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    visibility: visibilityDropdown,
    imageUrl: Property.File({ displayName: 'Image', description: 'Optional image file or URL to upload before posting.', required: false }),
    link: Property.ShortText({ displayName: 'Content - URL', required: false }),
    linkTitle: Property.ShortText({ displayName: 'Content - Title', required: false }),
    linkDescription: Property.LongText({ displayName: 'Content - Description', required: false }),
    personUrn: Property.ShortText({ displayName: 'Person URN', description: 'Optional when the connection has an OpenID id_token.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      text: string
      visibility?: string
      imageUrl?: unknown
      link?: string
      linkTitle?: string
      linkDescription?: string
      personUrn?: string
    }
    const authorUrn = personUrnFromAuth(context.auth, props.personUrn)
    const imageUrn = props.imageUrl ? await uploadImage(context.auth, authorUrn, props.imageUrl) : undefined
    return createPost(context.auth, postBody({
      authorUrn,
      commentary: props.text,
      visibility: props.visibility,
      articleUrl: props.link,
      articleTitle: props.linkTitle,
      articleDescription: props.linkDescription,
      thumbnailUrn: props.link ? imageUrn : undefined,
      mediaUrn: props.link ? undefined : imageUrn,
    }))
  },
})

const createCompanyUpdateAction = createAction({
  name: 'create_company_update',
  displayName: 'Create Company Update',
  description: 'Compatibility action: create an organization page update using LinkedIn Posts API.',
  requireAuth: true,
  props: {
    company: Property.ShortText({ displayName: 'Company Page ID or URN', required: true }),
    imageUrl: Property.File({ displayName: 'Image', description: 'Optional image file or URL to upload before posting.', required: false }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    link: Property.ShortText({ displayName: 'Content - URL', required: false }),
    linkTitle: Property.ShortText({ displayName: 'Content - Title', required: false }),
    linkDescription: Property.LongText({ displayName: 'Content - Description', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      company: string
      imageUrl?: unknown
      text: string
      link?: string
      linkTitle?: string
      linkDescription?: string
    }
    const authorUrn = normalizeUrn(props.company, 'organization')
    const imageUrn = props.imageUrl ? await uploadImage(context.auth, authorUrn, props.imageUrl) : undefined
    return createPost(context.auth, postBody({
      authorUrn,
      commentary: props.text,
      visibility: 'PUBLIC',
      articleUrl: props.link,
      articleTitle: props.linkTitle,
      articleDescription: props.linkDescription,
      thumbnailUrn: props.link ? imageUrn : undefined,
      mediaUrn: props.link ? undefined : imageUrn,
    }))
  },
})

const getPostAction = createAction({
  name: 'get_post',
  displayName: 'Get Post',
  description: 'Get a LinkedIn post by share or UGC post URN.',
  requireAuth: true,
  props: {
    postUrn: Property.ShortText({ displayName: 'Post URN', required: true }),
    viewContext: Property.StaticDropdown({
      displayName: 'View Context',
      required: false,
      defaultValue: 'AUTHOR',
      options: { options: [{ label: 'Author', value: 'AUTHOR' }, { label: 'Reader', value: 'READER' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { postUrn: string; viewContext?: string }
    return linkedinRequest(context.auth, `/posts/${encodeUrn(props.postUrn)}`, {
      query: { viewContext: props.viewContext || 'AUTHOR' },
    })
  },
})

const batchGetPostsAction = createAction({
  name: 'batch_get_posts',
  displayName: 'Batch Get Posts',
  description: 'Get multiple LinkedIn posts by URN.',
  requireAuth: true,
  props: {
    postUrns: Property.Array({ displayName: 'Post URNs', required: true }),
    viewContext: Property.StaticDropdown({
      displayName: 'View Context',
      required: false,
      defaultValue: 'AUTHOR',
      options: { options: [{ label: 'Author', value: 'AUTHOR' }, { label: 'Reader', value: 'READER' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { postUrns: string[]; viewContext?: string }
    return linkedinRequest(context.auth, '/posts', {
      query: { ids: listParam(props.postUrns), viewContext: props.viewContext || 'AUTHOR' },
      extraHeaders: { 'X-RestLi-Method': 'BATCH_GET' },
    })
  },
})

const listPostsByAuthorAction = createAction({
  name: 'list_posts_by_author',
  displayName: 'List Posts By Author',
  description: 'List posts authored by a member or organization.',
  requireAuth: true,
  props: {
    authorUrn: Property.ShortText({ displayName: 'Author URN', description: 'urn:li:person:* or urn:li:organization:*', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      defaultValue: 'LAST_MODIFIED',
      options: { options: [{ label: 'Last Modified', value: 'LAST_MODIFIED' }, { label: 'Created', value: 'CREATED' }] },
    }),
    viewContext: Property.StaticDropdown({
      displayName: 'View Context',
      required: false,
      defaultValue: 'AUTHOR',
      options: { options: [{ label: 'Author', value: 'AUTHOR' }, { label: 'Reader', value: 'READER' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as { authorUrn: string; count?: number; start?: number; sortBy?: string; viewContext?: string }
    return listPostsByAuthor(context.auth, normalizeUrn(props.authorUrn), props.count, props.start, props.sortBy, props.viewContext)
  },
})

const deletePostAction = createAction({
  name: 'delete_post',
  displayName: 'Delete Post',
  description: 'Delete a LinkedIn post by URN. LinkedIn treats repeat deletions as idempotent.',
  requireAuth: true,
  props: {
    postUrn: Property.ShortText({ displayName: 'Post URN', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the exact post URN.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { postUrn: string; confirmation: string }
    if (props.confirmation !== `DELETE ${props.postUrn}`) throw new Error('Confirmation must match DELETE {Post URN}.')
    return linkedinRequest(context.auth, `/posts/${encodeUrn(props.postUrn)}`, { method: 'DELETE' })
  },
})

const updatePostAction = createAction({
  name: 'update_post',
  displayName: 'Update Post',
  description: 'Partially update editable LinkedIn post fields such as commentary, lifecycle state, call-to-action, landing page, or ad context.',
  requireAuth: true,
  props: {
    postUrn: Property.ShortText({ displayName: 'Post URN', required: true }),
    commentary: Property.LongText({ displayName: 'Commentary', required: false }),
    lifecycleState: lifecycleStateDropdown,
    contentCallToActionLabel: Property.ShortText({ displayName: 'Content Call To Action Label', description: 'Example: LEARN_MORE.', required: false }),
    contentLandingPage: Property.ShortText({ displayName: 'Content Landing Page', required: false }),
    adContextPatch: Property.Json({ displayName: 'Ad Context Patch JSON', description: 'Optional patch object for adContext.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type UPDATE followed by the exact post URN.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as {
      postUrn: string
      commentary?: string
      lifecycleState?: string
      contentCallToActionLabel?: string
      contentLandingPage?: string
      adContextPatch?: unknown
      confirmation: string
    }
    if (props.confirmation !== `UPDATE ${props.postUrn}`) throw new Error('Confirmation must match UPDATE {Post URN}.')
    const set: JsonRecord = {}
    if (props.commentary) set.commentary = sanitizeLittleText(props.commentary)
    if (props.lifecycleState) set.lifecycleState = props.lifecycleState
    if (props.contentCallToActionLabel) set.contentCallToActionLabel = props.contentCallToActionLabel
    if (props.contentLandingPage) set.contentLandingPage = props.contentLandingPage
    const adContext = jsonObject(props.adContextPatch, 'Ad Context Patch JSON')
    if (!Object.keys(set).length && !Object.keys(adContext).length) throw new Error('Provide at least one field to update.')
    return linkedinRequest(context.auth, `/posts/${encodeUrn(props.postUrn)}`, {
      method: 'POST',
      body: {
        patch: {
          ...(Object.keys(set).length ? { $set: set } : {}),
          ...(Object.keys(adContext).length ? { adContext } : {}),
        },
      },
      extraHeaders: { 'X-RestLi-Method': 'PARTIAL_UPDATE' },
    })
  },
})

const listCommentsAction = createAction({
  name: 'list_comments',
  displayName: 'List Comments',
  description: 'List comments on a share, UGC post, or parent comment URN.',
  requireAuth: true,
  props: {
    targetUrn: Property.ShortText({ displayName: 'Target URN', description: 'share, ugcPost, activity, or comment URN.', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { targetUrn: string; count?: number; start?: number }
    return linkedinRequest(context.auth, `/socialActions/${encodeUrn(props.targetUrn)}/comments`, {
      query: {
        count: boundedInt(props.count, 20, 1, 100),
        start: boundedInt(props.start, 0, 0, 1000000),
      },
    })
  },
})

const getCommentAction = createAction({
  name: 'get_comment',
  displayName: 'Get Comment',
  description: 'Get one comment by parent target URN and comment ID.',
  requireAuth: true,
  props: {
    targetUrn: Property.ShortText({ displayName: 'Target URN', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { targetUrn: string; commentId: string }
    return linkedinRequest(context.auth, `/socialActions/${encodeUrn(props.targetUrn)}/comments/${encodeURIComponent(props.commentId)}`)
  },
})

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Create a comment or nested reply on a LinkedIn post/comment target.',
  requireAuth: true,
  props: {
    targetUrn: Property.ShortText({ displayName: 'Target URN', description: 'share, ugcPost, activity, or parent comment URN used in the URL.', required: true }),
    actorUrn: Property.ShortText({ displayName: 'Actor URN', description: 'urn:li:person:* or urn:li:organization:*', required: true }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    objectUrn: Property.ShortText({ displayName: 'Object URN', description: 'Optional object field. Defaults to Target URN.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { targetUrn: string; actorUrn: string; message: string; objectUrn?: string }
    return linkedinRequest(context.auth, `/socialActions/${encodeUrn(props.targetUrn)}/comments`, {
      method: 'POST',
      body: {
        actor: normalizeUrn(props.actorUrn),
        object: props.objectUrn ? normalizeUrn(props.objectUrn) : normalizeUrn(props.targetUrn),
        message: { text: props.message },
      },
    })
  },
})

const deleteCommentAction = createAction({
  name: 'delete_comment',
  displayName: 'Delete Comment',
  description: 'Delete a LinkedIn comment by target URN and comment ID.',
  requireAuth: true,
  props: {
    targetUrn: Property.ShortText({ displayName: 'Target URN', required: true }),
    commentId: Property.ShortText({ displayName: 'Comment ID', required: true }),
    actorUrn: Property.ShortText({ displayName: 'Actor URN', description: 'Required by LinkedIn when deleting as an organization.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the exact comment ID.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { targetUrn: string; commentId: string; actorUrn?: string; confirmation: string }
    if (props.confirmation !== `DELETE ${props.commentId}`) throw new Error('Confirmation must match DELETE {Comment ID}.')
    return linkedinRequest(context.auth, `/socialActions/${encodeUrn(props.targetUrn)}/comments/${encodeURIComponent(props.commentId)}`, {
      method: 'DELETE',
      query: { actor: props.actorUrn ? normalizeUrn(props.actorUrn) : undefined },
    })
  },
})

const listReactionsAction = createAction({
  name: 'list_reactions',
  displayName: 'List Reactions',
  description: 'List reactions on a share, UGC post, activity, or comment URN.',
  requireAuth: true,
  props: {
    entityUrn: Property.ShortText({ displayName: 'Entity URN', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 20 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { entityUrn: string; count?: number; start?: number }
    return linkedinRequest(context.auth, `/reactions/(entity:${encodeUrn(props.entityUrn)})`, {
      query: {
        q: 'entity',
        sort: '(value:REVERSE_CHRONOLOGICAL)',
        count: boundedInt(props.count, 20, 1, 100),
        start: boundedInt(props.start, 0, 0, 1000000),
      },
    })
  },
})

const getSocialMetadataAction = createAction({
  name: 'get_social_metadata',
  displayName: 'Get Social Metadata',
  description: 'Get comment/reaction summary and comments state for a LinkedIn post or comment URN.',
  requireAuth: true,
  props: {
    entityUrn: Property.ShortText({ displayName: 'Entity URN', required: true }),
  },
  async run(context) {
    const { entityUrn } = context.propsValue as { entityUrn: string }
    return linkedinRequest(context.auth, `/socialMetadata/${encodeUrn(entityUrn)}`)
  },
})

const batchGetSocialMetadataAction = createAction({
  name: 'batch_get_social_metadata',
  displayName: 'Batch Get Social Metadata',
  description: 'Get social metadata for multiple LinkedIn post or comment URNs.',
  requireAuth: true,
  props: {
    entityUrns: Property.Array({ displayName: 'Entity URNs', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { entityUrns: string[] }
    return linkedinRequest(context.auth, '/socialMetadata', {
      query: { ids: listParam(props.entityUrns) },
      extraHeaders: { 'X-RestLi-Method': 'BATCH_GET' },
    })
  },
})

const setCommentsStateAction = createAction({
  name: 'set_comments_state',
  displayName: 'Set Comments State',
  description: 'Open or close comments on a LinkedIn post thread. Closing comments deletes existing comments according to LinkedIn behavior.',
  requireAuth: true,
  props: {
    threadUrn: Property.ShortText({ displayName: 'Thread URN', description: 'Share or UGC post URN. Comment URNs are not accepted by LinkedIn for this action.', required: true }),
    actorUrn: Property.ShortText({ displayName: 'Actor URN', description: 'urn:li:person:* or urn:li:organization:*', required: true }),
    commentsState: Property.StaticDropdown({
      displayName: 'Comments State',
      required: true,
      defaultValue: 'OPEN',
      options: { options: [{ label: 'Open', value: 'OPEN' }, { label: 'Closed', value: 'CLOSED' }] },
    }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type SET followed by the exact thread URN.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { threadUrn: string; actorUrn: string; commentsState: string; confirmation: string }
    if (props.confirmation !== `SET ${props.threadUrn}`) throw new Error('Confirmation must match SET {Thread URN}.')
    return linkedinRequest(context.auth, `/socialMetadata/${encodeUrn(props.threadUrn)}`, {
      method: 'POST',
      query: { actor: normalizeUrn(props.actorUrn) },
      body: {
        patch: {
          $set: {
            commentsState: props.commentsState,
          },
        },
      },
      extraHeaders: { 'X-RestLi-Method': 'PARTIAL_UPDATE' },
    })
  },
})

const getReactionAction = createAction({
  name: 'get_reaction',
  displayName: 'Get Reaction',
  description: 'Get the reaction from an actor to an entity.',
  requireAuth: true,
  props: {
    actorUrn: Property.ShortText({ displayName: 'Actor URN', required: true }),
    entityUrn: Property.ShortText({ displayName: 'Entity URN', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { actorUrn: string; entityUrn: string }
    return linkedinRequest(context.auth, `/reactions/(actor:${encodeUrn(normalizeUrn(props.actorUrn))},entity:${encodeUrn(normalizeUrn(props.entityUrn))})`)
  },
})

const createReactionAction = createAction({
  name: 'create_reaction',
  displayName: 'Create Reaction',
  description: 'React to a LinkedIn post or comment as a member or organization.',
  requireAuth: true,
  props: {
    actorUrn: Property.ShortText({ displayName: 'Actor URN', required: true }),
    entityUrn: Property.ShortText({ displayName: 'Entity URN', required: true }),
    reactionType: reactionTypeDropdown,
  },
  async run(context) {
    const props = context.propsValue as { actorUrn: string; entityUrn: string; reactionType?: string }
    return linkedinRequest(context.auth, '/reactions', {
      method: 'POST',
      query: { actor: normalizeUrn(props.actorUrn) },
      body: {
        root: normalizeUrn(props.entityUrn),
        reactionType: props.reactionType || 'LIKE',
      },
    })
  },
})

const deleteReactionAction = createAction({
  name: 'delete_reaction',
  displayName: 'Delete Reaction',
  description: 'Delete a reaction from an actor to an entity.',
  requireAuth: true,
  props: {
    actorUrn: Property.ShortText({ displayName: 'Actor URN', required: true }),
    entityUrn: Property.ShortText({ displayName: 'Entity URN', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the exact entity URN.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { actorUrn: string; entityUrn: string; confirmation: string }
    if (props.confirmation !== `DELETE ${props.entityUrn}`) throw new Error('Confirmation must match DELETE {Entity URN}.')
    return linkedinRequest(context.auth, `/reactions/(actor:${encodeUrn(normalizeUrn(props.actorUrn))},entity:${encodeUrn(normalizeUrn(props.entityUrn))})`, {
      method: 'DELETE',
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom LinkedIn REST or API request with the connected OAuth token.',
  requireAuth: true,
  props: {
    base: Property.StaticDropdown({
      displayName: 'Base',
      required: false,
      defaultValue: 'rest',
      options: { options: [{ label: 'REST API', value: 'rest' }, { label: 'API root', value: 'api' }] },
    }),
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
    path: Property.ShortText({ displayName: 'Path', description: 'Example: /posts or /v2/userinfo when Base is API root.', required: true }),
    query: Property.Json({ displayName: 'Query JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    confirmation: Property.ShortText({ displayName: 'Mutation Confirmation', description: 'Required for POST/PUT/PATCH/DELETE: type RUN.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      base?: string
      method: string
      path: string
      query?: unknown
      body?: unknown
      confirmation?: string
    }
    if (props.method !== 'GET' && props.confirmation !== 'RUN') {
      throw new Error('Custom mutation requests require Mutation Confirmation set to RUN.')
    }
    return linkedinRequest(context.auth, props.path.startsWith('/') ? props.path : `/${props.path}`, {
      method: props.method,
      query: jsonObject(props.query, 'Query JSON'),
      body: jsonObject(props.body, 'Body JSON'),
      rest: props.base !== 'api',
    })
  },
})

const newPostByAuthorTrigger = createTrigger({
  name: 'new_post_by_author',
  displayName: 'New Post By Author',
  description: 'Triggers when a member or organization author publishes a new or recently modified post.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    authorUrn: Property.ShortText({ displayName: 'Author URN', required: true }),
  },
  sampleData: {
    id: 'urn:li:share:6876614985750310912',
    author: 'urn:li:organization:2414183',
    commentary: 'New LinkedIn post',
    lifecycleState: 'PUBLISHED',
    lastModifiedAt: 1710000000000,
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const props = context.propsValue as { authorUrn: string }
    const result = await listPostsByAuthor(context.auth, normalizeUrn(props.authorUrn), 50, 0, 'LAST_MODIFIED', 'AUTHOR')
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item) > lastPoll)
  },
})

const newOrganizationPostTrigger = createTrigger({
  name: 'new_organization_post',
  displayName: 'New Organization Post',
  description: 'Triggers when a LinkedIn organization page publishes a new or recently modified post.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization ID or URN', required: true }),
  },
  sampleData: {
    id: 'urn:li:share:6876614985750310912',
    author: 'urn:li:organization:2414183',
    commentary: 'New organization post',
    lifecycleState: 'PUBLISHED',
    lastModifiedAt: 1710000000000,
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const props = context.propsValue as { organization: string }
    const authorUrn = normalizeUrn(props.organization, 'organization')
    const result = await listPostsByAuthor(context.auth, authorUrn, 50, 0, 'LAST_MODIFIED', 'AUTHOR')
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item) > lastPoll)
  },
})

const newCommentTrigger = createTrigger({
  name: 'new_comment',
  displayName: 'New Comment',
  description: 'Triggers when a new comment appears on a LinkedIn post or parent comment.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    targetUrn: Property.ShortText({ displayName: 'Target URN', required: true }),
  },
  sampleData: {
    id: '70172482676457473',
    actor: 'urn:li:person:f49f2kf0',
    message: { text: 'New comment' },
    created: { time: 1710000000000 },
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const props = context.propsValue as { targetUrn: string }
    const result = await linkedinRequest(context.auth, `/socialActions/${encodeUrn(props.targetUrn)}/comments`, { query: { count: 100 } })
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item) > lastPoll)
  },
})

const newReactionTrigger = createTrigger({
  name: 'new_reaction',
  displayName: 'New Reaction',
  description: 'Triggers when a new reaction appears on a LinkedIn post or comment.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    entityUrn: Property.ShortText({ displayName: 'Entity URN', required: true }),
  },
  sampleData: {
    id: 'urn:li:reaction:(urn:li:person:A8xe03Qt10,urn:li:activity:6666)',
    reactionType: 'LIKE',
    created: { actor: 'urn:li:person:A8xe03Qt10', time: 1710000000000 },
    root: 'urn:li:activity:6666',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get<number>('lastPoll')) ?? 0
    const props = context.propsValue as { entityUrn: string }
    const result = await linkedinRequest(context.auth, `/reactions/(entity:${encodeUrn(props.entityUrn)})`, {
      query: { q: 'entity', sort: '(value:REVERSE_CHRONOLOGICAL)', count: 100 },
    })
    const next = Date.now()
    await context.store.put('lastPoll', next)
    return elementsFrom(result).filter(item => entityTime(item) > lastPoll)
  },
})

export const linkedin = createPiece({
  displayName: 'LinkedIn',
  description: 'Publish, manage, monitor, comment, and react across LinkedIn member and organization content.',
  logoUrl: 'https://cdn.activepieces.com/pieces/linkedin.png',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'LinkedIn OAuth',
    description: 'Connect your LinkedIn member and organization content account.',
    required: true,
    authUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    scope: [
      'openid',
      'profile',
      'email',
      'w_member_social',
      'r_member_social',
      'w_organization_social',
      'r_organization_social',
      'rw_organization_admin',
      'r_organization_admin',
      'w_member_social_feed',
      'r_member_social_feed',
      'w_organization_social_feed',
      'r_organization_social_feed',
    ],
  }),
  actions: [
    getCurrentUserAction,
    listOrganizationAccessAction,
    listAdminOrganizationsAction,
    getOrganizationAction,
    lookupOrganizationsAction,
    lookupOrganizationByVanityNameAction,
    uploadImageAction,
    createGenericPostAction,
    createMemberTextPostAction,
    createMemberLinkPostAction,
    createOrganizationTextPostAction,
    createOrganizationLinkPostAction,
    createShareUpdateAction,
    createCompanyUpdateAction,
    getPostAction,
    batchGetPostsAction,
    listPostsByAuthorAction,
    updatePostAction,
    deletePostAction,
    listCommentsAction,
    getCommentAction,
    createCommentAction,
    deleteCommentAction,
    getSocialMetadataAction,
    batchGetSocialMetadataAction,
    setCommentsStateAction,
    listReactionsAction,
    getReactionAction,
    createReactionAction,
    deleteReactionAction,
    customApiCallAction,
  ],
  triggers: [
    newPostByAuthorTrigger,
    newOrganizationPostTrigger,
    newCommentTrigger,
    newReactionTrigger,
  ],
})
