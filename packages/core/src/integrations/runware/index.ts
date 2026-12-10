import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type WebCryptoLike = {
  randomUUID?: () => string
  getRandomValues?: (array: Uint8Array) => Uint8Array
}

const API_BASE_URL = 'https://api.runware.ai/v1'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(value: string): unknown {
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
    const parsed = parseJson(value)
    if (isRecord(parsed)) return parsed
  }
  if (isRecord(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): JsonRecord[] {
  if (value === undefined || value === null || value === '') return []
  const parsed = typeof value === 'string' ? parseJson(value) : value
  if (Array.isArray(parsed) && parsed.every(isRecord)) return parsed
  if (isRecord(parsed)) return [parsed]
  throw new Error(`${label} must be a JSON object or array of JSON objects.`)
}

function cleanObject(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    output[key] = value
  }
  return output
}

function bodyWithExtra(base: JsonRecord, extra: unknown): JsonRecord {
  return cleanObject({ ...base, ...jsonObject(extra, 'Additional Fields') })
}

function randomTaskUuid(): string {
  const cryptoObject = (globalThis as unknown as { crypto?: WebCryptoLike }).crypto
  if (typeof cryptoObject?.randomUUID === 'function') return cryptoObject.randomUUID()

  const bytes = new Uint8Array(16)
  if (typeof cryptoObject?.getRandomValues === 'function') {
    cryptoObject.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function taskUuid(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : randomTaskUuid()
}

function runwareToken(auth: unknown): string {
  return secretTextValue(auth, 'Runware API key')
}

async function imageInputFromProps(file: unknown, directInput: unknown): Promise<unknown> {
  if (file !== undefined && file !== null && file !== '') {
    const resolved = await resolveFileInput(file, { defaultFilename: 'runware-input' })
    return `data:${resolved.mimeType};base64,${resolved.base64}`
  }
  return directInput
}

async function runwareRequest<T = unknown>(auth: unknown, tasks: JsonRecord | JsonRecord[]): Promise<T> {
  const response = await fetch(API_BASE_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${runwareToken(auth)}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(Array.isArray(tasks) ? tasks : [tasks]),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Runware API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  if (isRecord(parsed) && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    throw new Error(`Runware task error: ${JSON.stringify(parsed.errors)}`)
  }
  return parsed as T
}

const taskUuidProp = Property.ShortText({
  displayName: 'Task UUID',
  description: 'Optional idempotency/correlation UUID. Leave blank to generate one at run time.',
  required: false,
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional official Runware task fields to merge into the request.',
  required: false,
})

const deliveryMethodProp = Property.StaticDropdown({
  displayName: 'Delivery Method',
  required: false,
  defaultValue: 'sync',
  options: {
    options: [
      { label: 'Synchronous', value: 'sync' },
      { label: 'Asynchronous', value: 'async' },
      { label: 'Stream', value: 'stream' },
    ],
  },
})

const runTasksAction = createAction({
  name: 'run_tasks',
  displayName: 'Run Tasks',
  description: 'Run one or more Runware REST tasks against the unified image, video, audio, 3D, text, utility, or model catalog API.',
  requireAuth: true,
  props: {
    tasks: Property.Json({
      displayName: 'Tasks',
      description: 'A single task object or an array of task objects. Use current Runware taskType values and model IDs.',
      required: true,
    }),
  },
  async run(context) {
    const { tasks } = context.propsValue as { tasks: unknown }
    return runwareRequest(context.auth, jsonArray(tasks, 'Tasks'))
  },
})

const imageInferenceAction = createAction({
  name: 'image_inference',
  displayName: 'Image Inference',
  description: 'Generate images with any current Runware image model ID.',
  requireAuth: true,
  props: {
    taskUuid: taskUuidProp,
    model: Property.ShortText({ displayName: 'Model', description: 'Current Runware model ID, for example xai:grok-imagine@image-quality.', required: true }),
    positivePrompt: Property.LongText({ displayName: 'Positive Prompt', required: true }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    width: Property.Number({ displayName: 'Width', required: false, defaultValue: 1024 }),
    height: Property.Number({ displayName: 'Height', required: false, defaultValue: 1024 }),
    numberResults: Property.Number({ displayName: 'Number Of Results', required: false }),
    outputFormat: Property.ShortText({ displayName: 'Output Format', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    deliveryMethod: deliveryMethodProp,
    includeCost: Property.Checkbox({ displayName: 'Include Cost', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({
      taskType: 'imageInference',
      taskUUID: taskUuid(props.taskUuid),
      model: props.model,
      positivePrompt: props.positivePrompt,
      negativePrompt: props.negativePrompt,
      width: props.width,
      height: props.height,
      numberResults: props.numberResults,
      outputFormat: props.outputFormat,
      seed: props.seed,
      deliveryMethod: props.deliveryMethod,
      includeCost: props.includeCost,
    }, props.additionalFields))
  },
})

const videoInferenceAction = createAction({
  name: 'video_inference',
  displayName: 'Video Inference',
  description: 'Generate video with any current Runware video model ID, including Kling-hosted models available through Runware.',
  requireAuth: true,
  props: {
    taskUuid: taskUuidProp,
    model: Property.ShortText({ displayName: 'Model', description: 'Current Runware video model ID.', required: true }),
    positivePrompt: Property.LongText({ displayName: 'Positive Prompt', required: true }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    duration: Property.Number({ displayName: 'Duration Seconds', required: false }),
    deliveryMethod: deliveryMethodProp,
    includeCost: Property.Checkbox({ displayName: 'Include Cost', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({
      taskType: 'videoInference',
      taskUUID: taskUuid(props.taskUuid),
      model: props.model,
      positivePrompt: props.positivePrompt,
      negativePrompt: props.negativePrompt,
      width: props.width,
      height: props.height,
      duration: props.duration,
      deliveryMethod: props.deliveryMethod,
      includeCost: props.includeCost,
    }, props.additionalFields))
  },
})

const audioInferenceAction = createAction({
  name: 'audio_inference',
  displayName: 'Audio Inference',
  description: 'Generate speech, music, or audio with any current Runware audio model ID.',
  requireAuth: true,
  props: {
    taskUuid: taskUuidProp,
    model: Property.ShortText({ displayName: 'Model', description: 'Current Runware audio model ID.', required: true }),
    text: Property.LongText({ displayName: 'Text', description: 'Convenience speech.text value. Use Speech JSON for richer payloads.', required: false }),
    speech: Property.Json({ displayName: 'Speech JSON', required: false }),
    deliveryMethod: deliveryMethodProp,
    includeCost: Property.Checkbox({ displayName: 'Include Cost', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({
      taskType: 'audioInference',
      taskUUID: taskUuid(props.taskUuid),
      model: props.model,
      speech: props.speech || (props.text ? { text: props.text } : undefined),
      deliveryMethod: props.deliveryMethod,
      includeCost: props.includeCost,
    }, props.additionalFields))
  },
})

const textInferenceAction = createAction({
  name: 'text_inference',
  displayName: 'Text Inference',
  description: 'Run text inference with any current Runware text model ID.',
  requireAuth: true,
  props: {
    taskUuid: taskUuidProp,
    model: Property.ShortText({ displayName: 'Model', description: 'Current Runware text model ID.', required: true }),
    prompt: Property.LongText({ displayName: 'Prompt', description: 'Convenience prompt. Use Messages JSON for chat payloads.', required: false }),
    messages: Property.Json({ displayName: 'Messages JSON', required: false }),
    settings: Property.Json({ displayName: 'Settings', required: false }),
    deliveryMethod: deliveryMethodProp,
    includeCost: Property.Checkbox({ displayName: 'Include Cost', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({
      taskType: 'textInference',
      taskUUID: taskUuid(props.taskUuid),
      model: props.model,
      prompt: props.prompt,
      messages: props.messages,
      settings: props.settings,
      deliveryMethod: props.deliveryMethod,
      includeCost: props.includeCost,
    }, props.additionalFields))
  },
})

const threeDInferenceAction = createAction({
  name: 'three_d_inference',
  displayName: '3D Inference',
  description: 'Generate 3D assets with any current Runware 3D model ID.',
  requireAuth: true,
  props: {
    taskUuid: taskUuidProp,
    model: Property.ShortText({ displayName: 'Model', description: 'Current Runware 3D model ID.', required: true }),
    positivePrompt: Property.LongText({ displayName: 'Positive Prompt', required: false }),
    inputImage: Property.LongText({ displayName: 'Input Image', description: 'Optional URL, UUID, base64, or data URI.', required: false }),
    deliveryMethod: deliveryMethodProp,
    includeCost: Property.Checkbox({ displayName: 'Include Cost', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({
      taskType: '3dInference',
      taskUUID: taskUuid(props.taskUuid),
      model: props.model,
      positivePrompt: props.positivePrompt,
      inputImage: props.inputImage,
      deliveryMethod: props.deliveryMethod,
      includeCost: props.includeCost,
    }, props.additionalFields))
  },
})

const uploadImageAction = createAction({
  name: 'upload_image',
  displayName: 'Upload Image',
  description: 'Upload an image for use as a Runware input UUID or reusable task input.',
  requireAuth: true,
  props: {
    taskUuid: taskUuidProp,
    inputImage: Property.LongText({ displayName: 'Input Image', description: 'Image URL, data URI, or base64. Use File to upload a Weavz file input.', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({
      taskType: 'imageUpload',
      taskUUID: taskUuid(props.taskUuid),
      image: await imageInputFromProps(props.imageFile, props.inputImage),
    }, props.additionalFields))
  },
})

function imageUtilityAction(name: string, displayName: string, description: string, taskType: string, extraProps: JsonRecord = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      taskUuid: taskUuidProp,
      inputImage: Property.LongText({ displayName: 'Input Image', description: 'Image URL, UUID, base64, or data URI. Use File for a Weavz file input.', required: false }),
      imageFile: Property.File({ displayName: 'Image File', required: false }),
      ...extraProps,
      deliveryMethod: deliveryMethodProp,
      includeCost: Property.Checkbox({ displayName: 'Include Cost', required: false, defaultValue: false }),
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return runwareRequest(context.auth, bodyWithExtra({
        taskType,
        taskUUID: taskUuid(props.taskUuid),
        inputImage: await imageInputFromProps(props.imageFile, props.inputImage),
        upscaleFactor: props.upscaleFactor,
        deliveryMethod: props.deliveryMethod,
        includeCost: props.includeCost,
      }, props.additionalFields))
    },
  })
}

const removeBackgroundAction = imageUtilityAction(
  'remove_background',
  'Remove Background',
  'Remove an image background with Runware imageBackgroundRemoval.',
  'imageBackgroundRemoval',
)

const upscaleImageAction = imageUtilityAction(
  'upscale_image',
  'Upscale Image',
  'Upscale an image with Runware imageUpscale.',
  'imageUpscale',
  {
    upscaleFactor: Property.Number({ displayName: 'Upscale Factor', required: false, defaultValue: 4 }),
  },
)

const captionImageAction = imageUtilityAction(
  'caption_image',
  'Caption Image',
  'Generate image-to-text captions for an image.',
  'imageCaption',
)

const getResponseAction = createAction({
  name: 'get_response',
  displayName: 'Get Response',
  description: 'Poll an asynchronous Runware task by task UUID.',
  requireAuth: true,
  props: {
    taskUuid: Property.ShortText({ displayName: 'Task UUID', required: true }),
    includeCost: Property.Checkbox({ displayName: 'Include Cost', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({
      taskType: 'getResponse',
      taskUUID: props.taskUuid,
      includeCost: props.includeCost,
    }, props.additionalFields))
  },
})

const getTaskDetailsAction = createAction({
  name: 'get_task_details',
  displayName: 'Get Task Details',
  description: 'Look up archived Runware task details by UUID.',
  requireAuth: true,
  props: {
    taskUuid: Property.ShortText({ displayName: 'Task UUID', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({ taskType: 'getTaskDetails', taskUUID: props.taskUuid }, props.additionalFields))
  },
})

const modelSearchAction = createAction({
  name: 'model_search',
  displayName: 'Model Search',
  description: 'Search Runware’s live model catalog dynamically instead of relying on hard-coded model names.',
  requireAuth: true,
  props: {
    search: Property.ShortText({ displayName: 'Search', required: false }),
    category: Property.ShortText({ displayName: 'Category', description: 'Optional category such as image, video, audio, text, or 3d.', required: false }),
    type: Property.ShortText({ displayName: 'Type', required: false }),
    architecture: Property.ShortText({ displayName: 'Architecture', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tags if supported by the current API.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({
      taskType: 'modelSearch',
      search: props.search,
      category: props.category,
      type: props.type,
      architecture: props.architecture,
      tags: props.tags,
      limit: props.limit,
      offset: props.offset,
    }, props.additionalFields))
  },
})

const accountManagementAction = createAction({
  name: 'account_management',
  displayName: 'Account Management',
  description: 'Retrieve Runware account, usage, credits, and limit information using the current accountManagement task.',
  requireAuth: true,
  props: {
    operation: Property.ShortText({ displayName: 'Operation', required: false, defaultValue: 'getDetails' }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return runwareRequest(context.auth, bodyWithExtra({ taskType: 'accountManagement', operation: props.operation || 'getDetails' }, props.additionalFields))
  },
})

const customTaskAction = createAction({
  name: 'custom_task',
  displayName: 'Custom Task',
  description: 'Run one custom Runware task object with the current taskType and model fields.',
  requireAuth: true,
  props: {
    task: Property.Json({ displayName: 'Task', required: true }),
  },
  async run(context) {
    const { task } = context.propsValue as { task: unknown }
    return runwareRequest(context.auth, jsonObject(task, 'Task'))
  },
})

function fingerprint(value: unknown): string {
  return JSON.stringify(value)
}

const taskStatusChangedTrigger = createTrigger({
  name: 'task_status_changed',
  displayName: 'Task Status Changed',
  description: 'Triggers when the response payload for an asynchronous Runware task changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    taskUuid: Property.ShortText({ displayName: 'Task UUID', required: true }),
    includeCost: Property.Checkbox({ displayName: 'Include Cost', required: false, defaultValue: false }),
  },
  sampleData: {
    taskType: 'getResponse',
    taskUUID: 'a770f077-f413-47de-9dac-be0b26a35da6',
    status: 'completed',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const result = await runwareRequest(context.auth, { taskType: 'getResponse', taskUUID: props.taskUuid, includeCost: props.includeCost })
    await context.store.put(`runware:task:${props.taskUuid}`, fingerprint(result))
  },
  async onDisable(context) {
    const { taskUuid } = context.propsValue as { taskUuid: string }
    await context.store.delete(`runware:task:${taskUuid}`)
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const result = await runwareRequest(context.auth, { taskType: 'getResponse', taskUUID: props.taskUuid, includeCost: props.includeCost })
    const current = fingerprint(result)
    const key = `runware:task:${props.taskUuid}`
    const previous = await context.store.get<string>(key)
    await context.store.put(key, current)
    return previous && previous !== current ? [result] : []
  },
})

export const runware = createPiece({
  displayName: 'Runware',
  description: 'Unified AI generation API for image, video, audio, text, 3D, model search, and asynchronous task polling.',
  logoUrl: 'https://weavz.io/integrations/runware.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Runware API key sent as a Bearer token.',
    required: true,
  }),
  actions: [
    runTasksAction,
    imageInferenceAction,
    videoInferenceAction,
    audioInferenceAction,
    textInferenceAction,
    threeDInferenceAction,
    uploadImageAction,
    removeBackgroundAction,
    upscaleImageAction,
    captionImageAction,
    getResponseAction,
    getTaskDetailsAction,
    modelSearchAction,
    accountManagementAction,
    customTaskAction,
  ],
  triggers: [taskStatusChangedTrigger],
})
