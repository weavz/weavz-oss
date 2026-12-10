import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://tavusapi.com'

type JsonRecord = Record<string, unknown>

type TavusMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

function parseJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function jsonValue(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  return value
}

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null || item === '') continue
    if (Array.isArray(item) && item.length === 0) continue
    if (isRecord(item) && Object.keys(item).length === 0) continue
    cleaned[key] = item
  }
  return cleaned
}

function stringList(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, 'List').map(String).map(item => item.trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error('List must be a comma-separated string or JSON array.')
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

function tavusApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  throw new Error('Tavus API key is required.')
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${BASE_URL}${cleanPath}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  return url
}

async function tavusRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: TavusMethod; query?: JsonRecord; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method: options.method ?? 'GET',
    headers: {
      'x-api-key': tavusApiKey(auth),
      Accept: 'application/json',
      ...options.headers,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Tavus API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra fields from the current Tavus API schema.',
  required: false,
})

const patchOperationsProp = Property.Json({
  displayName: 'JSON Patch Operations',
  description: 'JSON Patch array, for example [{"op":"replace","path":"/name","value":"New name"}].',
  required: true,
})

const callbackUrlProp = Property.ShortText({
  displayName: 'Callback URL',
  description: 'Optional Tavus callback URL for this resource. Polling triggers also work from the returned ID.',
  required: false,
})

const listProps = {
  limit: Property.Number({ displayName: 'Limit', required: false }),
  page: Property.Number({ displayName: 'Page', required: false }),
}

const queryProps = {
  ...listProps,
  query: Property.Json({ displayName: 'Additional Query Params', required: false }),
}

function statusOf(item: JsonRecord): string {
  return String(item.status ?? item.state ?? item.conversation_status ?? item.lifecycle_state ?? '')
}

function idDeleteAction(name: string, displayName: string, resource: string, idProp: string, idLabel: string, pathForId: (id: string) => string) {
  return createAction({
    name,
    displayName,
    description: `Delete a Tavus ${resource}. This is destructive when Tavus marks the resource as hard-deleted.`,
    requireAuth: true,
    props: {
      [idProp]: Property.ShortText({ displayName: idLabel, required: true }),
      confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type DELETE followed by the ${resource} ID.`, required: true }),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const id = String(props[idProp] ?? '')
      requireConfirmation(props.confirmation, `DELETE ${id}`)
      return tavusRequest(context.auth, pathForId(id), { method: 'DELETE' })
    },
  })
}

function statusTrigger(
  name: string,
  displayName: string,
  description: string,
  idProp: string,
  idLabel: string,
  pathForId: (id: string) => string,
  statuses?: string[],
) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      [idProp]: Property.ShortText({ displayName: idLabel, required: true }),
    },
    sampleData: {
      id: 'tv_123',
      status: statuses?.[0] || 'ready',
    },
    async onEnable(context) {
      const id = String((context.propsValue as JsonRecord)[idProp] ?? '')
      const item = await tavusRequest<JsonRecord>(context.auth, pathForId(id))
      await context.store.put(`${name}:status:${id}`, statusOf(item))
    },
    async onDisable(context) {
      const id = String((context.propsValue as JsonRecord)[idProp] ?? '')
      await context.store.delete(`${name}:status:${id}`)
    },
    async run(context) {
      const id = String((context.propsValue as JsonRecord)[idProp] ?? '')
      const item = await tavusRequest<JsonRecord>(context.auth, pathForId(id))
      const status = statusOf(item)
      const key = `${name}:status:${id}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, status)
      if (statuses?.length) return statuses.includes(status) && !statuses.includes(previous || '') ? [item] : []
      return previous && previous !== status ? [item] : []
    },
  })
}

const generateVideo = createAction({
  name: 'generate_video',
  displayName: 'Generate Video',
  description: 'Generate an async Tavus video using a face and either a script or an audio URL.',
  requireAuth: true,
  props: {
    faceId: Property.ShortText({ displayName: 'Face ID', description: 'Tavus face ID. The API field is replica_id for this endpoint.', required: true }),
    script: Property.LongText({ displayName: 'Script', required: false }),
    audioUrl: Property.ShortText({ displayName: 'Audio URL', required: false }),
    videoName: Property.ShortText({ displayName: 'Video Name', required: false }),
    backgroundUrl: Property.ShortText({ displayName: 'Background Website URL', required: false }),
    backgroundSourceUrl: Property.ShortText({ displayName: 'Background Video URL', required: false }),
    watermarkImageUrl: Property.ShortText({ displayName: 'Watermark Image URL', required: false }),
    fast: Property.Checkbox({ displayName: 'Fast Render', required: false, defaultValue: false }),
    transparentBackground: Property.Checkbox({ displayName: 'Transparent Background', required: false, defaultValue: false }),
    callbackUrl: callbackUrlProp,
    properties: Property.Json({ displayName: 'Properties', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (!props.script && !props.audioUrl) throw new Error('Provide Script or Audio URL.')
    return tavusRequest(context.auth, '/v2/videos', {
      method: 'POST',
      body: cleanObject({
        replica_id: props.faceId,
        script: props.script,
        audio_url: props.audioUrl,
        video_name: props.videoName,
        background_url: props.backgroundUrl,
        background_source_url: props.backgroundSourceUrl,
        watermark_image_url: props.watermarkImageUrl,
        fast: props.fast,
        transparent_background: props.transparentBackground,
        callback_url: props.callbackUrl,
        properties: jsonObject(props.properties, 'Properties'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listVideos = createAction({
  name: 'list_videos',
  displayName: 'List Videos',
  description: 'List Tavus generated videos with pagination.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/videos', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getVideo = createAction({
  name: 'get_video',
  displayName: 'Get Video',
  description: 'Get status, download URLs, and metadata for a Tavus generated video.',
  requireAuth: true,
  props: { videoId: Property.ShortText({ displayName: 'Video ID', required: true }) },
  async run(context) {
    const { videoId } = context.propsValue as { videoId: string }
    return tavusRequest(context.auth, `/v2/videos/${encodeURIComponent(videoId)}`)
  },
})

const renameVideo = createAction({
  name: 'rename_video',
  displayName: 'Rename Video',
  description: 'Rename a Tavus generated video.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    videoName: Property.ShortText({ displayName: 'Video Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/videos/${encodeURIComponent(String(props.videoId))}/name`, {
      method: 'PATCH',
      body: { video_name: props.videoName },
    })
  },
})

const deleteVideo = createAction({
  name: 'delete_video',
  displayName: 'Delete Video',
  description: 'Delete a Tavus video. Enable hard delete only when you intend Tavus to remove associated media assets irrevocably.',
  requireAuth: true,
  props: {
    videoId: Property.ShortText({ displayName: 'Video ID', required: true }),
    hardDelete: Property.Checkbox({ displayName: 'Hard Delete', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the video ID.', required: true }),
  },
  async run(context) {
    const { videoId, hardDelete, confirmation } = context.propsValue as { videoId: string; hardDelete?: boolean; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${videoId}`)
    return tavusRequest(context.auth, `/v2/videos/${encodeURIComponent(videoId)}`, { method: 'DELETE', query: { hard: hardDelete } })
  },
})

const createFace = createAction({
  name: 'create_face',
  displayName: 'Create Face',
  description: 'Create a Tavus Phoenix face from a training video URL or image URL.',
  requireAuth: true,
  props: {
    trainVideoUrl: Property.ShortText({ displayName: 'Training Video URL', required: false }),
    trainImageUrl: Property.ShortText({ displayName: 'Training Image URL', required: false }),
    voiceName: Property.ShortText({ displayName: 'Voice Name', description: 'Required by Tavus for image-to-face training. Use List Voices to discover values.', required: false }),
    faceName: Property.ShortText({ displayName: 'Face Name', required: false }),
    modelName: Property.ShortText({ displayName: 'Model Name', required: false, defaultValue: 'phoenix-4' }),
    autoFixTrainingImage: Property.Checkbox({ displayName: 'Auto Fix Training Image', required: false, defaultValue: false }),
    callbackUrl: callbackUrlProp,
    properties: Property.Json({ displayName: 'Properties', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (!props.trainVideoUrl && !props.trainImageUrl) throw new Error('Provide Training Video URL or Training Image URL.')
    if (props.trainVideoUrl && props.trainImageUrl) throw new Error('Provide either Training Video URL or Training Image URL, not both.')
    return tavusRequest(context.auth, '/v2/faces', {
      method: 'POST',
      body: cleanObject({
        train_video_url: props.trainVideoUrl,
        train_image_url: props.trainImageUrl,
        voice_name: props.voiceName,
        face_name: props.faceName,
        model_name: props.modelName,
        auto_fix_training_image: props.autoFixTrainingImage,
        callback_url: props.callbackUrl,
        properties: jsonObject(props.properties, 'Properties'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listFaces = createAction({
  name: 'list_faces',
  displayName: 'List Faces',
  description: 'List Tavus faces created by the authenticated account.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/faces', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getFace = createAction({
  name: 'get_face',
  displayName: 'Get Face',
  description: 'Get a Tavus face by ID.',
  requireAuth: true,
  props: { faceId: Property.ShortText({ displayName: 'Face ID', required: true }) },
  async run(context) {
    const { faceId } = context.propsValue as { faceId: string }
    return tavusRequest(context.auth, `/v2/faces/${encodeURIComponent(faceId)}`)
  },
})

const renameFace = createAction({
  name: 'rename_face',
  displayName: 'Rename Face',
  description: 'Rename a Tavus face.',
  requireAuth: true,
  props: {
    faceId: Property.ShortText({ displayName: 'Face ID', required: true }),
    faceName: Property.ShortText({ displayName: 'Face Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/faces/${encodeURIComponent(String(props.faceId))}/name`, {
      method: 'PATCH',
      body: { face_name: props.faceName },
    })
  },
})

const deleteFace = createAction({
  name: 'delete_face',
  displayName: 'Delete Face',
  description: 'Delete a Tavus face. Enable hard delete only when you intend Tavus to remove associated training footage irrevocably.',
  requireAuth: true,
  props: {
    faceId: Property.ShortText({ displayName: 'Face ID', required: true }),
    hardDelete: Property.Checkbox({ displayName: 'Hard Delete', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the face ID.', required: true }),
  },
  async run(context) {
    const { faceId, hardDelete, confirmation } = context.propsValue as { faceId: string; hardDelete?: boolean; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${faceId}`)
    return tavusRequest(context.auth, `/v2/faces/${encodeURIComponent(faceId)}`, { method: 'DELETE', query: { hard: hardDelete } })
  },
})

const listVoices = createAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List Tavus stock voice_name values and linked face metadata.',
  requireAuth: true,
  props: {},
  async run(context) {
    return tavusRequest(context.auth, '/v2/voices')
  },
})

const createConversation = createAction({
  name: 'create_conversation',
  displayName: 'Create Conversation',
  description: 'Start a real-time Tavus CVI conversation with a face or PAL.',
  requireAuth: true,
  props: {
    faceId: Property.ShortText({ displayName: 'Face ID', required: false }),
    palId: Property.ShortText({ displayName: 'PAL ID', required: false }),
    conversationName: Property.ShortText({ displayName: 'Conversation Name', required: false }),
    conversationalContext: Property.LongText({ displayName: 'Conversational Context', required: false }),
    customGreeting: Property.LongText({ displayName: 'Custom Greeting', required: false }),
    audioOnly: Property.Checkbox({ displayName: 'Audio Only', required: false, defaultValue: false }),
    documentIds: Property.LongText({ displayName: 'Document IDs', description: 'Comma-separated or JSON array.', required: false }),
    documentTags: Property.LongText({ displayName: 'Document Tags', description: 'Comma-separated or JSON array.', required: false }),
    memoryStores: Property.LongText({ displayName: 'Memory Stores', description: 'Comma-separated or JSON array.', required: false }),
    callbackUrl: callbackUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    if (!props.faceId && !props.palId) throw new Error('Provide Face ID or PAL ID.')
    return tavusRequest(context.auth, '/v2/conversations', {
      method: 'POST',
      body: cleanObject({
        face_id: props.faceId,
        pal_id: props.palId,
        conversation_name: props.conversationName,
        conversational_context: props.conversationalContext,
        custom_greeting: props.customGreeting,
        audio_only: props.audioOnly,
        document_ids: stringList(props.documentIds),
        document_tags: stringList(props.documentTags),
        memory_stores: stringList(props.memoryStores),
        callback_url: props.callbackUrl,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listConversations = createAction({
  name: 'list_conversations',
  displayName: 'List Conversations',
  description: 'List Tavus conversations.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/conversations', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getConversation = createAction({
  name: 'get_conversation',
  displayName: 'Get Conversation',
  description: 'Get a Tavus conversation by ID, optionally with verbose event data through query params.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    verbose: Property.Checkbox({ displayName: 'Verbose', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/conversations/${encodeURIComponent(String(props.conversationId))}`, { query: { verbose: props.verbose } })
  },
})

const endConversation = createAction({
  name: 'end_conversation',
  displayName: 'End Conversation',
  description: 'End an active Tavus conversation without deleting its data.',
  requireAuth: true,
  props: { conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }) },
  async run(context) {
    const { conversationId } = context.propsValue as { conversationId: string }
    return tavusRequest(context.auth, `/v2/conversations/${encodeURIComponent(conversationId)}/end`, { method: 'POST' })
  },
})

const deleteConversation = createAction({
  name: 'delete_conversation',
  displayName: 'Delete Conversation',
  description: 'Delete a Tavus conversation. Use End Conversation for normal call cleanup; hard delete removes associated assets.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    hardDelete: Property.Checkbox({ displayName: 'Hard Delete', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the conversation ID.', required: true }),
  },
  async run(context) {
    const { conversationId, hardDelete, confirmation } = context.propsValue as { conversationId: string; hardDelete?: boolean; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${conversationId}`)
    return tavusRequest(context.auth, `/v2/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE', query: { hard: hardDelete } })
  },
})

const recordCanvasInteraction = createAction({
  name: 'record_canvas_interaction',
  displayName: 'Record Canvas Interaction',
  description: 'Record a Magic Canvas interaction while a Tavus conversation is active.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    interaction: Property.Json({ displayName: 'Interaction Body', description: 'Canvas interaction JSON body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/conversations/${encodeURIComponent(String(props.conversationId))}/canvas/interactions`, {
      method: 'POST',
      body: jsonObject(props.interaction, 'Interaction Body'),
    })
  },
})

const listCanvasInteractions = createAction({
  name: 'list_canvas_interactions',
  displayName: 'List Canvas Interactions',
  description: 'List Magic Canvas interactions for a Tavus conversation.',
  requireAuth: true,
  props: {
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
    ...queryProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/conversations/${encodeURIComponent(String(props.conversationId))}/canvas/interactions`, {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const createDeployment = createAction({
  name: 'create_deployment',
  displayName: 'Create Deployment',
  description: 'Create a managed Tavus deployment for widget, embed, or landing-page channels.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Deployment Body', description: 'Create Deployment JSON body from Tavus docs.', required: true }),
  },
  async run(context) {
    const { body } = context.propsValue as { body: unknown }
    return tavusRequest(context.auth, '/v2/deployments', { method: 'POST', body: jsonObject(body, 'Deployment Body') })
  },
})

const listDeployments = createAction({
  name: 'list_deployments',
  displayName: 'List Deployments',
  description: 'List Tavus deployments.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/deployments', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getDeployment = createAction({
  name: 'get_deployment',
  displayName: 'Get Deployment',
  description: 'Get a Tavus deployment by ID.',
  requireAuth: true,
  props: { deploymentId: Property.ShortText({ displayName: 'Deployment ID', required: true }) },
  async run(context) {
    const { deploymentId } = context.propsValue as { deploymentId: string }
    return tavusRequest(context.auth, `/v2/deployments/${encodeURIComponent(deploymentId)}`)
  },
})

const patchDeployment = createAction({
  name: 'patch_deployment',
  displayName: 'Patch Deployment',
  description: 'Patch a Tavus deployment using JSON Patch operations.',
  requireAuth: true,
  props: {
    deploymentId: Property.ShortText({ displayName: 'Deployment ID', required: true }),
    operations: patchOperationsProp,
    ifMatch: Property.ShortText({ displayName: 'If-Match', description: 'Optional ETag for concurrency-safe deployment patching.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/deployments/${encodeURIComponent(String(props.deploymentId))}`, {
      method: 'PATCH',
      body: jsonArray(props.operations, 'JSON Patch Operations'),
      headers: typeof props.ifMatch === 'string' && props.ifMatch ? { 'If-Match': props.ifMatch } : undefined,
    })
  },
})

const deleteDeployment = idDeleteAction('delete_deployment', 'Delete Deployment', 'deployment', 'deploymentId', 'Deployment ID', id => `/v2/deployments/${encodeURIComponent(id)}`)

const getDeploymentInitConfig = createAction({
  name: 'get_deployment_init_config',
  displayName: 'Get Deployment Init Config',
  description: 'Get the public initialization config for a Tavus deployment.',
  requireAuth: true,
  props: { deploymentId: Property.ShortText({ displayName: 'Deployment ID', required: true }) },
  async run(context) {
    const { deploymentId } = context.propsValue as { deploymentId: string }
    return tavusRequest(context.auth, `/v2/deployments/${encodeURIComponent(deploymentId)}/init`)
  },
})

const startDeploymentConversation = createAction({
  name: 'start_deployment_conversation',
  displayName: 'Start Deployment Conversation',
  description: 'Start a conversation from a Tavus deployment.',
  requireAuth: true,
  props: {
    deploymentId: Property.ShortText({ displayName: 'Deployment ID', required: true }),
    body: Property.Json({ displayName: 'Conversation Body', description: 'Optional Start Deployment Conversation body.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/deployments/${encodeURIComponent(String(props.deploymentId))}/start`, {
      method: 'POST',
      body: jsonObject(props.body, 'Conversation Body'),
    })
  },
})

const endDeploymentConversation = createAction({
  name: 'end_deployment_conversation',
  displayName: 'End Deployment Conversation',
  description: 'End a conversation started through a Tavus deployment.',
  requireAuth: true,
  props: {
    deploymentId: Property.ShortText({ displayName: 'Deployment ID', required: true }),
    conversationId: Property.ShortText({ displayName: 'Conversation ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/deployments/${encodeURIComponent(String(props.deploymentId))}/conversations/${encodeURIComponent(String(props.conversationId))}/end`, { method: 'POST' })
  },
})

const createPal = createAction({
  name: 'create_pal',
  displayName: 'Create PAL',
  description: 'Create a Tavus PAL with system prompt, pipeline mode, default face, layers, tools, and knowledge configuration.',
  requireAuth: true,
  props: {
    palName: Property.ShortText({ displayName: 'PAL Name', required: false }),
    systemPrompt: Property.LongText({ displayName: 'System Prompt', required: false }),
    defaultFaceId: Property.ShortText({ displayName: 'Default Face ID', required: true }),
    pipelineMode: Property.StaticDropdown({
      displayName: 'Pipeline Mode',
      required: false,
      defaultValue: 'full',
      options: { options: [{ label: 'Full', value: 'full' }, { label: 'Echo', value: 'echo' }] },
    }),
    documentIds: Property.LongText({ displayName: 'Document IDs', description: 'Comma-separated or JSON array.', required: false }),
    documentTags: Property.LongText({ displayName: 'Document Tags', description: 'Comma-separated or JSON array.', required: false }),
    layers: Property.Json({ displayName: 'Layers', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/pals', {
      method: 'POST',
      body: cleanObject({
        pal_name: props.palName,
        system_prompt: props.systemPrompt,
        default_face_id: props.defaultFaceId,
        pipeline_mode: props.pipelineMode,
        document_ids: stringList(props.documentIds),
        document_tags: stringList(props.documentTags),
        layers: jsonObject(props.layers, 'Layers'),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listPals = createAction({
  name: 'list_pals',
  displayName: 'List PALs',
  description: 'List Tavus PALs.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/pals', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getPal = createAction({
  name: 'get_pal',
  displayName: 'Get PAL',
  description: 'Get a Tavus PAL by ID.',
  requireAuth: true,
  props: { palId: Property.ShortText({ displayName: 'PAL ID', required: true }) },
  async run(context) {
    const { palId } = context.propsValue as { palId: string }
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(palId)}`)
  },
})

const patchPal = createAction({
  name: 'patch_pal',
  displayName: 'Patch PAL',
  description: 'Patch a Tavus PAL using JSON Patch operations.',
  requireAuth: true,
  props: {
    palId: Property.ShortText({ displayName: 'PAL ID', required: true }),
    operations: patchOperationsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(String(props.palId))}`, {
      method: 'PATCH',
      body: jsonArray(props.operations, 'JSON Patch Operations'),
    })
  },
})

const deletePal = idDeleteAction('delete_pal', 'Delete PAL', 'PAL', 'palId', 'PAL ID', id => `/v2/pals/${encodeURIComponent(id)}`)

const checkConferencingUsername = createAction({
  name: 'check_conferencing_username',
  displayName: 'Check Conferencing Username',
  description: 'Check whether a tavusinvite.com conferencing username is available before creating or patching a PAL.',
  requireAuth: true,
  props: { username: Property.ShortText({ displayName: 'Username', required: true }) },
  async run(context) {
    const { username } = context.propsValue as { username: string }
    return tavusRequest(context.auth, '/v2/pals/check-username', { query: { username } })
  },
})

const createTool = createAction({
  name: 'create_tool',
  displayName: 'Create Tool',
  description: 'Create a standalone Tavus tool for PAL LLM/perception/post-call use.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Tool Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: true }),
    parameters: Property.Json({ displayName: 'Parameters JSON Schema', required: false }),
    delivery: Property.Json({ displayName: 'Delivery', description: 'delivery.app_message or delivery.api configuration.', required: false }),
    triggerType: Property.StaticDropdown({
      displayName: 'Trigger Type',
      required: false,
      defaultValue: 'in_call',
      options: { options: [{ label: 'In Call', value: 'in_call' }, { label: 'Post Call', value: 'post_call' }] },
    }),
    origin: Property.StaticDropdown({
      displayName: 'Origin',
      required: false,
      defaultValue: 'llm',
      options: { options: [{ label: 'LLM', value: 'llm' }, { label: 'Vision', value: 'vision' }, { label: 'Audio', value: 'audio' }] },
    }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/tools', {
      method: 'POST',
      body: cleanObject({
        name: props.name,
        description: props.description,
        parameters: jsonObject(props.parameters, 'Parameters JSON Schema'),
        delivery: jsonObject(props.delivery, 'Delivery'),
        trigger_type: props.triggerType,
        origin: props.origin,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listTools = createAction({
  name: 'list_tools',
  displayName: 'List Tools',
  description: 'List Tavus tools, including user-owned tools and optionally built-in system tools.',
  requireAuth: true,
  props: {
    type: Property.ShortText({ displayName: 'Type', description: 'Optional Tavus tool type filter.', required: false }),
    ...queryProps,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/tools', {
      query: cleanObject({ type: props.type, limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getTool = createAction({
  name: 'get_tool',
  displayName: 'Get Tool',
  description: 'Get a Tavus tool by ID. Tavus redacts secret fields in responses.',
  requireAuth: true,
  props: { toolId: Property.ShortText({ displayName: 'Tool ID', required: true }) },
  async run(context) {
    const { toolId } = context.propsValue as { toolId: string }
    return tavusRequest(context.auth, `/v2/tools/${encodeURIComponent(toolId)}`)
  },
})

const updateTool = createAction({
  name: 'update_tool',
  displayName: 'Update Tool',
  description: 'Update mutable fields on a Tavus tool.',
  requireAuth: true,
  props: {
    toolId: Property.ShortText({ displayName: 'Tool ID', required: true }),
    body: Property.Json({ displayName: 'Update Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/tools/${encodeURIComponent(String(props.toolId))}`, {
      method: 'PATCH',
      body: jsonObject(props.body, 'Update Body'),
    })
  },
})

const deleteTool = idDeleteAction('delete_tool', 'Delete Tool', 'tool', 'toolId', 'Tool ID', id => `/v2/tools/${encodeURIComponent(id)}`)

const attachToolsToPal = createAction({
  name: 'attach_tools_to_pal',
  displayName: 'Attach Tools To PAL',
  description: 'Attach one or more standalone Tavus tools to a PAL.',
  requireAuth: true,
  props: {
    palId: Property.ShortText({ displayName: 'PAL ID', required: true }),
    toolIds: Property.LongText({ displayName: 'Tool IDs', description: 'Comma-separated or JSON array.', required: true }),
    configuration: Property.Json({ displayName: 'Configuration', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(String(props.palId))}/tools`, {
      method: 'POST',
      body: cleanObject({ tool_ids: stringList(props.toolIds), configuration: jsonObject(props.configuration, 'Configuration') }),
    })
  },
})

const listPalTools = createAction({
  name: 'list_pal_tools',
  displayName: 'List PAL Tools',
  description: 'List standalone tools currently attached to a Tavus PAL.',
  requireAuth: true,
  props: { palId: Property.ShortText({ displayName: 'PAL ID', required: true }) },
  async run(context) {
    const { palId } = context.propsValue as { palId: string }
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(palId)}/tools`)
  },
})

const detachToolFromPal = createAction({
  name: 'detach_tool_from_pal',
  displayName: 'Detach Tool From PAL',
  description: 'Detach a standalone tool from a Tavus PAL without deleting the tool.',
  requireAuth: true,
  props: {
    palId: Property.ShortText({ displayName: 'PAL ID', required: true }),
    toolId: Property.ShortText({ displayName: 'Tool ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(String(props.palId))}/tools/${encodeURIComponent(String(props.toolId))}`, { method: 'DELETE' })
  },
})

const listSkills = createAction({
  name: 'list_skills',
  displayName: 'List Skills',
  description: 'List Tavus pre-built skills that can be attached to PALs.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/skills', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getSkill = createAction({
  name: 'get_skill',
  displayName: 'Get Skill',
  description: 'Get Tavus skill registry metadata by ID.',
  requireAuth: true,
  props: { skillId: Property.ShortText({ displayName: 'Skill ID', required: true }) },
  async run(context) {
    const { skillId } = context.propsValue as { skillId: string }
    return tavusRequest(context.auth, `/v2/skills/${encodeURIComponent(skillId)}`)
  },
})

const listPalSkills = createAction({
  name: 'list_pal_skills',
  displayName: 'List PAL Skills',
  description: 'List skills attached to a Tavus PAL.',
  requireAuth: true,
  props: { palId: Property.ShortText({ displayName: 'PAL ID', required: true }) },
  async run(context) {
    const { palId } = context.propsValue as { palId: string }
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(palId)}/skills`)
  },
})

const replacePalSkills = createAction({
  name: 'replace_pal_skills',
  displayName: 'Replace PAL Skills',
  description: 'Replace the full skill set on a Tavus PAL. Skills absent from the body are detached.',
  requireAuth: true,
  props: {
    palId: Property.ShortText({ displayName: 'PAL ID', required: true }),
    body: Property.Json({ displayName: 'Skills Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(String(props.palId))}/skills`, {
      method: 'PUT',
      body: jsonObject(props.body, 'Skills Body'),
    })
  },
})

const attachSkillToPal = createAction({
  name: 'attach_skill_to_pal',
  displayName: 'Attach Skill To PAL',
  description: 'Attach or overwrite a Tavus skill configuration on a PAL.',
  requireAuth: true,
  props: {
    palId: Property.ShortText({ displayName: 'PAL ID', required: true }),
    skillId: Property.ShortText({ displayName: 'Skill ID', required: true }),
    configuration: Property.Json({ displayName: 'Configuration', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(String(props.palId))}/skills/${encodeURIComponent(String(props.skillId))}`, {
      method: 'PUT',
      body: cleanObject({ configuration: jsonObject(props.configuration, 'Configuration') }),
    })
  },
})

const updatePalSkill = createAction({
  name: 'update_pal_skill',
  displayName: 'Update PAL Skill',
  description: 'Merge changes into an attached Tavus PAL skill configuration.',
  requireAuth: true,
  props: {
    palId: Property.ShortText({ displayName: 'PAL ID', required: true }),
    skillId: Property.ShortText({ displayName: 'Skill ID', required: true }),
    body: Property.Json({ displayName: 'Update Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(String(props.palId))}/skills/${encodeURIComponent(String(props.skillId))}`, {
      method: 'PATCH',
      body: jsonObject(props.body, 'Update Body'),
    })
  },
})

const detachSkillFromPal = createAction({
  name: 'detach_skill_from_pal',
  displayName: 'Detach Skill From PAL',
  description: 'Detach a Tavus skill from a PAL.',
  requireAuth: true,
  props: {
    palId: Property.ShortText({ displayName: 'PAL ID', required: true }),
    skillId: Property.ShortText({ displayName: 'Skill ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/pals/${encodeURIComponent(String(props.palId))}/skills/${encodeURIComponent(String(props.skillId))}`, { method: 'DELETE' })
  },
})

const createDocument = createAction({
  name: 'create_document',
  displayName: 'Create Document',
  description: 'Create a Tavus knowledge-base document from the documented JSON body.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Document Body', required: true }) },
  async run(context) {
    const { body } = context.propsValue as { body: unknown }
    return tavusRequest(context.auth, '/v2/documents', { method: 'POST', body: jsonObject(body, 'Document Body') })
  },
})

const listDocuments = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List Tavus knowledge-base documents.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/documents', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getDocument = createAction({
  name: 'get_document',
  displayName: 'Get Document',
  description: 'Get a Tavus document by ID.',
  requireAuth: true,
  props: { documentId: Property.ShortText({ displayName: 'Document ID', required: true }) },
  async run(context) {
    const { documentId } = context.propsValue as { documentId: string }
    return tavusRequest(context.auth, `/v2/documents/${encodeURIComponent(documentId)}`)
  },
})

const updateDocument = createAction({
  name: 'update_document',
  displayName: 'Update Document',
  description: 'Update a Tavus document name, tags, or other documented mutable fields.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    body: Property.Json({ displayName: 'Update Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/documents/${encodeURIComponent(String(props.documentId))}`, {
      method: 'PATCH',
      body: jsonObject(props.body, 'Update Body'),
    })
  },
})

const deleteDocument = idDeleteAction('delete_document', 'Delete Document', 'document', 'documentId', 'Document ID', id => `/v2/documents/${encodeURIComponent(id)}`)

const recrawlDocument = createAction({
  name: 'recrawl_document',
  displayName: 'Recrawl Document',
  description: 'Trigger a recrawl for a Tavus website document.',
  requireAuth: true,
  props: { documentId: Property.ShortText({ displayName: 'Document ID', required: true }) },
  async run(context) {
    const { documentId } = context.propsValue as { documentId: string }
    return tavusRequest(context.auth, `/v2/documents/${encodeURIComponent(documentId)}/recrawl`, { method: 'POST' })
  },
})

const createGuardrails = createAction({
  name: 'create_guardrails',
  displayName: 'Create Guardrails',
  description: 'Create Tavus guardrails for PAL behavior boundaries.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Guardrails Body', required: true }) },
  async run(context) {
    const { body } = context.propsValue as { body: unknown }
    return tavusRequest(context.auth, '/v2/guardrails', { method: 'POST', body: jsonObject(body, 'Guardrails Body') })
  },
})

const listGuardrails = createAction({
  name: 'list_guardrails',
  displayName: 'List Guardrails',
  description: 'List Tavus guardrails. Pass legacy=false in query for new integrations.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/guardrails', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getGuardrails = createAction({
  name: 'get_guardrails',
  displayName: 'Get Guardrails',
  description: 'Get Tavus guardrails by ID.',
  requireAuth: true,
  props: { guardrailId: Property.ShortText({ displayName: 'Guardrail ID', required: true }) },
  async run(context) {
    const { guardrailId } = context.propsValue as { guardrailId: string }
    return tavusRequest(context.auth, `/v2/guardrails/${encodeURIComponent(guardrailId)}`)
  },
})

const patchGuardrails = createAction({
  name: 'patch_guardrails',
  displayName: 'Patch Guardrails',
  description: 'Patch Tavus guardrails using JSON Patch operations.',
  requireAuth: true,
  props: {
    guardrailId: Property.ShortText({ displayName: 'Guardrail ID', required: true }),
    operations: patchOperationsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/guardrails/${encodeURIComponent(String(props.guardrailId))}`, {
      method: 'PATCH',
      body: jsonArray(props.operations, 'JSON Patch Operations'),
    })
  },
})

const deleteGuardrails = idDeleteAction('delete_guardrails', 'Delete Guardrails', 'guardrails', 'guardrailId', 'Guardrail ID', id => `/v2/guardrails/${encodeURIComponent(id)}`)

const createObjective = createAction({
  name: 'create_objective',
  displayName: 'Create Objective',
  description: 'Create Tavus objectives for PAL goals and scoring.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Objective Body', required: true }) },
  async run(context) {
    const { body } = context.propsValue as { body: unknown }
    return tavusRequest(context.auth, '/v2/objectives', { method: 'POST', body: jsonObject(body, 'Objective Body') })
  },
})

const listObjectives = createAction({
  name: 'list_objectives',
  displayName: 'List Objectives',
  description: 'List Tavus objectives.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/objectives', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getObjective = createAction({
  name: 'get_objective',
  displayName: 'Get Objective',
  description: 'Get a Tavus objective by ID.',
  requireAuth: true,
  props: { objectiveId: Property.ShortText({ displayName: 'Objective ID', required: true }) },
  async run(context) {
    const { objectiveId } = context.propsValue as { objectiveId: string }
    return tavusRequest(context.auth, `/v2/objectives/${encodeURIComponent(objectiveId)}`)
  },
})

const patchObjective = createAction({
  name: 'patch_objective',
  displayName: 'Patch Objective',
  description: 'Patch a Tavus objective using JSON Patch operations.',
  requireAuth: true,
  props: {
    objectiveId: Property.ShortText({ displayName: 'Objective ID', required: true }),
    operations: patchOperationsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/objectives/${encodeURIComponent(String(props.objectiveId))}`, {
      method: 'PATCH',
      body: jsonArray(props.operations, 'JSON Patch Operations'),
    })
  },
})

const deleteObjective = idDeleteAction('delete_objective', 'Delete Objective', 'objective', 'objectiveId', 'Objective ID', id => `/v2/objectives/${encodeURIComponent(id)}`)

const createPronunciationDictionary = createAction({
  name: 'create_pronunciation_dictionary',
  displayName: 'Create Pronunciation Dictionary',
  description: 'Create a Tavus pronunciation dictionary with custom spoken rules.',
  requireAuth: true,
  props: { body: Property.Json({ displayName: 'Dictionary Body', required: true }) },
  async run(context) {
    const { body } = context.propsValue as { body: unknown }
    return tavusRequest(context.auth, '/v2/pronunciation-dictionaries', { method: 'POST', body: jsonObject(body, 'Dictionary Body') })
  },
})

const listPronunciationDictionaries = createAction({
  name: 'list_pronunciation_dictionaries',
  displayName: 'List Pronunciation Dictionaries',
  description: 'List Tavus pronunciation dictionaries with pagination.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/pronunciation-dictionaries', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getPronunciationDictionary = createAction({
  name: 'get_pronunciation_dictionary',
  displayName: 'Get Pronunciation Dictionary',
  description: 'Get a Tavus pronunciation dictionary by ID.',
  requireAuth: true,
  props: { dictionaryId: Property.ShortText({ displayName: 'Dictionary ID', required: true }) },
  async run(context) {
    const { dictionaryId } = context.propsValue as { dictionaryId: string }
    return tavusRequest(context.auth, `/v2/pronunciation-dictionaries/${encodeURIComponent(dictionaryId)}`)
  },
})

const updatePronunciationDictionary = createAction({
  name: 'update_pronunciation_dictionary',
  displayName: 'Update Pronunciation Dictionary',
  description: 'Update a Tavus pronunciation dictionary using JSON Patch operations.',
  requireAuth: true,
  props: {
    dictionaryId: Property.ShortText({ displayName: 'Dictionary ID', required: true }),
    operations: patchOperationsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, `/v2/pronunciation-dictionaries/${encodeURIComponent(String(props.dictionaryId))}`, {
      method: 'PATCH',
      body: jsonArray(props.operations, 'JSON Patch Operations'),
    })
  },
})

const deletePronunciationDictionary = idDeleteAction('delete_pronunciation_dictionary', 'Delete Pronunciation Dictionary', 'pronunciation dictionary', 'dictionaryId', 'Dictionary ID', id => `/v2/pronunciation-dictionaries/${encodeURIComponent(id)}`)

const createTranscription = createAction({
  name: 'create_transcription',
  displayName: 'Create Transcription',
  description: 'Create a Tavus transcription job for a public or presigned media file URL.',
  requireAuth: true,
  props: {
    fileUrl: Property.ShortText({ displayName: 'File URL', required: true }),
    callbackUrl: Property.ShortText({ displayName: 'Callback URL', description: 'Tavus requires a callback URL for transcription completion or error delivery.', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/transcriptions', {
      method: 'POST',
      body: cleanObject({
        file_url: props.fileUrl,
        callback_url: props.callbackUrl,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listTranscriptions = createAction({
  name: 'list_transcriptions',
  displayName: 'List Transcriptions',
  description: 'List Tavus transcriptions with pagination.',
  requireAuth: true,
  props: queryProps,
  async run(context) {
    const props = context.propsValue as JsonRecord
    return tavusRequest(context.auth, '/v2/transcriptions', {
      query: cleanObject({ limit: props.limit, page: props.page, ...jsonObject(props.query, 'Additional Query Params') }),
    })
  },
})

const getTranscription = createAction({
  name: 'get_transcription',
  displayName: 'Get Transcription',
  description: 'Get a Tavus transcription by ID. Transcript text can contain sensitive conversation or media contents.',
  requireAuth: true,
  props: { transcriptionId: Property.ShortText({ displayName: 'Transcription ID', required: true }) },
  async run(context) {
    const { transcriptionId } = context.propsValue as { transcriptionId: string }
    return tavusRequest(context.auth, `/v2/transcriptions/${encodeURIComponent(transcriptionId)}`)
  },
})

const deleteTranscription = idDeleteAction('delete_transcription', 'Delete Transcription', 'transcription', 'transcriptionId', 'Transcription ID', id => `/v2/transcriptions/${encodeURIComponent(id)}`)

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Tavus API call. Non-GET calls require confirmation.',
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
          { label: 'PATCH', value: 'PATCH' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path under https://tavusapi.com, for example /v2/videos.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET') as TavusMethod
    if (method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom Tavus calls.')
    return tavusRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query Params'),
      body: method === 'GET' ? undefined : jsonValue(props.body, 'Body'),
    })
  },
})

const videoStatusChanged = statusTrigger('video_status_changed', 'Video Status Changed', 'Triggers when a specific Tavus generated video status changes.', 'videoId', 'Video ID', id => `/v2/videos/${encodeURIComponent(id)}`)
const videoReady = statusTrigger('video_ready', 'Video Ready', 'Triggers when a specific Tavus generated video reaches ready.', 'videoId', 'Video ID', id => `/v2/videos/${encodeURIComponent(id)}`, ['ready'])
const videoFailed = statusTrigger('video_failed', 'Video Failed', 'Triggers when a specific Tavus generated video reaches error.', 'videoId', 'Video ID', id => `/v2/videos/${encodeURIComponent(id)}`, ['error'])
const faceStatusChanged = statusTrigger('face_status_changed', 'Face Status Changed', 'Triggers when a specific Tavus face status changes.', 'faceId', 'Face ID', id => `/v2/faces/${encodeURIComponent(id)}`)
const faceReady = statusTrigger('face_ready', 'Face Ready', 'Triggers when a specific Tavus face reaches ready.', 'faceId', 'Face ID', id => `/v2/faces/${encodeURIComponent(id)}`, ['ready'])
const faceFailed = statusTrigger('face_failed', 'Face Failed', 'Triggers when a specific Tavus face reaches error.', 'faceId', 'Face ID', id => `/v2/faces/${encodeURIComponent(id)}`, ['error'])
const conversationStatusChanged = statusTrigger('conversation_status_changed', 'Conversation Status Changed', 'Triggers when a specific Tavus conversation status changes.', 'conversationId', 'Conversation ID', id => `/v2/conversations/${encodeURIComponent(id)}`)
const conversationEnded = statusTrigger('conversation_ended', 'Conversation Ended', 'Triggers when a specific Tavus conversation ends.', 'conversationId', 'Conversation ID', id => `/v2/conversations/${encodeURIComponent(id)}`, ['ended', 'completed'])

export const tavus = createPiece({
  displayName: 'Tavus',
  description: 'Create Tavus AI faces, videos, PALs, conversations, deployments, tools, documents, guardrails, objectives, and pronunciation dictionaries.',
  logoUrl: 'https://weavz.io/integrations/tavus.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Tavus API key. Calls are sent with the x-api-key header.',
    required: true,
  }),
  actions: [
    generateVideo,
    listVideos,
    getVideo,
    renameVideo,
    deleteVideo,
    createFace,
    listFaces,
    getFace,
    renameFace,
    deleteFace,
    listVoices,
    createConversation,
    listConversations,
    getConversation,
    endConversation,
    deleteConversation,
    recordCanvasInteraction,
    listCanvasInteractions,
    createDeployment,
    listDeployments,
    getDeployment,
    patchDeployment,
    deleteDeployment,
    getDeploymentInitConfig,
    startDeploymentConversation,
    endDeploymentConversation,
    createPal,
    listPals,
    getPal,
    patchPal,
    deletePal,
    checkConferencingUsername,
    createTool,
    listTools,
    getTool,
    updateTool,
    deleteTool,
    attachToolsToPal,
    listPalTools,
    detachToolFromPal,
    listSkills,
    getSkill,
    listPalSkills,
    replacePalSkills,
    attachSkillToPal,
    updatePalSkill,
    detachSkillFromPal,
    createDocument,
    listDocuments,
    getDocument,
    updateDocument,
    deleteDocument,
    recrawlDocument,
    createGuardrails,
    listGuardrails,
    getGuardrails,
    patchGuardrails,
    deleteGuardrails,
    createObjective,
    listObjectives,
    getObjective,
    patchObjective,
    deleteObjective,
    createPronunciationDictionary,
    listPronunciationDictionaries,
    getPronunciationDictionary,
    updatePronunciationDictionary,
    deletePronunciationDictionary,
    createTranscription,
    listTranscriptions,
    getTranscription,
    deleteTranscription,
    customApiCall,
  ],
  triggers: [
    videoStatusChanged,
    videoReady,
    videoFailed,
    faceStatusChanged,
    faceReady,
    faceFailed,
    conversationStatusChanged,
    conversationEnded,
  ],
})
