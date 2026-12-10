import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.replicate.com/v1'

type JsonRecord = Record<string, unknown>

function replicateToken(auth: unknown): string {
  return secretTextValue(auth, 'Replicate API token')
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

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined && item !== null && item !== '') cleaned[key] = item
  }
  return cleaned
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

async function replicateRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: JsonRecord; query?: JsonRecord; wait?: boolean } = {},
): Promise<T> {
  const url = new URL(`${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${replicateToken(auth)}`,
      Accept: 'application/json',
      ...(options.wait ? { Prefer: 'wait' } : {}),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Replicate API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

function predictionBody(props: any): JsonRecord {
  return cleanObject({
    version: props.version || props.model,
    input: jsonObject(props.input, 'Input'),
    webhook: props.webhook,
    webhook_events_filter: props.webhookEventsFilter,
    stream: props.stream,
  })
}

const webhookEventsFilter = Property.Json({
  displayName: 'Webhook Events Filter',
  description: 'Optional array such as ["start","output","logs","completed"].',
  required: false,
})

const createPredictionAction = createAction({
  name: 'create_prediction',
  displayName: 'Create Prediction',
  description: 'Run any Replicate model/version using the current unified predictions API.',
  requireAuth: true,
  props: {
    model: Property.ShortText({
      displayName: 'Model or Version',
      description: 'Model identifier or model:version string, for example replicate/hello-world:version-id. Kept free text so new models work immediately.',
      required: false,
    }),
    version: Property.ShortText({ displayName: 'Version', description: 'Optional explicit version ID or model:version string. Overrides Model or Version.', required: false }),
    input: Property.Json({ displayName: 'Input', description: 'Model input JSON.', required: true }),
    webhook: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    webhookEventsFilter,
    stream: Property.Checkbox({ displayName: 'Enable Streaming', required: false, defaultValue: false }),
    waitForOutput: Property.Checkbox({ displayName: 'Wait Up To 60 Seconds', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    const body = predictionBody(props)
    if (!body.version) throw new Error('Provide Model or Version, or Version.')
    return replicateRequest(context.auth, '/predictions', { method: 'POST', body, wait: props.waitForOutput === true })
  },
})

const createModelPredictionAction = createAction({
  name: 'create_model_prediction',
  displayName: 'Create Model Prediction',
  description: 'Create a prediction through /models/{owner}/{model}/predictions.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Model Owner', required: true }),
    modelName: Property.ShortText({ displayName: 'Model Name', required: true }),
    input: Property.Json({ displayName: 'Input', required: true }),
    webhook: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    webhookEventsFilter,
    stream: Property.Checkbox({ displayName: 'Enable Streaming', required: false, defaultValue: false }),
    waitForOutput: Property.Checkbox({ displayName: 'Wait Up To 60 Seconds', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    return replicateRequest(context.auth, `/models/${encodeURIComponent(props.owner)}/${encodeURIComponent(props.modelName)}/predictions`, {
      method: 'POST',
      body: cleanObject({
        input: jsonObject(props.input, 'Input'),
        webhook: props.webhook,
        webhook_events_filter: props.webhookEventsFilter,
        stream: props.stream,
      }),
      wait: props.waitForOutput === true,
    })
  },
})

const createDeploymentPredictionAction = createAction({
  name: 'create_deployment_prediction',
  displayName: 'Create Deployment Prediction',
  description: 'Create a prediction against a Replicate deployment.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Deployment Owner', required: true }),
    deploymentName: Property.ShortText({ displayName: 'Deployment Name', required: true }),
    input: Property.Json({ displayName: 'Input', required: true }),
    webhook: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    webhookEventsFilter,
    stream: Property.Checkbox({ displayName: 'Enable Streaming', required: false, defaultValue: false }),
    waitForOutput: Property.Checkbox({ displayName: 'Wait Up To 60 Seconds', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    return replicateRequest(context.auth, `/deployments/${encodeURIComponent(props.owner)}/${encodeURIComponent(props.deploymentName)}/predictions`, {
      method: 'POST',
      body: cleanObject({
        input: jsonObject(props.input, 'Input'),
        webhook: props.webhook,
        webhook_events_filter: props.webhookEventsFilter,
        stream: props.stream,
      }),
      wait: props.waitForOutput === true,
    })
  },
})

const getPredictionAction = createAction({
  name: 'get_prediction',
  displayName: 'Get Prediction',
  description: 'Get the current status, logs, output, errors, and URLs for a prediction.',
  requireAuth: true,
  props: {
    predictionId: Property.ShortText({ displayName: 'Prediction ID', required: true }),
  },
  async run(context) {
    const { predictionId } = context.propsValue as { predictionId: string }
    return replicateRequest(context.auth, `/predictions/${encodeURIComponent(predictionId)}`)
  },
})

const listPredictionsAction = createAction({
  name: 'list_predictions',
  displayName: 'List Predictions',
  description: 'List predictions created by the authenticated user or organization.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    createdAfter: Property.ShortText({ displayName: 'Created After', description: 'Optional ISO timestamp.', required: false }),
    createdBefore: Property.ShortText({ displayName: 'Created Before', description: 'Optional ISO timestamp.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    return replicateRequest(context.auth, '/predictions', {
      query: { cursor: props.cursor, created_after: props.createdAfter, created_before: props.createdBefore },
    })
  },
})

const cancelPredictionAction = createAction({
  name: 'cancel_prediction',
  displayName: 'Cancel Prediction',
  description: 'Cancel a running Replicate prediction.',
  requireAuth: true,
  props: {
    predictionId: Property.ShortText({ displayName: 'Prediction ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type CANCEL followed by the prediction ID.', required: true }),
  },
  async run(context) {
    const { predictionId, confirmation } = context.propsValue as { predictionId: string; confirmation?: string }
    requireConfirmation(confirmation, `CANCEL ${predictionId}`)
    return replicateRequest(context.auth, `/predictions/${encodeURIComponent(predictionId)}/cancel`, { method: 'POST' })
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload file content to Replicate Files for model inputs.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', description: 'File URL, data URI, base64 payload, Blob, or inline file object.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename Override', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', description: 'Required because this sends media or data to Replicate storage.', required: true, defaultValue: false }),
  },
  async run(context) {
    const { file, filename, metadata, confirmUpload } = context.propsValue as any
    if (confirmUpload !== true) throw new Error('Confirm Upload must be checked to upload a file to Replicate.')
    const resolved = await resolveFileInput(file, { defaultFilename: filename || 'replicate-file' })
    const form = new FormData()
    form.append('content', new Blob([resolved.bytes], { type: resolved.mimeType }), filename || resolved.filename)
    const parsedMetadata = jsonObject(metadata, 'Metadata')
    if (Object.keys(parsedMetadata).length > 0) {
      form.append('metadata', new Blob([JSON.stringify(parsedMetadata)], { type: 'application/json' }))
    }
    const response = await fetch(`${BASE_URL}/files`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${replicateToken(context.auth)}`,
        Accept: 'application/json',
      },
      body: form,
    })
    const text = await response.text()
    const parsed = parseJson(text)
    if (!response.ok) {
      throw new Error(`Replicate file upload error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
    }
    return parsed
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File',
  description: 'Get Replicate file metadata.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
  },
  async run(context) {
    const { fileId } = context.propsValue as { fileId: string }
    return replicateRequest(context.auth, `/files/${encodeURIComponent(fileId)}`)
  },
})

const listFilesAction = createAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List Replicate files created by the authenticated user or organization.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as { cursor?: string }
    return replicateRequest(context.auth, '/files', { query: { cursor } })
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete a Replicate file.',
  requireAuth: true,
  props: {
    fileId: Property.ShortText({ displayName: 'File ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the file ID.', required: true }),
  },
  async run(context) {
    const { fileId, confirmation } = context.propsValue as { fileId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${fileId}`)
    return replicateRequest(context.auth, `/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' })
  },
})

const getModelAction = createAction({
  name: 'get_model',
  displayName: 'Get Model',
  description: 'Get Replicate model metadata.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: true }),
    modelName: Property.ShortText({ displayName: 'Model Name', required: true }),
  },
  async run(context) {
    const { owner, modelName } = context.propsValue as { owner: string; modelName: string }
    return replicateRequest(context.auth, `/models/${encodeURIComponent(owner)}/${encodeURIComponent(modelName)}`)
  },
})

const listModelVersionsAction = createAction({
  name: 'list_model_versions',
  displayName: 'List Model Versions',
  description: 'List versions for a Replicate model.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: true }),
    modelName: Property.ShortText({ displayName: 'Model Name', required: true }),
  },
  async run(context) {
    const { owner, modelName } = context.propsValue as { owner: string; modelName: string }
    return replicateRequest(context.auth, `/models/${encodeURIComponent(owner)}/${encodeURIComponent(modelName)}/versions`)
  },
})

const getModelVersionAction = createAction({
  name: 'get_model_version',
  displayName: 'Get Model Version',
  description: 'Get metadata for a specific Replicate model version.',
  requireAuth: true,
  props: {
    owner: Property.ShortText({ displayName: 'Owner', required: true }),
    modelName: Property.ShortText({ displayName: 'Model Name', required: true }),
    versionId: Property.ShortText({ displayName: 'Version ID', required: true }),
  },
  async run(context) {
    const { owner, modelName, versionId } = context.propsValue as { owner: string; modelName: string; versionId: string }
    return replicateRequest(context.auth, `/models/${encodeURIComponent(owner)}/${encodeURIComponent(modelName)}/versions/${encodeURIComponent(versionId)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Replicate API call. Non-GET calls require confirmation.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Path under /v1, for example /predictions/{id}.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    if (props.method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
    return replicateRequest(context.auth, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function predictionStatusTrigger(name: string, displayName: string, statusFilter?: string) {
  return createTrigger({
    name,
    displayName,
    description: statusFilter
      ? `Triggers when a specific Replicate prediction reaches ${statusFilter}.`
      : 'Triggers when a specific Replicate prediction status changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      predictionId: Property.ShortText({ displayName: 'Prediction ID', required: true }),
    },
    sampleData: {
      id: 'gm3qorzdhgbfurvjtvhg6dckhu',
      status: statusFilter || 'processing',
      output: 'hello Alice',
      model: 'replicate/hello-world',
    },
    async onEnable(context) {
      const { predictionId } = context.propsValue as { predictionId: string }
      const prediction = await replicateRequest<JsonRecord>(context.auth, `/predictions/${encodeURIComponent(predictionId)}`)
      await context.store.put(`${name}:status:${predictionId}`, String(prediction.status ?? ''))
    },
    async onDisable(context) {
      const { predictionId } = context.propsValue as { predictionId: string }
      await context.store.delete(`${name}:status:${predictionId}`)
    },
    async run(context) {
      const { predictionId } = context.propsValue as { predictionId: string }
      const prediction = await replicateRequest<JsonRecord>(context.auth, `/predictions/${encodeURIComponent(predictionId)}`)
      const status = String(prediction.status ?? '')
      const key = `${name}:status:${predictionId}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, status)
      if (statusFilter) return status === statusFilter && previous !== statusFilter ? [prediction] : []
      return previous && previous !== status ? [prediction] : []
    },
  })
}

const predictionStatusChanged = predictionStatusTrigger('prediction_status_changed', 'Prediction Status Changed')
const predictionSucceeded = predictionStatusTrigger('prediction_succeeded', 'Prediction Succeeded', 'succeeded')
const predictionFailed = predictionStatusTrigger('prediction_failed', 'Prediction Failed', 'failed')

const listModelsAction = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List public models on Replicate.',
  requireAuth: true,
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    const { cursor } = context.propsValue as { cursor?: string }
    return replicateRequest(context.auth, '/models', { query: { cursor } })
  },
})

export const replicate = createPiece({
  displayName: 'Replicate',
  description: 'Run, monitor, cancel, and manage files for Replicate AI models.',
  logoUrl: 'https://cdn.activepieces.com/pieces/replicate.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Replicate API token.',
    required: true,
  }),
  actions: [
    createPredictionAction,
    createModelPredictionAction,
    createDeploymentPredictionAction,
    getPredictionAction,
    listPredictionsAction,
    cancelPredictionAction,
    uploadFileAction,
    getFileAction,
    listFilesAction,
    deleteFileAction,
    listModelsAction,
    getModelAction,
    listModelVersionsAction,
    getModelVersionAction,
    customApiCallAction,
  ],
  triggers: [predictionStatusChanged, predictionSucceeded, predictionFailed],
})
