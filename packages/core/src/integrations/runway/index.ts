import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.dev.runwayml.com/v1'
const RUNWAY_VERSION = '2024-11-06'

type JsonRecord = Record<string, unknown>

function runwayToken(auth: unknown): string {
  return secretTextValue(auth, 'Runway API key')
}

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

function jsonObject(value: unknown, label: string): JsonRecord {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
    return parsed
  }
  if (!isRecord(value)) throw new Error(`${label} must be a JSON object.`)
  return value
}

function optionalJsonObject(value: unknown, label: string): JsonRecord | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = jsonObject(value, label)
  return Object.keys(parsed).length > 0 ? parsed : undefined
}

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined && item !== null && item !== '') cleaned[key] = item
  }
  return cleaned
}

function bodyWithExtra(base: JsonRecord, extra: unknown): JsonRecord {
  return cleanObject({ ...base, ...jsonObject(extra, 'Advanced Fields') })
}

function numberValue(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

function runwayPath(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`
  if (!clean.startsWith('/')) throw new Error('Path is required.')
  return clean
}

async function runwayRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: JsonRecord; query?: JsonRecord } = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${runwayPath(path)}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${runwayToken(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Runway-Version': RUNWAY_VERSION,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Runway API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

function mediaUriFromFile(file: unknown, fallbackName: string): Promise<string> {
  return resolveFileInput(file, { defaultFilename: fallbackName }).then(resolved => `data:${resolved.mimeType};base64,${resolved.base64}`)
}

const modelProp = (defaultValue: string, description: string) => Property.ShortText({
  displayName: 'Model',
  description,
  required: false,
  defaultValue,
})

const ratioProp = Property.ShortText({
  displayName: 'Ratio',
  description: 'Runway ratio or output dimensions, for example 1280:720, 720:1280, 1920:1080, 1080:1920, or a current model-specific value.',
  required: false,
})

const durationProp = Property.Number({
  displayName: 'Duration Seconds',
  description: 'Output length in seconds. Allowed values are model-specific.',
  required: false,
})

const seedProp = Property.Number({ displayName: 'Seed', required: false })

const contentModerationProp = Property.Json({
  displayName: 'Content Moderation',
  description: 'Optional Runway contentModeration object, for example {"publicFigureThreshold":"auto"}.',
  required: false,
})

const advancedFieldsProp = Property.Json({
  displayName: 'Advanced Fields',
  description: 'Optional extra Runway request fields for the selected model, such as referenceImages, keyframes, audio, quality, or model-specific controls.',
  required: false,
})

const generateVideoAction = createAction({
  name: 'generate_video',
  displayName: 'Generate Video',
  description: 'Compatibility action for Runway video generation. Uses image-to-video when an image is provided, otherwise text-to-video.',
  requireAuth: true,
  props: {
    model: modelProp('gen4.5', 'Runway video model ID. This is free text so newly released models can be used immediately.'),
    promptText: Property.LongText({ displayName: 'Prompt', required: true }),
    imageUrl: Property.ShortText({ displayName: 'Image URL or Runway URI', description: 'Optional source image URL, data URI, or runway:// upload URI.', required: false }),
    imageFile: Property.File({ displayName: 'Image File', description: 'Optional image file. Converted to a data URI for smaller images.', required: false }),
    ratio: ratioProp,
    duration: durationProp,
    seed: seedProp,
    contentModeration: contentModerationProp,
    advancedFields: advancedFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as {
      model?: string
      promptText: string
      imageUrl?: string
      imageFile?: unknown
      ratio?: string
      duration?: number
      seed?: number
      contentModeration?: unknown
      advancedFields?: unknown
    }
    const promptImage = props.imageUrl || (props.imageFile ? await mediaUriFromFile(props.imageFile, 'prompt-image') : undefined)
    const body = bodyWithExtra({
      model: props.model || 'gen4.5',
      promptText: props.promptText,
      promptImage,
      ratio: props.ratio,
      duration: numberValue(props.duration),
      seed: numberValue(props.seed),
      contentModeration: optionalJsonObject(props.contentModeration, 'Content Moderation'),
    }, props.advancedFields)
    return runwayRequest(context.auth, promptImage ? '/image_to_video' : '/text_to_video', { method: 'POST', body })
  },
})

const textToVideoAction = createAction({
  name: 'text_to_video',
  displayName: 'Text to Video',
  description: 'Start a Runway text-to-video task.',
  requireAuth: true,
  props: {
    model: modelProp('gen4.5', 'Runway text-to-video model ID.'),
    promptText: Property.LongText({ displayName: 'Prompt', required: true }),
    ratio: ratioProp,
    duration: durationProp,
    seed: seedProp,
    contentModeration: contentModerationProp,
    advancedFields: advancedFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as any
    return runwayRequest(context.auth, '/text_to_video', {
      method: 'POST',
      body: bodyWithExtra({
        model: props.model || 'gen4.5',
        promptText: props.promptText,
        ratio: props.ratio,
        duration: numberValue(props.duration),
        seed: numberValue(props.seed),
        contentModeration: optionalJsonObject(props.contentModeration, 'Content Moderation'),
      }, props.advancedFields),
    })
  },
})

const imageToVideoAction = createAction({
  name: 'image_to_video',
  displayName: 'Image to Video',
  description: 'Start a Runway image-to-video task from a URL, runway:// upload URI, data URI, or file input.',
  requireAuth: true,
  props: {
    model: modelProp('gen4.5', 'Runway image-to-video model ID.'),
    promptText: Property.LongText({ displayName: 'Prompt', required: false }),
    promptImage: Property.ShortText({ displayName: 'Prompt Image URL or Runway URI', required: false }),
    imageFile: Property.File({ displayName: 'Prompt Image File', description: 'Converted to a data URI for smaller images.', required: false }),
    ratio: ratioProp,
    duration: durationProp,
    seed: seedProp,
    contentModeration: contentModerationProp,
    advancedFields: advancedFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as any
    const promptImage = props.promptImage || (props.imageFile ? await mediaUriFromFile(props.imageFile, 'prompt-image') : undefined)
    if (!promptImage) throw new Error('Provide Prompt Image URL or Prompt Image File.')
    return runwayRequest(context.auth, '/image_to_video', {
      method: 'POST',
      body: bodyWithExtra({
        model: props.model || 'gen4.5',
        promptText: props.promptText,
        promptImage,
        ratio: props.ratio,
        duration: numberValue(props.duration),
        seed: numberValue(props.seed),
        contentModeration: optionalJsonObject(props.contentModeration, 'Content Moderation'),
      }, props.advancedFields),
    })
  },
})

const videoToVideoAction = createAction({
  name: 'video_to_video',
  displayName: 'Video to Video',
  description: 'Start a Runway video-to-video task for editing or transforming existing video.',
  requireAuth: true,
  props: {
    model: modelProp('aleph2', 'Runway video-to-video model ID, such as aleph2, seedance2, or another current model.'),
    promptText: Property.LongText({ displayName: 'Prompt', required: true }),
    videoUri: Property.ShortText({ displayName: 'Video URL or Runway URI', required: false }),
    videoFile: Property.File({ displayName: 'Video File', description: 'Converted to a data URI for small videos. Use ephemeral upload for larger videos.', required: false }),
    ratio: ratioProp,
    duration: durationProp,
    seed: seedProp,
    contentModeration: contentModerationProp,
    advancedFields: advancedFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as any
    const videoUri = props.videoUri || (props.videoFile ? await mediaUriFromFile(props.videoFile, 'prompt-video.mp4') : undefined)
    if (!videoUri) throw new Error('Provide Video URL or Runway URI, or upload a Video File.')
    return runwayRequest(context.auth, '/video_to_video', {
      method: 'POST',
      body: bodyWithExtra({
        model: props.model || 'aleph2',
        promptText: props.promptText,
        videoUri,
        promptVideo: videoUri,
        ratio: props.ratio,
        duration: numberValue(props.duration),
        seed: numberValue(props.seed),
        contentModeration: optionalJsonObject(props.contentModeration, 'Content Moderation'),
      }, props.advancedFields),
    })
  },
})

const textToImageAction = createAction({
  name: 'text_to_image',
  displayName: 'Text to Image',
  description: 'Start a Runway text-to-image task with optional reference images.',
  requireAuth: true,
  props: {
    model: modelProp('gen4_image', 'Runway image model ID, such as gen4_image, gen4_image_turbo, gemini_image3_pro, or gpt_image_2.'),
    promptText: Property.LongText({ displayName: 'Prompt', required: true }),
    ratio: ratioProp,
    referenceImages: Property.Json({
      displayName: 'Reference Images',
      description: 'Optional Runway referenceImages array. Each item can include uri and tag.',
      required: false,
    }),
    seed: seedProp,
    contentModeration: contentModerationProp,
    advancedFields: advancedFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as any
    return runwayRequest(context.auth, '/text_to_image', {
      method: 'POST',
      body: bodyWithExtra({
        model: props.model || 'gen4_image',
        promptText: props.promptText,
        ratio: props.ratio,
        referenceImages: props.referenceImages,
        seed: numberValue(props.seed),
        contentModeration: optionalJsonObject(props.contentModeration, 'Content Moderation'),
      }, props.advancedFields),
    })
  },
})

const imageUpscaleAction = createAction({
  name: 'image_upscale',
  displayName: 'Image Upscale',
  description: 'Start a Runway image upscale task.',
  requireAuth: true,
  props: {
    model: modelProp('magnific_precision_upscaler_v2', 'Runway image upscale model ID.'),
    imageUri: Property.ShortText({ displayName: 'Image URL or Runway URI', required: false }),
    imageFile: Property.File({ displayName: 'Image File', description: 'Converted to a data URI for smaller images.', required: false }),
    advancedFields: advancedFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as any
    const imageUri = props.imageUri || (props.imageFile ? await mediaUriFromFile(props.imageFile, 'image') : undefined)
    if (!imageUri) throw new Error('Provide Image URL or Runway URI, or upload an Image File.')
    return runwayRequest(context.auth, '/image_upscale', {
      method: 'POST',
      body: bodyWithExtra({ model: props.model || 'magnific_precision_upscaler_v2', imageUri }, props.advancedFields),
    })
  },
})

const videoUpscaleAction = createAction({
  name: 'video_upscale',
  displayName: 'Video Upscale',
  description: 'Start a Runway video upscale task.',
  requireAuth: true,
  props: {
    model: modelProp('veo3.1', 'Runway video upscale or enhancement model ID. Use the current model ID from Runway docs.'),
    videoUri: Property.ShortText({ displayName: 'Video URL or Runway URI', required: false }),
    videoFile: Property.File({ displayName: 'Video File', description: 'Converted to a data URI for small videos. Use ephemeral upload for larger videos.', required: false }),
    advancedFields: advancedFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as any
    const videoUri = props.videoUri || (props.videoFile ? await mediaUriFromFile(props.videoFile, 'video.mp4') : undefined)
    if (!videoUri) throw new Error('Provide Video URL or Runway URI, or upload a Video File.')
    return runwayRequest(context.auth, '/video_upscale', {
      method: 'POST',
      body: bodyWithExtra({ model: props.model, videoUri }, props.advancedFields),
    })
  },
})

const startTaskAction = createAction({
  name: 'start_task',
  displayName: 'Start Generation Task',
  description: 'Start any documented Runway generation endpoint with a custom JSON body.',
  requireAuth: true,
  props: {
    endpoint: Property.StaticDropdown({
      displayName: 'Endpoint',
      required: true,
      options: {
        options: [
          { label: 'Text to Video', value: '/text_to_video' },
          { label: 'Image to Video', value: '/image_to_video' },
          { label: 'Video to Video', value: '/video_to_video' },
          { label: 'Text to Image', value: '/text_to_image' },
          { label: 'Image Upscale', value: '/image_upscale' },
          { label: 'Video Upscale', value: '/video_upscale' },
          { label: 'Character Performance', value: '/character_performance' },
          { label: 'Sound Effect', value: '/sound_effect' },
          { label: 'Text to Speech', value: '/text_to_speech' },
          { label: 'Speech to Speech', value: '/speech_to_speech' },
          { label: 'Voice Dubbing', value: '/voice_dubbing' },
          { label: 'Voice Isolation', value: '/voice_isolation' },
        ],
      },
    }),
    body: Property.Json({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const { endpoint, body } = context.propsValue as { endpoint: string; body: unknown }
    return runwayRequest(context.auth, endpoint, { method: 'POST', body: jsonObject(body, 'Body') })
  },
})

const runRecipeAction = createAction({
  name: 'run_recipe',
  displayName: 'Run Recipe',
  description: 'Run a Runway recipe for ads, product visuals, UGC, campaign imagery, or multi-shot video.',
  requireAuth: true,
  props: {
    recipe: Property.StaticDropdown({
      displayName: 'Recipe',
      required: true,
      options: {
        options: [
          { label: 'Marketing Stock Image', value: 'marketing_stock_image' },
          { label: 'Multi-Shot Video', value: 'multi_shot_video' },
          { label: 'Product Ad', value: 'product_ad' },
          { label: 'Product Campaign Image', value: 'product_campaign_image' },
          { label: 'Product Swap', value: 'product_swap' },
          { label: 'Product UGC', value: 'product_ugc' },
        ],
      },
    }),
    body: Property.Json({
      displayName: 'Recipe Body',
      description: 'Recipe request JSON. Include version, media uri objects, prompt, duration, ratio, and other fields required by the selected recipe.',
      required: true,
    }),
  },
  async run(context) {
    const { recipe, body } = context.propsValue as { recipe: string; body: unknown }
    return runwayRequest(context.auth, `/recipes/${recipe}`, { method: 'POST', body: jsonObject(body, 'Recipe Body') })
  },
})

const createEphemeralUploadAction = createAction({
  name: 'create_ephemeral_upload',
  displayName: 'Create Ephemeral Upload',
  description: 'Create a Runway ephemeral upload session and return the multipart upload URL, fields, and runway:// URI.',
  requireAuth: true,
  props: {
    filename: Property.ShortText({ displayName: 'Filename', description: 'Filename with an extension matching the file contents.', required: true }),
  },
  async run(context) {
    const { filename } = context.propsValue as { filename: string }
    return runwayRequest(context.auth, '/uploads', { method: 'POST', body: { filename, type: 'ephemeral' } })
  },
})

const uploadEphemeralFileAction = createAction({
  name: 'upload_ephemeral_file',
  displayName: 'Upload Ephemeral File',
  description: 'Upload an image, video, or audio file to Runway and return a temporary runway:// URI for generation inputs.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', description: 'File URL, data URI, base64 payload, Blob, or inline file object.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename Override', description: 'Optional filename with an extension matching the file contents.', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', description: 'Required because this sends media to Runway storage.', required: true, defaultValue: false }),
  },
  async run(context) {
    const { file, filename, confirmUpload } = context.propsValue as { file: unknown; filename?: string; confirmUpload?: boolean }
    if (confirmUpload !== true) throw new Error('Confirm Upload must be checked to upload media to Runway.')
    const resolved = await resolveFileInput(file, { defaultFilename: filename || 'runway-upload' })
    const upload = await runwayRequest<{ uploadUrl: string; fields?: JsonRecord; runwayUri: string }>(context.auth, '/uploads', {
      method: 'POST',
      body: { filename: filename || resolved.filename, type: 'ephemeral' },
    })
    const form = new FormData()
    for (const [key, value] of Object.entries(upload.fields ?? {})) {
      form.append(key, String(value))
    }
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), filename || resolved.filename)
    const response = await fetch(upload.uploadUrl, { method: 'POST', body: form })
    const text = await response.text()
    if (!response.ok) throw new Error(`Runway upload error (${response.status}): ${text || response.statusText}`)
    return {
      runwayUri: upload.runwayUri,
      filename: filename || resolved.filename,
      mimeType: resolved.mimeType,
      sizeBytes: resolved.bytes.byteLength,
      uploadStatus: response.status,
    }
  },
})

const createDataUriFromFileAction = createAction({
  name: 'create_data_uri_from_file',
  displayName: 'Create Data URI from File',
  description: 'Convert a file input into a data URI that can be used in Runway media fields when it fits Runway data URI limits.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename Override', required: false }),
  },
  async run(context) {
    const { file, filename } = context.propsValue as { file: unknown; filename?: string }
    const resolved = await resolveFileInput(file, { defaultFilename: filename || 'runway-input' })
    return {
      dataUri: `data:${resolved.mimeType};base64,${resolved.base64}`,
      filename: filename || resolved.filename,
      mimeType: resolved.mimeType,
      sizeBytes: resolved.bytes.byteLength,
    }
  },
})

const getTaskAction = createAction({
  name: 'get_task',
  displayName: 'Get Task',
  description: 'Get the status, progress, failure details, and output URLs for a Runway task.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    return runwayRequest(context.auth, `/tasks/${encodeURIComponent(taskId)}`)
  },
})

const cancelOrDeleteTaskAction = createAction({
  name: 'cancel_or_delete_task',
  displayName: 'Cancel or Delete Task',
  description: 'Cancel a pending/running Runway task, or delete a terminal task, using the official task deletion endpoint.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the task ID.', required: true }),
  },
  async run(context) {
    const { taskId, confirmation } = context.propsValue as { taskId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${taskId}`)
    return runwayRequest(context.auth, `/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' })
  },
})

const listAssetsAction = createAction({
  name: 'list_assets',
  displayName: 'Get Task Outputs',
  description: 'Compatibility action. Retrieves output asset URLs from a known Runway task because current Runway docs do not expose a task-list endpoint.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const { taskId } = context.propsValue as { taskId: string }
    const task = await runwayRequest<JsonRecord>(context.auth, `/tasks/${encodeURIComponent(taskId)}`)
    return { taskId, status: task.status, output: task.output ?? [], task }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom call to the Runway API. Non-GET calls require confirmation.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /v1, for example /tasks/task_id.', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', description: 'Required for non-GET custom calls.', required: false, defaultValue: false }),
  },
  async run(context) {
    const { method, path, body, query, confirmMutation } = context.propsValue as any
    if (method !== 'GET' && confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return runwayRequest(context.auth, path, {
      method,
      body: method === 'GET' ? undefined : jsonObject(body, 'Body'),
      query: jsonObject(query, 'Query Params'),
    })
  },
})

function taskStatusTrigger(name: string, displayName: string, statusFilter?: string) {
  return createTrigger({
    name,
    displayName,
    description: statusFilter
      ? `Triggers when a specific Runway task reaches ${statusFilter}.`
      : 'Triggers when a specific Runway task status changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
    },
    sampleData: {
      id: 'task_123',
      status: statusFilter || 'RUNNING',
      progress: 0.7,
      output: ['https://example.com/video.mp4'],
      createdAt: '2026-06-30T00:00:00Z',
    },
    async onEnable(context) {
      const { taskId } = context.propsValue as { taskId: string }
      const task = await runwayRequest<JsonRecord>(context.auth, `/tasks/${encodeURIComponent(taskId)}`)
      await context.store.put(`${name}:lastStatus:${taskId}`, String(task.status ?? ''))
    },
    async onDisable(context) {
      const { taskId } = context.propsValue as { taskId: string }
      await context.store.delete(`${name}:lastStatus:${taskId}`)
    },
    async run(context) {
      const { taskId } = context.propsValue as { taskId: string }
      const task = await runwayRequest<JsonRecord>(context.auth, `/tasks/${encodeURIComponent(taskId)}`)
      const status = String(task.status ?? '')
      const key = `${name}:lastStatus:${taskId}`
      const previousStatus = await context.store.get(key) as string | null
      await context.store.put(key, status)
      if (statusFilter) {
        return status === statusFilter && previousStatus !== statusFilter ? [task] : []
      }
      return previousStatus && previousStatus !== status ? [task] : []
    },
  })
}

const taskStatusChangedTrigger = taskStatusTrigger('task_status_changed', 'Task Status Changed')
const taskCompletedTrigger = taskStatusTrigger('task_completed', 'Task Completed', 'SUCCEEDED')
const taskFailedTrigger = taskStatusTrigger('task_failed', 'Task Failed', 'FAILED')

export const runway = createPiece({
  displayName: 'Runway',
  description: 'Generate and edit videos, images, audio, product ads, UGC, and campaign media with Runway.',
  logoUrl: 'https://weavz.io/integrations/runway.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Runway API key from the developer portal.',
    required: true,
  }),
  actions: [
    generateVideoAction,
    textToVideoAction,
    imageToVideoAction,
    videoToVideoAction,
    textToImageAction,
    imageUpscaleAction,
    videoUpscaleAction,
    startTaskAction,
    runRecipeAction,
    createEphemeralUploadAction,
    uploadEphemeralFileAction,
    createDataUriFromFileAction,
    getTaskAction,
    cancelOrDeleteTaskAction,
    listAssetsAction,
    customApiCallAction,
  ],
  triggers: [taskStatusChangedTrigger, taskCompletedTrigger, taskFailedTrigger],
})
