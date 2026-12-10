import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const REGION_BASE_URLS: Record<string, string> = {
  eu: 'https://mapi.storyblok.com/v1',
  us: 'https://api-us.storyblok.com/v1',
  ca: 'https://api-ca.storyblok.com/v1',
  ap: 'https://api-ap.storyblok.com/v1',
  cn: 'https://app.storyblokchina.cn/v1',
}

function regionBaseUrl(region?: string) {
  return REGION_BASE_URLS[region || 'eu'] || REGION_BASE_URLS.eu
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value == null || value === '') return {}
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object`)
  try {
    const parsed = JSON.parse(value) as unknown
    if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${label} must be a JSON object`)
    }
    return parsed as Record<string, unknown>
  } catch (error) {
    if (error instanceof Error && error.message.includes('must be a JSON object')) throw error
    throw new Error(`Invalid JSON in ${label}`)
  }
}

async function storyblokRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>, region?: string) {
  const response = await fetch(`${regionBaseUrl(region)}${path}`, {
    method,
    headers: {
      'Authorization': token,
      'Content-Type': 'application/json',
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Storyblok API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return { success: true }
  return response.json()
}

const regionProp = Property.StaticDropdown({
  displayName: 'Region',
  description: 'Storyblok region for the space.',
  required: false,
  defaultValue: 'eu',
  options: {
    options: [
      { label: 'EU', value: 'eu' },
      { label: 'US', value: 'us' },
      { label: 'Canada', value: 'ca' },
      { label: 'Australia', value: 'ap' },
      { label: 'China', value: 'cn' },
    ],
  },
})

const listSpacesAction = createAction({
  name: 'list_spaces',
  displayName: 'List Spaces',
  description: 'List Storyblok spaces accessible with the personal access token.',
  requireAuth: true,
  props: {
    region: regionProp,
  },
  async run(context) {
    const { region } = context.propsValue as unknown as { region?: string }
    return storyblokRequest(secretTextValue(context.auth, 'Storyblok personal access token'), '/spaces', 'GET', undefined, region)
  },
})

const getSpaceAction = createAction({
  name: 'get_space',
  displayName: 'Get Space',
  description: 'Get details for a Storyblok space.',
  requireAuth: true,
  props: {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    region: regionProp,
  },
  async run(context) {
    const { spaceId, region } = context.propsValue as unknown as { spaceId: string; region?: string }
    return storyblokRequest(secretTextValue(context.auth, 'Storyblok personal access token'), `/spaces/${spaceId}`, 'GET', undefined, region)
  },
})

const listStoriesAction = createAction({
  name: 'list_stories',
  displayName: 'List Stories',
  description: 'List stories in a Storyblok space with pagination and common filters.',
  requireAuth: true,
  props: {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    searchTerm: Property.ShortText({ displayName: 'Search Term', description: 'Filter stories by name.', required: false }),
    withTag: Property.ShortText({ displayName: 'Tag', description: 'Filter by tag.', required: false }),
    startsWith: Property.ShortText({ displayName: 'Starts With', description: 'Filter by path prefix, for example blog/.', required: false }),
    sortBy: Property.ShortText({ displayName: 'Sort By', description: 'For example updated_at:desc.', required: false }),
    region: regionProp,
  },
  async run(context) {
    const { spaceId, page, perPage, searchTerm, withTag, startsWith, sortBy, region } = context.propsValue as unknown as {
      spaceId: string
      page?: number
      perPage?: number
      searchTerm?: string
      withTag?: string
      startsWith?: string
      sortBy?: string
      region?: string
    }
    const params = new URLSearchParams()
    params.set('page', String(Math.max(Number(page ?? 1), 1)))
    params.set('per_page', String(Math.min(Math.max(Number(perPage ?? 25), 1), 100)))
    if (searchTerm) params.set('search_term', searchTerm)
    if (withTag) params.set('with_tag', withTag)
    if (startsWith) params.set('starts_with', startsWith)
    if (sortBy) params.set('sort_by', sortBy)
    return storyblokRequest(secretTextValue(context.auth, 'Storyblok personal access token'), `/spaces/${spaceId}/stories?${params}`, 'GET', undefined, region)
  },
})

const getStoryAction = createAction({
  name: 'get_story',
  displayName: 'Get Story',
  description: 'Get a Storyblok story by ID.',
  requireAuth: true,
  props: {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    storyId: Property.ShortText({ displayName: 'Story ID', required: true }),
    region: regionProp,
  },
  async run(context) {
    const { spaceId, storyId, region } = context.propsValue as unknown as { spaceId: string; storyId: string; region?: string }
    return storyblokRequest(secretTextValue(context.auth, 'Storyblok personal access token'), `/spaces/${spaceId}/stories/${storyId}`, 'GET', undefined, region)
  },
})

const createStoryAction = createAction({
  name: 'create_story',
  displayName: 'Create Story',
  description: 'Create a Storyblok story. Publishing immediately requires explicit confirmation.',
  requireAuth: true,
  props: {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', description: 'Story name.', required: true }),
    slug: Property.ShortText({ displayName: 'Slug', description: 'URL slug for the story.', required: true }),
    content: Property.Json({ displayName: 'Content', description: 'Story content object including component fields.', required: true }),
    parentId: Property.ShortText({ displayName: 'Parent ID', description: 'ID of the parent folder.', required: false }),
    isFolder: Property.Checkbox({ displayName: 'Folder', description: 'Create a folder instead of a normal story.', required: false, defaultValue: false }),
    publish: Property.Checkbox({ displayName: 'Publish', description: 'Publish the story immediately.', required: false, defaultValue: false }),
    confirmPublish: Property.Checkbox({ displayName: 'Confirm Publish', description: 'Required when Publish is checked.', required: false, defaultValue: false }),
    region: regionProp,
  },
  async run(context) {
    const { spaceId, name, slug, content, parentId, isFolder, publish, confirmPublish, region } = context.propsValue as unknown as {
      spaceId: string
      name: string
      slug: string
      content: unknown
      parentId?: string
      isFolder?: boolean
      publish?: boolean
      confirmPublish?: boolean
      region?: string
    }
    if (publish && !confirmPublish) throw new Error('Confirm Publish must be checked before publishing a story')
    const story: Record<string, unknown> = { name, slug, content: parseJsonObject(content, 'content') }
    if (parentId) story.parent_id = parentId
    if (isFolder) story.is_folder = true
    const body: Record<string, unknown> = { story }
    if (publish) body.publish = 1
    return storyblokRequest(secretTextValue(context.auth, 'Storyblok personal access token'), `/spaces/${spaceId}/stories`, 'POST', body, region)
  },
})

const updateStoryAction = createAction({
  name: 'update_story',
  displayName: 'Update Story',
  description: 'Update a Storyblok story. Publishing immediately requires explicit confirmation.',
  requireAuth: true,
  props: {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    storyId: Property.ShortText({ displayName: 'Story ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    slug: Property.ShortText({ displayName: 'Slug', required: false }),
    content: Property.Json({ displayName: 'Content', description: 'Optional full story content object.', required: false }),
    parentId: Property.ShortText({ displayName: 'Parent ID', required: false }),
    publish: Property.Checkbox({ displayName: 'Publish', description: 'Publish the story after updating.', required: false, defaultValue: false }),
    confirmPublish: Property.Checkbox({ displayName: 'Confirm Publish', description: 'Required when Publish is checked.', required: false, defaultValue: false }),
    region: regionProp,
  },
  async run(context) {
    const { spaceId, storyId, name, slug, content, parentId, publish, confirmPublish, region } = context.propsValue as unknown as {
      spaceId: string
      storyId: string
      name?: string
      slug?: string
      content?: unknown
      parentId?: string
      publish?: boolean
      confirmPublish?: boolean
      region?: string
    }
    if (publish && !confirmPublish) throw new Error('Confirm Publish must be checked before publishing a story')
    const story: Record<string, unknown> = {}
    if (name) story.name = name
    if (slug) story.slug = slug
    if (content) story.content = parseJsonObject(content, 'content')
    if (parentId) story.parent_id = parentId
    if (Object.keys(story).length === 0 && !publish) throw new Error('Provide at least one story field to update')
    const body: Record<string, unknown> = { story }
    if (publish) body.publish = 1
    return storyblokRequest(secretTextValue(context.auth, 'Storyblok personal access token'), `/spaces/${spaceId}/stories/${storyId}`, 'PUT', body, region)
  },
})

const deleteStoryAction = createAction({
  name: 'delete_story',
  displayName: 'Delete Story',
  description: 'Delete a Storyblok story. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    spaceId: Property.ShortText({ displayName: 'Space ID', required: true }),
    storyId: Property.ShortText({ displayName: 'Story ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', description: 'Must be checked to delete the story.', required: true, defaultValue: false }),
    region: regionProp,
  },
  async run(context) {
    const { spaceId, storyId, confirmDelete, region } = context.propsValue as unknown as {
      spaceId: string
      storyId: string
      confirmDelete?: boolean
      region?: string
    }
    if (!confirmDelete) throw new Error('Confirm Delete must be checked before deleting a story')
    return storyblokRequest(secretTextValue(context.auth, 'Storyblok personal access token'), `/spaces/${spaceId}/stories/${storyId}`, 'DELETE', undefined, region)
  },
})

export const storyblok = createPiece({
  displayName: 'Storyblok',
  description: 'Headless CMS with visual editing and Management API access',
  logoUrl: 'https://weavz.io/integrations/storyblok.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Personal Access Token',
    description: 'Storyblok personal access token from My Account. Use a token with Management API permissions for write actions.',
    required: true,
  }),
  actions: [listSpacesAction, getSpaceAction, listStoriesAction, getStoryAction, createStoryAction, updateStoryAction, deleteStoryAction],
  triggers: [],
})
