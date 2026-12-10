import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type PhraseAuthValue = {
  apiToken?: string
  baseUrl?: string
  props?: PhraseAuthValue
}

function getAuth(auth: unknown): { token: string; baseUrl: string } {
  const value = ((auth as PhraseAuthValue | undefined)?.props ?? auth) as PhraseAuthValue | undefined
  const token = value?.apiToken
  if (!token) throw new Error('A Phrase API token is required.')
  const baseUrl = (value?.baseUrl || 'https://api.phrase.com/v2').replace(/\/+$/, '')
  return { token, baseUrl }
}

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function addQuery(path: string, query: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value))
  }
  const serialized = params.toString()
  return serialized ? `${path}?${serialized}` : path
}

async function readResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

async function phraseRequest(auth: unknown, path: string, method = 'GET', body?: Record<string, unknown> | FormData): Promise<any> {
  const { token, baseUrl } = getAuth(auth)
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `token ${token}`,
      ...(isForm ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body !== undefined ? { body: isForm ? body : JSON.stringify(body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Phrase API error (${response.status}): ${payload?.message ?? payload?.error ?? payload?.raw ?? JSON.stringify(payload)}`)
  }
  return payload
}

const projectId = Property.ShortText({ displayName: 'Project ID', required: true })

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Phrase Strings projects.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; perPage?: number }
    return phraseRequest(context.auth, addQuery('/projects', { page: props.page ?? 1, per_page: props.perPage ?? 50 }))
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get a Phrase Strings project by ID.',
  requireAuth: true,
  props: { projectId },
  async run(context) {
    const props = context.propsValue as { projectId: string }
    return phraseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}`)
  },
})

const listLocalesAction = createAction({
  name: 'list_locales',
  displayName: 'List Locales',
  description: 'List locales in a Phrase Strings project.',
  requireAuth: true,
  props: { projectId },
  async run(context) {
    const props = context.propsValue as { projectId: string }
    return phraseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/locales`)
  },
})

const listKeysAction = createAction({
  name: 'list_keys',
  displayName: 'List Keys',
  description: 'List translation keys in a Phrase Strings project.',
  requireAuth: true,
  props: {
    projectId,
    query: Property.ShortText({ displayName: 'Query', description: 'Optional Phrase key search query.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; query?: string; page?: number; perPage?: number }
    return phraseRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/keys`, {
      q: props.query,
      page: props.page ?? 1,
      per_page: props.perPage ?? 50,
    }))
  },
})

const getKeyAction = createAction({
  name: 'get_key',
  displayName: 'Get Key',
  description: 'Get a Phrase Strings key by ID.',
  requireAuth: true,
  props: {
    projectId,
    keyId: Property.ShortText({ displayName: 'Key ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; keyId: string }
    return phraseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/keys/${encodeSegment(props.keyId)}`)
  },
})

const createKeyAction = createAction({
  name: 'create_key',
  displayName: 'Create Key',
  description: 'Create a key in Phrase Strings.',
  requireAuth: true,
  props: {
    projectId,
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    tagsCsv: Property.ShortText({ displayName: 'Tags CSV', description: 'Optional comma-separated tags.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; name: string; description?: string; tagsCsv?: string }
    const body: Record<string, unknown> = { name: props.name }
    if (props.description) body.description = props.description
    if (props.tagsCsv) body.tags = props.tagsCsv.split(',').map(tag => tag.trim()).filter(Boolean)
    return phraseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/keys`, 'POST', body)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a bounded text locale file to Phrase Strings.',
  requireAuth: true,
  props: {
    projectId,
    localeId: Property.ShortText({ displayName: 'Locale ID', required: true }),
    fileFormat: Property.ShortText({ displayName: 'File Format', description: 'Phrase file format such as simple_json, yml, gettext, strings, or xml.', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: true }),
    fileContent: Property.LongText({ displayName: 'File Content', description: 'Text content to upload. Keep payloads bounded and avoid secrets.', required: true }),
    updateTranslations: Property.Checkbox({ displayName: 'Update Translations', required: false, defaultValue: true }),
    tagsCsv: Property.ShortText({ displayName: 'Tags CSV', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; localeId: string; fileFormat: string; filename: string; fileContent: string; updateTranslations?: boolean; tagsCsv?: string }
    const form = new FormData()
    form.append('locale_id', props.localeId)
    form.append('file_format', props.fileFormat)
    form.append('update_translations', props.updateTranslations ? 'true' : 'false')
    if (props.tagsCsv) form.append('tags', props.tagsCsv)
    form.append('file', new Blob([props.fileContent], { type: 'text/plain;charset=utf-8' }), props.filename)
    return phraseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/uploads`, 'POST', form)
  },
})

const listUploadsAction = createAction({
  name: 'list_uploads',
  displayName: 'List Uploads',
  description: 'List recent file uploads for a Phrase Strings project.',
  requireAuth: true,
  props: {
    projectId,
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; page?: number; perPage?: number }
    return phraseRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/uploads`, { page: props.page ?? 1, per_page: props.perPage ?? 50 }))
  },
})

const downloadLocaleFileAction = createAction({
  name: 'download_locale_file',
  displayName: 'Download Locale File',
  description: 'Download a Phrase locale file. The response may be raw file text depending on the selected format.',
  requireAuth: true,
  props: {
    projectId,
    localeId: Property.ShortText({ displayName: 'Locale ID', required: true }),
    fileFormat: Property.ShortText({ displayName: 'File Format', required: true }),
    includeEmptyTranslations: Property.Checkbox({ displayName: 'Include Empty Translations', required: false, defaultValue: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; localeId: string; fileFormat: string; includeEmptyTranslations?: boolean; tag?: string }
    return phraseRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/locales/${encodeSegment(props.localeId)}/download`, {
      file_format: props.fileFormat,
      include_empty_translations: props.includeEmptyTranslations ? 'true' : 'false',
      tag: props.tag,
    }))
  },
})

const newUploadTrigger = createTrigger({
  name: 'new_upload',
  displayName: 'New Upload',
  description: 'Poll Phrase uploads and emit uploads first seen after the trigger baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId,
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
  },
  sampleData: { id: 'upload-id', filename: 'en.json', state: 'success' },
  async onEnable(context) {
    await context.store.delete('seenUploads')
  },
  async onDisable(context) {
    await context.store.delete('seenUploads')
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; perPage?: number }
    const uploads = await phraseRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/uploads`, { page: 1, per_page: props.perPage ?? 50 }))
    const list = Array.isArray(uploads) ? uploads : []
    const previous = (await context.store.get('seenUploads') as Record<string, true> | undefined) ?? {}
    const next: Record<string, true> = {}
    const created: any[] = []
    for (const upload of list) {
      const id = String(upload?.id ?? JSON.stringify(upload).slice(0, 120))
      next[id] = true
      if (previous[id]) continue
      if (Object.keys(previous).length > 0) created.push({ ...upload, _dedupe_key: `phrase:upload:${id}` })
    }
    await context.store.put('seenUploads', next)
    return created
  },
})

export const phrase = createPiece({
  displayName: 'Phrase',
  description: 'Manage Phrase Strings projects, locales, keys, uploads, and locale downloads.',
  logoUrl: 'https://weavz.io/integrations/phrase.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Phrase API Token',
    description: 'Phrase Strings API token. Use the EU API base URL by default or the US data-center URL if your account requires it.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: 'https://api.phrase.com/v2' }),
    },
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    listLocalesAction,
    listKeysAction,
    getKeyAction,
    createKeyAction,
    uploadFileAction,
    listUploadsAction,
    downloadLocaleFileAction,
  ],
  triggers: [newUploadTrigger],
})
