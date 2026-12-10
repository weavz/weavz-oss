import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.companycam.com/v2'

async function companycamRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data: any = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`CompanyCam API error (${response.status}): ${text}`)
  return data
}

function parseBody(value: unknown): Record<string, unknown> {
  if (value == null || value === '') return {}
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>
  return value as Record<string, unknown>
}

// --- Actions ---

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List projects in CompanyCam',
  requireAuth: true,
  props: {
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [
        { label: 'Active', value: 'active' },
        { label: 'Archived', value: 'archived' },
      ]},
    }),
  },
  async run(context) {
    const { per_page, page, status } = context.propsValue as unknown as {
      per_page?: number; page?: number; status?: string
    }
    const params = new URLSearchParams()
    params.set('per_page', String(per_page ?? 25))
    if (page !== undefined) params.set('page', String(page))
    if (status) params.set('status', status)
    const query = params.toString() ? `?${params}` : ''
    return companycamRequest(context.auth as unknown as string, `/projects${query}`)
  },
})

const createProjectAction = createAction({
  name: 'create_project',
  displayName: 'Create Project',
  description: 'Create a new project in CompanyCam',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Project Name', required: true }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
  },
  async run(context) {
    const { name, address } = context.propsValue as unknown as { name: string; address?: string }
    const body: Record<string, unknown> = { name }
    if (address) body.address = { street_address_1: address }
    return companycamRequest(context.auth as unknown as string, '/projects', 'POST', body)
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Retrieve a CompanyCam project by ID',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    return companycamRequest(context.auth as unknown as string, `/projects/${projectId}`)
  },
})

const updateProjectAction = createAction({
  name: 'update_project',
  displayName: 'Update Project',
  description: 'Update fields on a CompanyCam project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    fields: Property.Json({ displayName: 'Project Fields', required: true }),
  },
  async run(context) {
    const { projectId, fields } = context.propsValue as unknown as { projectId: string; fields: unknown }
    return companycamRequest(context.auth as unknown as string, `/projects/${projectId}`, 'PUT', parseBody(fields))
  },
})

const archiveProjectAction = createAction({
  name: 'archive_project',
  displayName: 'Archive Project',
  description: 'Archive a CompanyCam project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    return companycamRequest(context.auth as unknown as string, `/projects/${projectId}/archive`, 'PATCH')
  },
})

const restoreProjectAction = createAction({
  name: 'restore_project',
  displayName: 'Restore Project',
  description: 'Restore an archived CompanyCam project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    return companycamRequest(context.auth as unknown as string, `/projects/${projectId}/restore`, 'PUT')
  },
})

const deleteProjectAction = createAction({
  name: 'delete_project',
  displayName: 'Delete Project',
  description: 'Delete a CompanyCam project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
  },
  async run(context) {
    const { projectId } = context.propsValue as unknown as { projectId: string }
    return companycamRequest(context.auth as unknown as string, `/projects/${projectId}`, 'DELETE')
  },
})

const uploadPhotoAction = createAction({
  name: 'upload_photo',
  displayName: 'Upload Photo',
  description: 'Upload a photo to a project in CompanyCam',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    uri: Property.ShortText({ displayName: 'Photo URL', description: 'URL of photo to upload', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional JSON array of tag names or IDs supported by CompanyCam.', required: false }),
  },
  async run(context) {
    const { projectId, uri, description, tags } = context.propsValue as unknown as {
      projectId: string
      uri: string
      description?: string
      tags?: unknown
    }
    return companycamRequest(context.auth as unknown as string, `/projects/${projectId}/photos`, 'POST', {
      photo: {
        uri,
        ...(description ? { description } : {}),
        ...(tags ? { tags: Array.isArray(tags) ? tags : JSON.parse(tags as string) } : {}),
      },
    })
  },
})

const getPhotoAction = createAction({
  name: 'get_photo',
  displayName: 'Get Photo',
  description: 'Get a photo by ID from CompanyCam',
  requireAuth: true,
  props: {
    photoId: Property.ShortText({ displayName: 'Photo ID', required: true }),
  },
  async run(context) {
    const { photoId } = context.propsValue as unknown as { photoId: string }
    return companycamRequest(context.auth as unknown as string, `/photos/${photoId}`)
  },
})

const listProjectPhotosAction = createAction({
  name: 'list_project_photos',
  displayName: 'List Project Photos',
  description: 'List photos for a CompanyCam project',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    per_page: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false }),
  },
  async run(context) {
    const { projectId, per_page, page } = context.propsValue as unknown as {
      projectId: string
      per_page?: number
      page?: number
    }
    const params = new URLSearchParams()
    params.set('per_page', String(per_page ?? 25))
    if (page !== undefined) params.set('page', String(page))
    return companycamRequest(context.auth as unknown as string, `/projects/${projectId}/photos?${params}`)
  },
})

const updatePhotoAction = createAction({
  name: 'update_photo',
  displayName: 'Update Photo',
  description: 'Update fields such as description on a CompanyCam photo',
  requireAuth: true,
  props: {
    photoId: Property.ShortText({ displayName: 'Photo ID', required: true }),
    fields: Property.Json({ displayName: 'Photo Fields', required: true }),
  },
  async run(context) {
    const { photoId, fields } = context.propsValue as unknown as { photoId: string; fields: unknown }
    return companycamRequest(context.auth as unknown as string, `/photos/${photoId}`, 'PUT', parseBody(fields))
  },
})

const deletePhotoAction = createAction({
  name: 'delete_photo',
  displayName: 'Delete Photo',
  description: 'Delete a CompanyCam photo',
  requireAuth: true,
  props: {
    photoId: Property.ShortText({ displayName: 'Photo ID', required: true }),
  },
  async run(context) {
    const { photoId } = context.propsValue as unknown as { photoId: string }
    return companycamRequest(context.auth as unknown as string, `/photos/${photoId}`, 'DELETE')
  },
})

const createTagAction = createAction({
  name: 'create_tag',
  displayName: 'Create Tag',
  description: 'Create a new tag in CompanyCam',
  requireAuth: true,
  props: {
    display_value: Property.ShortText({ displayName: 'Tag Name', required: true }),
  },
  async run(context) {
    const { display_value } = context.propsValue as unknown as { display_value: string }
    return companycamRequest(context.auth as unknown as string, '/tags', 'POST', { display_value })
  },
})

const listTagsAction = createAction({
  name: 'list_tags',
  displayName: 'List Tags',
  description: 'List all CompanyCam tags',
  requireAuth: true,
  props: {},
  async run(context) {
    return companycamRequest(context.auth as unknown as string, '/tags')
  },
})

const updateTagAction = createAction({
  name: 'update_tag',
  displayName: 'Update Tag',
  description: 'Update a CompanyCam tag',
  requireAuth: true,
  props: {
    tagId: Property.ShortText({ displayName: 'Tag ID', required: true }),
    fields: Property.Json({ displayName: 'Tag Fields', required: true }),
  },
  async run(context) {
    const { tagId, fields } = context.propsValue as unknown as { tagId: string; fields: unknown }
    return companycamRequest(context.auth as unknown as string, `/tags/${tagId}`, 'PUT', parseBody(fields))
  },
})

const deleteTagAction = createAction({
  name: 'delete_tag',
  displayName: 'Delete Tag',
  description: 'Delete a CompanyCam tag',
  requireAuth: true,
  props: {
    tagId: Property.ShortText({ displayName: 'Tag ID', required: true }),
  },
  async run(context) {
    const { tagId } = context.propsValue as unknown as { tagId: string }
    return companycamRequest(context.auth as unknown as string, `/tags/${tagId}`, 'DELETE')
  },
})

const addPhotoTagsAction = createAction({
  name: 'add_photo_tags',
  displayName: 'Add Photo Tags',
  description: 'Add tags to a CompanyCam photo',
  requireAuth: true,
  props: {
    photoId: Property.ShortText({ displayName: 'Photo ID', required: true }),
    tags: Property.Json({ displayName: 'Tags', description: 'JSON array of tag names or IDs supported by CompanyCam.', required: true }),
  },
  async run(context) {
    const { photoId, tags } = context.propsValue as unknown as { photoId: string; tags: unknown }
    return companycamRequest(context.auth as unknown as string, `/photos/${photoId}/tags`, 'POST', {
      tags: Array.isArray(tags) ? tags : JSON.parse(tags as string),
    })
  },
})

const addPhotoCommentAction = createAction({
  name: 'add_photo_comment',
  displayName: 'Add Photo Comment',
  description: 'Add a comment to a CompanyCam photo',
  requireAuth: true,
  props: {
    photoId: Property.ShortText({ displayName: 'Photo ID', required: true }),
    comment: Property.LongText({ displayName: 'Comment', required: true }),
  },
  async run(context) {
    const { photoId, comment } = context.propsValue as unknown as { photoId: string; comment: string }
    return companycamRequest(context.auth as unknown as string, `/photos/${photoId}/comments`, 'POST', { comment: { content: comment } })
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List CompanyCam webhooks',
  requireAuth: true,
  props: {},
  async run(context) {
    return companycamRequest(context.auth as unknown as string, '/webhooks')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a CompanyCam webhook',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    scopes: Property.Json({ displayName: 'Scopes', description: 'JSON array of CompanyCam webhook scopes.', required: true }),
    token: Property.ShortText({ displayName: 'Signing Token', description: 'Optional webhook token used by CompanyCam for delivery verification.', required: false }),
  },
  async run(context) {
    const { url, scopes, token } = context.propsValue as unknown as { url: string; scopes: unknown; token?: string }
    return companycamRequest(context.auth as unknown as string, '/webhooks', 'POST', {
      url,
      scopes: Array.isArray(scopes) ? scopes : JSON.parse(scopes as string),
      ...(token ? { token } : {}),
    })
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a CompanyCam webhook URL, scopes, or enabled state',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    fields: Property.Json({ displayName: 'Webhook Fields', required: true }),
  },
  async run(context) {
    const { webhookId, fields } = context.propsValue as unknown as { webhookId: string; fields: unknown }
    return companycamRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'PUT', parseBody(fields))
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a CompanyCam webhook',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
  },
  async run(context) {
    const { webhookId } = context.propsValue as unknown as { webhookId: string }
    return companycamRequest(context.auth as unknown as string, `/webhooks/${webhookId}`, 'DELETE')
  },
})

// --- Triggers ---

const photoAddedTrigger = createTrigger({
  name: 'photo_added',
  displayName: 'Photo Added',
  description: 'Triggers when a new photo is added to a project in CompanyCam',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', project_id: '456' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const result = await companycamRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      scopes: ['photo.created'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = context.auth as unknown as string
      await companycamRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const projectCreatedTrigger = createTrigger({
  name: 'project_created',
  displayName: 'Project Created',
  description: 'Triggers when a new project is created in CompanyCam',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { id: '123', name: 'New Build' },
  async onEnable(context) {
    const token = context.auth as unknown as string
    const result = await companycamRequest(token, '/webhooks', 'POST', {
      url: context.webhookUrl,
      scopes: ['project.created'],
    })
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = context.auth as unknown as string
      await companycamRequest(token, `/webhooks/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const companycam = createPiece({
  displayName: 'CompanyCam',
  description: 'Photo documentation platform for contractors and field service teams',
  logoUrl: 'https://weavz.io/integrations/companycam.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your CompanyCam API token',
    required: true,
  }),
  actions: [
    listProjectsAction, createProjectAction, getProjectAction, updateProjectAction,
    archiveProjectAction, restoreProjectAction, deleteProjectAction, uploadPhotoAction,
    listProjectPhotosAction, getPhotoAction, updatePhotoAction, deletePhotoAction,
    createTagAction, listTagsAction, updateTagAction, deleteTagAction, addPhotoTagsAction,
    addPhotoCommentAction, listWebhooksAction, createWebhookAction, updateWebhookAction,
    deleteWebhookAction,
  ],
  triggers: [photoAddedTrigger, projectCreatedTrigger],
})
