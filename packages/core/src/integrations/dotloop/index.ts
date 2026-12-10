import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api-gateway.dotloop.com/public/v2'

async function dotloopRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  let data: unknown = text ? text : { success: true }
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = { body: text }
    }
  }
  if (!response.ok) throw new Error(`Dotloop API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createLoopAction = createAction({
  name: 'create_loop',
  displayName: 'Create Loop',
  description: 'Create a new transaction loop in Dotloop',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    transactionType: Property.StaticDropdown({
      displayName: 'Transaction Type', required: false, defaultValue: 'PURCHASE_OFFER',
      options: { options: [
        { label: 'Purchase Offer', value: 'PURCHASE_OFFER' },
        { label: 'Listing Agreement', value: 'LISTING_AGREEMENT' },
        { label: 'Other', value: 'OTHER' },
      ]},
    }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false, defaultValue: 'PRIVATE',
      options: { options: [
        { label: 'Private', value: 'PRIVATE' },
        { label: 'Active', value: 'ACTIVE' },
        { label: 'Archived', value: 'ARCHIVED' },
      ]},
    }),
  },
  async run(context) {
    const { profileId, name, transactionType, status } = context.propsValue as unknown as {
      profileId: number; name: string; transactionType?: string; status?: string
    }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop`, 'POST', {
      name,
      transactionType: transactionType ?? 'PURCHASE_OFFER',
      status: status ?? 'PRIVATE',
    })
  },
})

const getLoopAction = createAction({
  name: 'get_loop',
  displayName: 'Get Loop',
  description: 'Get a transaction loop by ID from Dotloop',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
  },
  async run(context) {
    const { profileId, loopId } = context.propsValue as unknown as { profileId: number; loopId: number }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}`)
  },
})

const listLoopsAction = createAction({
  name: 'list_loops',
  displayName: 'List Loops',
  description: 'List Dotloop transaction loop metadata for one profile.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    batchNumber: Property.Number({ displayName: 'Batch Number', required: false }),
    batchSize: Property.Number({ displayName: 'Batch Size', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { profileId, batchNumber, batchSize } = context.propsValue as unknown as {
      profileId: number
      batchNumber?: number
      batchSize?: number
    }
    const params = new URLSearchParams()
    if (batchNumber !== undefined) params.set('batch_number', String(batchNumber))
    if (batchSize !== undefined) params.set('batch_size', String(Math.max(1, Math.min(100, Math.trunc(batchSize)))))
    const query = params.toString() ? `?${params}` : ''
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop${query}`)
  },
})

const updateLoopAction = createAction({
  name: 'update_loop',
  displayName: 'Update Loop',
  description: 'Update a Dotloop transaction loop by ID.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    transactionType: Property.ShortText({ displayName: 'Transaction Type', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const { profileId, loopId, name, transactionType, status } = context.propsValue as unknown as {
      profileId: number
      loopId: number
      name?: string
      transactionType?: string
      status?: string
    }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}`, 'PATCH', {
      ...(name ? { name } : {}),
      ...(transactionType ? { transactionType } : {}),
      ...(status ? { status } : {}),
    })
  },
})

const getLoopDetailsAction = createAction({
  name: 'get_loop_details',
  displayName: 'Get Loop Details',
  description: 'Get detailed Dotloop transaction loop fields by ID.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
  },
  async run(context) {
    const { profileId, loopId } = context.propsValue as unknown as { profileId: number; loopId: number }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/detail`)
  },
})

const addParticipantAction = createAction({
  name: 'add_participant',
  displayName: 'Add Participant',
  description: 'Add a participant to a loop in Dotloop',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
    fullName: Property.ShortText({ displayName: 'Full Name', required: true }),
    email: Property.ShortText({ displayName: 'Email', required: true }),
    role: Property.ShortText({ displayName: 'Role', description: 'e.g. BUYER, SELLER, LISTING_AGENT', required: true }),
  },
  async run(context) {
    const { profileId, loopId, fullName, email, role } = context.propsValue as unknown as {
      profileId: number; loopId: number; fullName: string; email: string; role: string
    }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/participant`, 'POST', {
      fullName, email, role,
    })
  },
})

const uploadDocumentAction = createAction({
  name: 'upload_document',
  displayName: 'Upload Document',
  description: 'Create Dotloop document metadata from a JSON payload. Binary multipart upload is not handled by this action.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
    folderId: Property.Number({ displayName: 'Folder ID', required: true }),
    body: Property.Json({ displayName: 'Body', description: 'Dotloop document payload. For binary files use Dotloop multipart upload outside this JSON action.', required: true }),
  },
  async run(context) {
    const { profileId, loopId, folderId, body } = context.propsValue as unknown as {
      profileId: number; loopId: number; folderId: number; body: Record<string, unknown>
    }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/folder/${folderId}/document/`, 'POST', body)
  },
})

const listFoldersAction = createAction({
  name: 'list_folders',
  displayName: 'List Folders',
  description: 'List Dotloop folders in a transaction loop.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
  },
  async run(context) {
    const { profileId, loopId } = context.propsValue as unknown as { profileId: number; loopId: number }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/folder`)
  },
})

const createFolderAction = createAction({
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Create a Dotloop folder in a transaction loop.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
    name: Property.ShortText({ displayName: 'Folder Name', required: true }),
  },
  async run(context) {
    const { profileId, loopId, name } = context.propsValue as unknown as { profileId: number; loopId: number; name: string }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/folder/`, 'POST', { name })
  },
})

const updateFolderAction = createAction({
  name: 'update_folder',
  displayName: 'Update Folder',
  description: 'Update a Dotloop folder name by ID.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
    folderId: Property.Number({ displayName: 'Folder ID', required: true }),
    name: Property.ShortText({ displayName: 'Folder Name', required: true }),
  },
  async run(context) {
    const { profileId, loopId, folderId, name } = context.propsValue as unknown as {
      profileId: number; loopId: number; folderId: number; name: string
    }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/folder/${folderId}`, 'PATCH', { name })
  },
})

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List Dotloop document metadata in a loop folder. This action does not download document bodies.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
    folderId: Property.Number({ displayName: 'Folder ID', required: true }),
  },
  async run(context) {
    const { profileId, loopId, folderId } = context.propsValue as unknown as { profileId: number; loopId: number; folderId: number }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/folder/${folderId}/document`)
  },
})

const getDocumentAction = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get one Dotloop document metadata record by ID.',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
    folderId: Property.Number({ displayName: 'Folder ID', required: true }),
    documentId: Property.Number({ displayName: 'Document ID', required: true }),
  },
  async run(context) {
    const { profileId, loopId, folderId, documentId } = context.propsValue as unknown as {
      profileId: number; loopId: number; folderId: number; documentId: number
    }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/folder/${folderId}/document/${documentId}`)
  },
})

const createSubscriptionAction = createAction({
  name: 'create_subscription',
  displayName: 'Create Subscription',
  description: 'Create a Dotloop webhook subscription for contact or loop events.',
  requireAuth: true,
  props: {
    targetType: Property.StaticDropdown({
      displayName: 'Target Type',
      required: true,
      options: { options: [{ label: 'User', value: 'USER' }, { label: 'Profile', value: 'PROFILE' }] },
    }),
    targetId: Property.Number({ displayName: 'Target ID', required: true }),
    eventTypes: Property.Array({ displayName: 'Event Types', description: 'Example: LOOP_CREATED, LOOP_UPDATED, CONTACT_CREATED.', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    signingKey: Property.ShortText({ displayName: 'Signing Key', required: false }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as Record<string, unknown>
    const token = (context.auth as any).access_token
    return dotloopRequest(token, '/subscription', 'POST', props)
  },
})

const deleteSubscriptionAction = createAction({
  name: 'delete_subscription',
  displayName: 'Delete Subscription',
  description: 'Delete a Dotloop webhook subscription by ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
  },
  async run(context) {
    const { subscriptionId } = context.propsValue as unknown as { subscriptionId: string }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/subscription/${encodeURIComponent(subscriptionId)}`, 'DELETE')
  },
})

const getActivitiesAction = createAction({
  name: 'get_activities',
  displayName: 'Get Activities',
  description: 'Get activities for a loop in Dotloop',
  requireAuth: true,
  props: {
    profileId: Property.Number({ displayName: 'Profile ID', required: true }),
    loopId: Property.Number({ displayName: 'Loop ID', required: true }),
  },
  async run(context) {
    const { profileId, loopId } = context.propsValue as unknown as { profileId: number; loopId: number }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, `/profile/${profileId}/loop/${loopId}/activity`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Dotloop API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true, defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ]},
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /profile/123/loop)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = (context.auth as any).access_token
    return dotloopRequest(token, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const loopCreatedTrigger = createTrigger({
  name: 'loop_created',
  displayName: 'Loop Created',
  description: 'Triggers when a new transaction loop is created in Dotloop',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { loopId: 123, name: '123 Main St' },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const result = await dotloopRequest(token, '/webhook', 'POST', {
      url: context.webhookUrl,
      events: ['LOOP_CREATED'],
    }) as Record<string, unknown>
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = (context.auth as any).access_token
      await dotloopRequest(token, `/webhook/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

const documentSignedTrigger = createTrigger({
  name: 'document_signed',
  displayName: 'Document Signed',
  description: 'Triggers when a document is signed in Dotloop',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {},
  sampleData: { loopId: 123, documentId: 456 },
  async onEnable(context) {
    const token = (context.auth as any).access_token
    const result = await dotloopRequest(token, '/webhook', 'POST', {
      url: context.webhookUrl,
      events: ['DOCUMENT_SIGNED'],
    }) as Record<string, unknown>
    await context.store.put('webhookId', result.id)
  },
  async onDisable(context) {
    const webhookId = await context.store.get('webhookId') as string
    if (webhookId) {
      const token = (context.auth as any).access_token
      await dotloopRequest(token, `/webhook/${webhookId}`, 'DELETE')
      await context.store.delete('webhookId')
    }
  },
  async run(context) {
    return [context.payload.body]
  },
})

// --- Piece ---

export const dotloop = createPiece({
  displayName: 'Dotloop',
  description: 'Real estate transaction management platform',
  logoUrl: 'https://weavz.io/integrations/dotloop.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    displayName: 'Authentication',
    description: 'Connect your Dotloop account',
    required: true,
    authUrl: 'https://auth.dotloop.com/oauth/authorize',
    tokenUrl: 'https://auth.dotloop.com/oauth/token',
    scope: [],
  }),
  actions: [
    listLoopsAction,
    createLoopAction,
    getLoopAction,
    updateLoopAction,
    getLoopDetailsAction,
    addParticipantAction,
    listFoldersAction,
    createFolderAction,
    updateFolderAction,
    listDocumentsAction,
    getDocumentAction,
    uploadDocumentAction,
    getActivitiesAction,
    createSubscriptionAction,
    deleteSubscriptionAction,
    customApiCallAction,
  ],
  triggers: [loopCreatedTrigger, documentSignedTrigger],
})
