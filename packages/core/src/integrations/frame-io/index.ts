import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const V2_BASE_URL = 'https://api.frame.io/v2'

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

function query(values: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(values))) params.set(key, String(value))
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function frameRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  const response = await fetch(`${V2_BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth as string}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(clean(body)) } : {}),
  })
  if (!response.ok) throw new Error(`Frame.io API error (${response.status}): ${await response.text()}`)
  if (response.status === 204) return { success: true }
  const text = await response.text()
  return text ? JSON.parse(text) : { success: true }
}

const assetId = Property.ShortText({ displayName: 'Asset ID', required: true })
const projectId = Property.ShortText({ displayName: 'Project ID', required: true })

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List Frame.io accounts accessible to the token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return frameRequest(context.auth, '/accounts')
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Frame.io projects for a team.',
  requireAuth: true,
  props: { teamId: Property.ShortText({ displayName: 'Team ID', required: true }) },
  async run(context) {
    const props = context.propsValue as { teamId: string }
    return frameRequest(context.auth, `/teams/${encodeURIComponent(props.teamId)}/projects`)
  },
})

const listAssetsAction = createAction({
  name: 'list_assets',
  displayName: 'List Assets',
  description: 'List Frame.io assets in a project or folder asset.',
  requireAuth: true,
  props: {
    parentAssetId: Property.ShortText({ displayName: 'Parent Asset ID', description: 'Project root asset ID or folder asset ID.', required: true }),
    type: Property.ShortText({ displayName: 'Type Filter', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { parentAssetId: string; type?: string; pageSize?: number }
    return frameRequest(context.auth, `/assets/${encodeURIComponent(props.parentAssetId)}/children${query({ type: props.type, page_size: props.pageSize })}`)
  },
})

const getAssetAction = createAction({
  name: 'get_asset',
  displayName: 'Get Asset',
  description: 'Get Frame.io asset metadata.',
  requireAuth: true,
  props: { assetId },
  async run(context) {
    const props = context.propsValue as { assetId: string }
    return frameRequest(context.auth, `/assets/${encodeURIComponent(props.assetId)}`)
  },
})

const createFolderAction = createAction({
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Create a Frame.io folder under a parent asset.',
  requireAuth: true,
  props: {
    parentAssetId: Property.ShortText({ displayName: 'Parent Asset ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { parentAssetId: string; name: string }
    return frameRequest(context.auth, `/assets/${encodeURIComponent(props.parentAssetId)}/children`, 'POST', { name: props.name, type: 'folder' })
  },
})

const createAssetPlaceholderAction = createAction({
  name: 'create_asset_placeholder',
  displayName: 'Create Asset Placeholder',
  description: 'Create a Frame.io file asset placeholder and upload URL set.',
  requireAuth: true,
  props: {
    parentAssetId: Property.ShortText({ displayName: 'Parent Asset ID', required: true }),
    name: Property.ShortText({ displayName: 'File Name', required: true }),
    fileSize: Property.Number({ displayName: 'File Size Bytes', required: true }),
    filetype: Property.ShortText({ displayName: 'File Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { parentAssetId: string; name: string; fileSize: number; filetype?: string }
    return frameRequest(context.auth, `/assets/${encodeURIComponent(props.parentAssetId)}/children`, 'POST', {
      name: props.name,
      type: 'file',
      filesize: props.fileSize,
      filetype: props.filetype,
    })
  },
})

const updateAssetAction = createAction({
  name: 'update_asset',
  displayName: 'Update Asset',
  description: 'Update Frame.io asset name, description, label, or archived status.',
  requireAuth: true,
  props: {
    assetId,
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    label: Property.ShortText({ displayName: 'Label', required: false }),
    archived: Property.Checkbox({ displayName: 'Archived', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { assetId: string; name?: string; description?: string; label?: string; archived?: boolean }
    return frameRequest(context.auth, `/assets/${encodeURIComponent(props.assetId)}`, 'PUT', {
      name: props.name,
      description: props.description,
      label: props.label,
      archived: props.archived,
    })
  },
})

const deleteAssetAction = createAction({
  name: 'delete_asset',
  displayName: 'Delete Asset',
  description: 'Delete a Frame.io asset by exact ID.',
  requireAuth: true,
  props: { assetId },
  async run(context) {
    const props = context.propsValue as { assetId: string }
    return frameRequest(context.auth, `/assets/${encodeURIComponent(props.assetId)}`, 'DELETE')
  },
})

const listCommentsAction = createAction({
  name: 'list_comments',
  displayName: 'List Comments',
  description: 'List comments for a Frame.io asset.',
  requireAuth: true,
  props: { assetId },
  async run(context) {
    const props = context.propsValue as { assetId: string }
    return frameRequest(context.auth, `/assets/${encodeURIComponent(props.assetId)}/comments`)
  },
})

const createCommentAction = createAction({
  name: 'create_comment',
  displayName: 'Create Comment',
  description: 'Create a Frame.io asset comment or time-coded note.',
  requireAuth: true,
  props: {
    assetId,
    text: Property.LongText({ displayName: 'Text', required: true }),
    timestamp: Property.Number({ displayName: 'Timestamp Frame', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { assetId: string; text: string; timestamp?: number }
    return frameRequest(context.auth, `/assets/${encodeURIComponent(props.assetId)}/comments`, 'POST', { text: props.text, timestamp: props.timestamp })
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Frame.io project webhook for selected events.',
  requireAuth: true,
  props: {
    projectId,
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Array({ displayName: 'Events', description: 'Frame.io event names.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; url: string; events: string[] }
    return frameRequest(context.auth, `/projects/${encodeURIComponent(props.projectId)}/webhooks`, 'POST', { url: props.url, events: props.events })
  },
})

const frameWebhookTrigger = createTrigger({
  name: 'project_webhook_event',
  displayName: 'Project Webhook Event',
  description: 'Receive Frame.io webhook payloads after registering this webhook URL with Frame.io.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: { eventType: Property.ShortText({ displayName: 'Event Type Filter', required: false }) },
  sampleData: { type: 'asset.created', resource: { id: 'asset-id' }, project_id: 'project-id' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as { eventType?: string }
    const payload = context.payload.body as JsonObject
    if (props.eventType && String(payload.type ?? payload.event_type ?? '') !== props.eventType) return []
    return [payload]
  },
})

export const frameIo = createPiece({
  displayName: 'Frame.io',
  description: 'Creative review collaboration for accounts, projects, assets, comments, upload placeholders, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/frame-io.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'Developer or Access Token',
    description: 'Frame.io bearer token. V4 Adobe IMS OAuth is tracked as an auth abstraction gap for managed production OAuth.',
    required: true,
  }),
  actions: [listAccountsAction, listProjectsAction, listAssetsAction, getAssetAction, createFolderAction, createAssetPlaceholderAction, updateAssetAction, deleteAssetAction, listCommentsAction, createCommentAction, createWebhookAction],
  triggers: [frameWebhookTrigger],
})
