import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://www.lalal.ai/api/v1'

type JsonRecord = Record<string, unknown>
type LalalMethod = 'GET' | 'POST'
type SplitMode = 'stem_separator' | 'demuser' | 'voice_clean' | 'multistem'

const splitterOptions = [
  { label: 'Auto', value: 'auto' },
  { label: 'Andromeda', value: 'andromeda' },
  { label: 'Perseus', value: 'perseus' },
  { label: 'Orion', value: 'orion' },
  { label: 'Phoenix', value: 'phoenix' },
  { label: 'Lyra', value: 'lyra' },
  { label: 'Lynx', value: 'lynx' },
]

const encoderFormatOptions = [
  { label: 'Source Format', value: '' },
  { label: 'MP3', value: 'mp3' },
  { label: 'WAV', value: 'wav' },
  { label: 'FLAC', value: 'flac' },
  { label: 'AAC', value: 'aac' },
  { label: 'OGG', value: 'ogg' },
]

const stemOptions = [
  { label: 'Vocals', value: 'vocals' },
  { label: 'Drums', value: 'drum' },
  { label: 'Piano', value: 'piano' },
  { label: 'Bass', value: 'bass' },
  { label: 'Electric Guitar', value: 'electric_guitar' },
  { label: 'Acoustic Guitar', value: 'acoustic_guitar' },
  { label: 'Synthesizer', value: 'synthesizer' },
  { label: 'Strings', value: 'strings' },
  { label: 'Wind', value: 'wind' },
]

const multistemOptions = stemOptions.filter(option => !['synthesizer', 'strings', 'wind'].includes(option.value))

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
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

function stringArray(value: unknown, label: string, required = false): string[] {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${label} is required.`)
    return []
  }
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) {
      if (required) throw new Error(`${label} is required.`)
      return []
    }
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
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

function lalalLicenseKey(auth: unknown): string {
  return secretTextValue(auth, 'LALAL.AI license key')
}

function requestUrl(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('LALAL.AI API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(BASE_URL)) throw new Error(`LALAL.AI API path must be relative to ${BASE_URL}.`)
  const withoutBase = trimmed.startsWith(BASE_URL) ? trimmed.slice(BASE_URL.length) : trimmed
  const cleanPath = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  return `${BASE_URL}${cleanPath}`
}

async function lalalRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: LalalMethod; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'POST'
  const response = await fetch(requestUrl(path), {
    method,
    headers: {
      'X-License-Key': lalalLicenseKey(auth),
      Accept: 'application/json',
      ...(options.body !== undefined && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body === undefined || method === 'GET' ? undefined : JSON.stringify(options.body),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) throw new Error(`LALAL.AI API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return (response.status === 204 ? { success: true } : parsed) as T
}

function contentDisposition(filename: string): string {
  const safe = filename.replace(/["\\\r\n]/g, '_')
  return `attachment; filename="${safe}"`
}

async function uploadFile(auth: unknown, file: unknown, filename?: unknown): Promise<unknown> {
  const resolved = await resolveFileInput(file, { defaultFilename: filename ? String(filename) : 'lalal-upload' })
  const fileName = filename ? String(filename) : resolved.filename || 'lalal-upload'
  const response = await fetch(requestUrl('/upload/'), {
    method: 'POST',
    headers: {
      'X-License-Key': lalalLicenseKey(auth),
      'Content-Type': resolved.mimeType || 'application/octet-stream',
      'Content-Disposition': contentDisposition(fileName),
      Accept: 'application/json',
    },
    body: resolved.bytes,
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) throw new Error(`LALAL.AI upload error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return parsed
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function filenameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(header)
  const value = match?.[1] || match?.[2]
  return value ? decodeURIComponent(value) : undefined
}

function assertDownloadUrl(value: unknown): string {
  if (!value) throw new Error('Result URL is required.')
  const url = new URL(String(value))
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Result URL must be HTTP or HTTPS.')
  if (url.hostname !== 'd.lalal.ai' && url.hostname !== 'www.lalal.ai' && !url.hostname.endsWith('.lalal.ai')) {
    throw new Error('Result URL must be a LALAL.AI result URL.')
  }
  return url.toString()
}

async function downloadResult(urlInput: unknown, filename?: unknown): Promise<JsonRecord> {
  const url = assertDownloadUrl(urlInput)
  const response = await fetch(url)
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`LALAL.AI result download error (${response.status}): ${text}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const mimeType = response.headers.get('content-type') || 'application/octet-stream'
  const fileName = filename ? String(filename) : filenameFromDisposition(response.headers.get('content-disposition')) || url.split('/').filter(Boolean).pop() || 'lalal-result'
  const base64 = bytesToBase64(bytes)
  return {
    fileName,
    mimeType,
    byteLength: bytes.byteLength,
    base64,
    dataUri: `data:${mimeType};base64,${base64}`,
  }
}

function splitPresets(props: JsonRecord): JsonRecord {
  return cleanObject({
    splitter: props.splitter || 'auto',
    dereverb_enabled: props.dereverbEnabled,
    encoder_format: props.encoderFormat,
    stem: props.stem,
    multivocal: props.multivocal ? 'lead_back' : undefined,
    extraction_level: props.extractionLevel || 'deep_extraction',
    ...jsonObject(props.presetOverrides, 'Preset Overrides'),
  })
}

function demuserPresets(props: JsonRecord): JsonRecord {
  return cleanObject({
    splitter: props.splitter || 'auto',
    dereverb_enabled: props.dereverbEnabled,
    encoder_format: props.encoderFormat,
    stem: 'music',
    ...jsonObject(props.presetOverrides, 'Preset Overrides'),
  })
}

function voiceCleanPresets(props: JsonRecord): JsonRecord {
  return cleanObject({
    splitter: props.splitter || 'auto',
    dereverb_enabled: props.dereverbEnabled,
    encoder_format: props.encoderFormat,
    stem: 'voice',
    noise_cancelling_level: props.noiseCancellingLevel,
    ...jsonObject(props.presetOverrides, 'Preset Overrides'),
  })
}

function multistemPresets(props: JsonRecord): JsonRecord {
  return cleanObject({
    splitter: props.splitter || 'auto',
    dereverb_enabled: props.dereverbEnabled,
    encoder_format: props.encoderFormat,
    stem_list: stringArray(props.stemList, 'Stem List', true),
    extraction_level: props.extractionLevel || 'deep_extraction',
    ...jsonObject(props.presetOverrides, 'Preset Overrides'),
  })
}

function voiceChangePresets(props: JsonRecord): JsonRecord {
  return cleanObject({
    voice_pack_id: props.voicePackId,
    accent: props.accent,
    tonality_reference: props.tonalityReference || 'source_file',
    dereverb_enabled: props.dereverbEnabled,
    encoder_format: props.encoderFormat,
    ...jsonObject(props.presetOverrides, 'Preset Overrides'),
  })
}

function taskBody(sourceId: unknown, presets: JsonRecord, idempotencyKey?: unknown): JsonRecord {
  return cleanObject({
    source_id: sourceId,
    presets,
    idempotency_key: idempotencyKey,
  })
}

function splitPath(mode: SplitMode): string {
  return `/split/${mode}/`
}

function buildSplitBody(mode: SplitMode, props: JsonRecord): JsonRecord {
  const presets = mode === 'stem_separator'
    ? splitPresets(props)
    : mode === 'demuser'
      ? demuserPresets(props)
      : mode === 'voice_clean'
        ? voiceCleanPresets(props)
        : multistemPresets(props)
  return taskBody(props.sourceId, presets, props.idempotencyKey)
}

async function startSplit(auth: unknown, mode: SplitMode, props: JsonRecord): Promise<unknown> {
  return lalalRequest(auth, splitPath(mode), {
    body: buildSplitBody(mode, props),
  })
}

async function checkTasks(auth: unknown, taskIds: string[]): Promise<JsonRecord> {
  return lalalRequest<JsonRecord>(auth, '/check/', { body: { task_ids: taskIds } })
}

async function checkOne(auth: unknown, taskId: string): Promise<JsonRecord> {
  const response = await checkTasks(auth, [taskId])
  const result = isRecord(response.result) ? response.result : {}
  const task = result[taskId]
  return isRecord(task) ? { task_id: taskId, ...task } : { task_id: taskId, status: 'unknown', response }
}

function statusOf(value: unknown): string {
  return isRecord(value) ? String(value.status ?? '').toLowerCase() : ''
}

function progressOf(value: unknown): number | null {
  if (!isRecord(value)) return null
  const progress = value.progress
  return typeof progress === 'number' ? progress : null
}

function voicePacks(value: unknown): JsonRecord[] {
  if (!isRecord(value)) return []
  const packs = value.packs
  return Array.isArray(packs) ? packs.filter(isRecord) : []
}

function stablePackId(value: JsonRecord): string {
  return String(value.pack_id ?? value.id ?? value.name ?? JSON.stringify(value))
}

const sourceIdProp = Property.ShortText({ displayName: 'Source ID', description: 'File source_id returned by Upload File.', required: true })
const taskIdProp = Property.ShortText({ displayName: 'Task ID', required: true })
const taskIdsProp = Property.Array({ displayName: 'Task IDs', required: true })
const idempotencyKeyProp = Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional uuid4 idempotency key from the LALAL.AI API.', required: false })
const presetOverridesProp = Property.Json({ displayName: 'Preset Overrides', description: 'Optional extra preset fields from the current LALAL.AI OpenAPI schema.', required: false })

const splitterProp = Property.StaticDropdown({
  displayName: 'Splitter',
  description: 'Use Auto to let LALAL.AI select the latest available splitter for the chosen stems.',
  required: false,
  defaultValue: 'auto',
  options: { options: splitterOptions },
})

const encoderFormatProp = Property.StaticDropdown({
  displayName: 'Encoder Format',
  description: 'Leave blank to keep the source file format.',
  required: false,
  options: { options: encoderFormatOptions },
})

const extractionLevelProp = Property.StaticDropdown({
  displayName: 'Extraction Level',
  required: false,
  defaultValue: 'deep_extraction',
  options: {
    options: [
      { label: 'Deep Extraction', value: 'deep_extraction' },
      { label: 'Clear Cut', value: 'clear_cut' },
    ],
  },
})

const commonSplitProps = {
  sourceId: sourceIdProp,
  splitter: splitterProp,
  dereverbEnabled: Property.Checkbox({ displayName: 'Dereverb Enabled', required: false }),
  encoderFormat: encoderFormatProp,
  idempotencyKey: idempotencyKeyProp,
  presetOverrides: presetOverridesProp,
}

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload audio or video binary content to LALAL.AI and return its source ID.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', description: 'Optional filename sent in the Content-Disposition header.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return uploadFile(context.auth, props.file, props.filename)
  },
})

const checkTaskStatus = createAction({
  name: 'check_task_status',
  displayName: 'Check Task Status',
  description: 'Check one or more split, clean, or voice-conversion task IDs.',
  requireAuth: true,
  props: {
    taskIds: taskIdsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return checkTasks(context.auth, stringArray(props.taskIds, 'Task IDs', true))
  },
})

const downloadResultTrack = createAction({
  name: 'download_result_track',
  displayName: 'Download Result Track',
  description: 'Download a result track URL from a successful LALAL.AI task and return base64 content.',
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'Result URL', description: 'Track URL from Check Task Status success results.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return downloadResult(props.url, props.filename)
  },
})

const cancelTasks = createAction({
  name: 'cancel_tasks',
  displayName: 'Cancel Tasks',
  description: 'Cancel specific LALAL.AI tasks by ID.',
  requireAuth: true,
  props: {
    taskIds: taskIdsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return lalalRequest(context.auth, '/cancel/', { body: { task_ids: stringArray(props.taskIds, 'Task IDs', true) } })
  },
})

const cancelAllTasks = createAction({
  name: 'cancel_all_tasks',
  displayName: 'Cancel All Running Tasks',
  description: 'Cancel all in-progress tasks for the license.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lalalRequest(context.auth, '/cancel/all/')
  },
})

const deleteSourceFile = createAction({
  name: 'delete_source_file',
  displayName: 'Delete Source File',
  description: 'Delete a source file and its result tracks from LALAL.AI storage.',
  requireAuth: true,
  props: {
    sourceId: sourceIdProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return lalalRequest(context.auth, '/delete/', { body: { source_id: props.sourceId } })
  },
})

const getMinutesLeft = createAction({
  name: 'get_minutes_left',
  displayName: 'Get Minutes Left',
  description: 'Get the number of processing minutes available for the license.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lalalRequest(context.auth, '/limits/minutes_left/')
  },
})

const splitStemSeparator = createAction({
  name: 'split_stem_separator',
  displayName: 'Split Stem',
  description: 'Start a LALAL.AI stem-separator task for vocals, instruments, or lead/back vocals.',
  requireAuth: true,
  props: {
    ...commonSplitProps,
    stem: Property.StaticDropdown({ displayName: 'Stem', required: true, options: { options: stemOptions } }),
    multivocal: Property.Checkbox({ displayName: 'Separate Lead And Back Vocals', description: 'Returns vocals@0 and vocals@1 where supported.', required: false }),
    extractionLevel: extractionLevelProp,
  },
  async run(context) {
    return startSplit(context.auth, 'stem_separator', context.propsValue as JsonRecord)
  },
})

const removeBackgroundMusic = createAction({
  name: 'remove_background_music',
  displayName: 'Remove Background Music',
  description: 'Start a Demucs-style task that extracts voice from background music.',
  requireAuth: true,
  props: commonSplitProps,
  async run(context) {
    return startSplit(context.auth, 'demuser', context.propsValue as JsonRecord)
  },
})

const cleanVoice = createAction({
  name: 'clean_voice',
  displayName: 'Clean Voice',
  description: 'Start a voice-cleaning task that removes background noise and optionally echo/reverb.',
  requireAuth: true,
  props: {
    ...commonSplitProps,
    noiseCancellingLevel: Property.StaticDropdown({
      displayName: 'Noise Cancelling Level',
      required: false,
      defaultValue: 0,
      options: {
        options: [
          { label: 'None', value: 0 },
          { label: 'Mild', value: 1 },
          { label: 'Strong', value: 2 },
        ],
      },
    }),
  },
  async run(context) {
    return startSplit(context.auth, 'voice_clean', context.propsValue as JsonRecord)
  },
})

const splitMultistem = createAction({
  name: 'split_multistem',
  displayName: 'Split Multiple Stems',
  description: 'Start one LALAL.AI multistem task for up to six supported stems.',
  requireAuth: true,
  props: {
    ...commonSplitProps,
    stemList: Property.Array({
      displayName: 'Stem List',
      description: `Use values such as ${multistemOptions.map(option => option.value).join(', ')}.`,
      required: true,
    }),
    extractionLevel: extractionLevelProp,
  },
  async run(context) {
    return startSplit(context.auth, 'multistem', context.propsValue as JsonRecord)
  },
})

function batchSplitAction(name: string, displayName: string, description: string, mode: Exclude<SplitMode, 'multistem'>) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      items: Property.Json({
        displayName: 'Items',
        description: `JSON array of documented ${mode} split parameters. Each item should include source_id and presets.`,
        required: true,
      }),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return lalalRequest(context.auth, `/split/batch/${mode}/`, { body: { items: jsonArray(props.items, 'Items') } })
    },
  })
}

const batchSplitStemSeparator = batchSplitAction(
  'batch_split_stem_separator',
  'Batch Split Stems',
  'Start up to 100 LALAL.AI stem-separator tasks in one request.',
  'stem_separator',
)

const batchRemoveBackgroundMusic = batchSplitAction(
  'batch_remove_background_music',
  'Batch Remove Background Music',
  'Start up to 100 background-music removal tasks in one request.',
  'demuser',
)

const batchCleanVoice = batchSplitAction(
  'batch_clean_voice',
  'Batch Clean Voice',
  'Start up to 100 voice-cleaning tasks in one request.',
  'voice_clean',
)

const changeVoice = createAction({
  name: 'change_voice',
  displayName: 'Change Voice',
  description: 'Start a LALAL.AI voice conversion task using a legal or custom voice pack.',
  requireAuth: true,
  props: {
    sourceId: sourceIdProp,
    voicePackId: Property.ShortText({ displayName: 'Voice Pack ID', description: 'Use List Voice Packs for custom packs, or provide a documented legal pack ID.', required: true }),
    accent: Property.Number({ displayName: 'Accent Intensity', description: '0 preserves the source accent; 1 applies the voice-pack accent.', required: false, defaultValue: 1 }),
    tonalityReference: Property.StaticDropdown({
      displayName: 'Tonality Reference',
      required: false,
      defaultValue: 'source_file',
      options: {
        options: [
          { label: 'Source File', value: 'source_file' },
          { label: 'Voice Pack', value: 'voice_pack' },
        ],
      },
    }),
    dereverbEnabled: Property.Checkbox({ displayName: 'Dereverb Enabled', required: false }),
    encoderFormat: encoderFormatProp,
    idempotencyKey: idempotencyKeyProp,
    presetOverrides: presetOverridesProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return lalalRequest(context.auth, '/change_voice/', {
      body: taskBody(props.sourceId, voiceChangePresets(props), props.idempotencyKey),
    })
  },
})

const listVoicePacks = createAction({
  name: 'list_voice_packs',
  displayName: 'List Voice Packs',
  description: 'List voice packs available to the license for voice conversion.',
  requireAuth: true,
  props: {},
  async run(context) {
    return lalalRequest(context.auth, '/voice_packs/list/')
  },
})

const uploadAndStartSplit = createAction({
  name: 'upload_and_start_split',
  displayName: 'Upload And Start Split',
  description: 'Upload a file, then immediately start one supported split or cleanup task.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: true,
      defaultValue: 'stem_separator',
      options: {
        options: [
          { label: 'Stem Separator', value: 'stem_separator' },
          { label: 'Remove Background Music', value: 'demuser' },
          { label: 'Clean Voice', value: 'voice_clean' },
          { label: 'Multistem', value: 'multistem' },
        ],
      },
    }),
    splitter: splitterProp,
    dereverbEnabled: Property.Checkbox({ displayName: 'Dereverb Enabled', required: false }),
    encoderFormat: encoderFormatProp,
    stem: Property.StaticDropdown({ displayName: 'Stem', required: false, options: { options: stemOptions } }),
    multivocal: Property.Checkbox({ displayName: 'Separate Lead And Back Vocals', required: false }),
    stemList: Property.Array({ displayName: 'Stem List', required: false }),
    extractionLevel: extractionLevelProp,
    noiseCancellingLevel: Property.Number({ displayName: 'Noise Cancelling Level', required: false }),
    idempotencyKey: idempotencyKeyProp,
    presetOverrides: presetOverridesProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const uploaded = await uploadFile(context.auth, props.file, props.filename)
    if (!isRecord(uploaded) || !uploaded.id) throw new Error('LALAL.AI upload response did not include an id.')
    const mode = String(props.mode || 'stem_separator') as SplitMode
    const splitProps = { ...props, sourceId: uploaded.id }
    const task = await startSplit(context.auth, mode, splitProps)
    return { upload: uploaded, task }
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a LALAL.AI API v1 endpoint with the configured X-License-Key.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /check/ or /limits/minutes_left/.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'POST',
      options: { options: [{ label: 'POST', value: 'POST' }, { label: 'GET', value: 'GET' }] },
    }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'POST') as LalalMethod
    return lalalRequest(context.auth, String(props.path), {
      method,
      body: method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
    })
  },
})

function taskStatusChangedTrigger() {
  return createTrigger({
    name: 'task_status_changed',
    displayName: 'Task Status Changed',
    description: 'Triggers when a selected LALAL.AI task changes status.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      taskId: taskIdProp,
    },
    sampleData: {
      task_id: '2fe8f214-1771-4900-9e7e-570f823bd359',
      previousStatus: 'progress',
      status: 'success',
    },
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const task = await checkOne(context.auth, String(props.taskId))
      await context.store.put('lastStatus', statusOf(task))
    },
    async onDisable(context) {
      await context.store.delete('lastStatus')
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const previousStatus = ((await context.store.get('lastStatus')) as string | null) ?? ''
      const task = await checkOne(context.auth, String(props.taskId))
      const currentStatus = statusOf(task)
      await context.store.put('lastStatus', currentStatus)
      if (!currentStatus || currentStatus === previousStatus) return []
      return [{ ...task, previousStatus }]
    },
  })
}

function terminalTaskTrigger(name: string, displayName: string, description: string, statuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      taskId: taskIdProp,
    },
    sampleData: {
      task_id: '2fe8f214-1771-4900-9e7e-570f823bd359',
      status: statuses[0],
    },
    async onEnable(context) {
      await context.store.put('delivered', false)
    },
    async onDisable(context) {
      await context.store.delete('delivered')
    },
    async run(context) {
      const delivered = Boolean(await context.store.get('delivered'))
      if (delivered) return []
      const props = context.propsValue as JsonRecord
      const task = await checkOne(context.auth, String(props.taskId))
      if (!statuses.includes(statusOf(task))) return []
      await context.store.put('delivered', true)
      return [task]
    },
  })
}

const taskProgressUpdated = createTrigger({
  name: 'task_progress_updated',
  displayName: 'Task Progress Updated',
  description: 'Triggers when a selected LALAL.AI task reports a new progress percentage.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    taskId: taskIdProp,
  },
  sampleData: {
    task_id: '2fe8f214-1771-4900-9e7e-570f823bd359',
    status: 'progress',
    previousProgress: 42,
    progress: 73,
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const task = await checkOne(context.auth, String(props.taskId))
    await context.store.put('lastProgress', progressOf(task))
  },
  async onDisable(context) {
    await context.store.delete('lastProgress')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const previousProgress = await context.store.get('lastProgress') as number | null
    const task = await checkOne(context.auth, String(props.taskId))
    const progress = progressOf(task)
    await context.store.put('lastProgress', progress)
    if (progress === null || progress === previousProgress) return []
    return [{ ...task, previousProgress }]
  },
})

const newVoicePack = createTrigger({
  name: 'new_voice_pack',
  displayName: 'New Voice Pack',
  description: 'Triggers when a new LALAL.AI voice pack appears for the license.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    pack_id: 'ALEX_KAYE',
    name: 'Alex Kaye',
    created: 1672531199,
  },
  async onEnable(context) {
    const packs = voicePacks(await lalalRequest(context.auth, '/voice_packs/list/'))
    await context.store.put('seenVoicePacks', packs.map(stablePackId))
  },
  async onDisable(context) {
    await context.store.delete('seenVoicePacks')
  },
  async run(context) {
    const packs = voicePacks(await lalalRequest(context.auth, '/voice_packs/list/'))
    const previous = new Set(((await context.store.get('seenVoicePacks')) as string[] | null) ?? [])
    const current = packs.map(stablePackId)
    await context.store.put('seenVoicePacks', current)
    return packs.filter(pack => !previous.has(stablePackId(pack)))
  },
})

export const lalalAi = createPiece({
  displayName: 'LALAL.AI',
  description: 'Upload audio and video, split stems, clean voice, remove background music, convert voices, and monitor LALAL.AI tasks.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/lalal-ai.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'License Key',
    description: 'LALAL.AI API license key. Sent as the X-License-Key header.',
    required: true,
    validate: async ({ auth }) => {
      try {
        await lalalRequest(auth, '/limits/minutes_left/')
        return { valid: true }
      } catch (error) {
        return {
          valid: false,
          error: error instanceof Error ? error.message : 'Invalid LALAL.AI license key.',
        }
      }
    },
  }),
  actions: [
    uploadFileAction,
    checkTaskStatus,
    downloadResultTrack,
    cancelTasks,
    cancelAllTasks,
    deleteSourceFile,
    getMinutesLeft,
    splitStemSeparator,
    removeBackgroundMusic,
    cleanVoice,
    splitMultistem,
    batchSplitStemSeparator,
    batchRemoveBackgroundMusic,
    batchCleanVoice,
    changeVoice,
    listVoicePacks,
    uploadAndStartSplit,
    customApiCall,
  ],
  triggers: [
    taskStatusChangedTrigger(),
    terminalTaskTrigger('task_completed', 'Task Completed', 'Triggers once when a selected LALAL.AI task succeeds.', ['success']),
    terminalTaskTrigger('task_failed', 'Task Failed', 'Triggers once when a selected LALAL.AI task errors or reaches a server error.', ['error', 'server_error']),
    terminalTaskTrigger('task_cancelled', 'Task Cancelled', 'Triggers once when a selected LALAL.AI task is cancelled.', ['cancelled']),
    taskProgressUpdated,
    newVoicePack,
  ],
})
