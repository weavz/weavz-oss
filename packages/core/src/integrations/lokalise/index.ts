import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const LOKALISE_BASE_URL = 'https://api.lokalise.com/api2'

type LokaliseAuth = string | { secret_text?: string; access_token?: string; props?: LokaliseAuth }

function getToken(auth: unknown): string {
  const value = ((auth as { props?: LokaliseAuth } | undefined)?.props ?? auth) as LokaliseAuth | undefined
  if (typeof value === 'string') return value
  const token = value?.secret_text ?? value?.access_token
  if (!token) throw new Error('A Lokalise API token is required.')
  return token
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

async function lokaliseRequest(auth: unknown, path: string, method = 'GET', body?: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${LOKALISE_BASE_URL}${path}`, {
    method,
    headers: {
      'X-Api-Token': getToken(auth),
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Lokalise API error (${response.status}): ${payload?.error?.message ?? payload?.message ?? payload?.raw ?? JSON.stringify(payload)}`)
  }
  return payload
}

function textToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    output += alphabet[a >> 2]
    output += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)]
    output += b === undefined ? '=' : alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)]
    output += c === undefined ? '=' : alphabet[c & 63]
  }
  return output
}

const projectId = Property.ShortText({
  displayName: 'Project ID',
  description: 'Lokalise project ID, including branch suffix when using branches.',
  required: true,
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Lokalise projects visible to the token.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum projects to return, up to the Lokalise API limit.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as { page?: number; limit?: number }
    return lokaliseRequest(context.auth, addQuery('/projects', { page: props.page ?? 1, limit: props.limit ?? 50 }))
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get details for a Lokalise project.',
  requireAuth: true,
  props: { projectId },
  async run(context) {
    const props = context.propsValue as { projectId: string }
    return lokaliseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}`)
  },
})

const listLanguagesAction = createAction({
  name: 'list_languages',
  displayName: 'List Languages',
  description: 'List languages configured in a Lokalise project.',
  requireAuth: true,
  props: { projectId },
  async run(context) {
    const props = context.propsValue as { projectId: string }
    return lokaliseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/languages`)
  },
})

const listKeysAction = createAction({
  name: 'list_keys',
  displayName: 'List Keys',
  description: 'List Lokalise keys with optional cursor pagination and translation payloads.',
  requireAuth: true,
  props: {
    projectId,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    page: Property.Number({ displayName: 'Page', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'Cursor from Lokalise cursor pagination.', required: false }),
    includeTranslations: Property.Checkbox({ displayName: 'Include Translations', description: 'Include translation values in the response. This can contain localized user-facing text.', required: false, defaultValue: false }),
    filterKeys: Property.ShortText({ displayName: 'Filter Keys', description: 'Optional key-name filter supported by Lokalise.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; limit?: number; page?: number; cursor?: string; includeTranslations?: boolean; filterKeys?: string }
    return lokaliseRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/keys`, {
      limit: props.limit ?? 100,
      page: props.page,
      pagination: props.cursor ? 'cursor' : undefined,
      cursor: props.cursor,
      include_translations: props.includeTranslations ? 1 : 0,
      filter_keys: props.filterKeys,
    }))
  },
})

const getKeyAction = createAction({
  name: 'get_key',
  displayName: 'Get Key',
  description: 'Get a single Lokalise key by numeric key ID.',
  requireAuth: true,
  props: {
    projectId,
    keyId: Property.ShortText({ displayName: 'Key ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; keyId: string }
    return lokaliseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/keys/${encodeSegment(props.keyId)}`)
  },
})

const createKeyAction = createAction({
  name: 'create_key',
  displayName: 'Create Key',
  description: 'Create one Lokalise key, optionally with an initial translation.',
  requireAuth: true,
  props: {
    projectId,
    keyName: Property.ShortText({ displayName: 'Key Name', required: true }),
    platform: Property.StaticDropdown({
      displayName: 'Platform',
      required: true,
      defaultValue: 'web',
      options: { options: [
        { label: 'Web', value: 'web' },
        { label: 'iOS', value: 'ios' },
        { label: 'Android', value: 'android' },
        { label: 'Other', value: 'other' },
      ] },
    }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    languageIso: Property.ShortText({ displayName: 'Language ISO', description: 'Optional language ISO for the initial translation.', required: false }),
    translation: Property.LongText({ displayName: 'Initial Translation', description: 'Optional localized text to store with the key.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; keyName: string; platform: string; description?: string; languageIso?: string; translation?: string }
    const key: Record<string, unknown> = {
      key_name: props.keyName,
      platforms: [props.platform],
    }
    if (props.description) key.description = props.description
    if (props.languageIso && props.translation !== undefined) {
      key.translations = [{ language_iso: props.languageIso, translation: props.translation }]
    }
    return lokaliseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/keys`, 'POST', { keys: [key] })
  },
})

const updateKeyAction = createAction({
  name: 'update_key',
  displayName: 'Update Key',
  description: 'Update Lokalise key metadata such as name, description, and platforms.',
  requireAuth: true,
  props: {
    projectId,
    keyId: Property.ShortText({ displayName: 'Key ID', required: true }),
    keyName: Property.ShortText({ displayName: 'Key Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    platformsCsv: Property.ShortText({ displayName: 'Platforms CSV', description: 'Optional comma-separated platforms such as web,ios,android.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; keyId: string; keyName?: string; description?: string; platformsCsv?: string }
    const body: Record<string, unknown> = {}
    if (props.keyName) body.key_name = props.keyName
    if (props.description !== undefined) body.description = props.description
    if (props.platformsCsv) body.platforms = props.platformsCsv.split(',').map(v => v.trim()).filter(Boolean)
    return lokaliseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/keys/${encodeSegment(props.keyId)}`, 'PUT', body)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a bounded text localization file to Lokalise. Provide textual JSON, YAML, PO, strings, or similar content explicitly.',
  requireAuth: true,
  props: {
    projectId,
    filename: Property.ShortText({ displayName: 'Filename', required: true }),
    languageIso: Property.ShortText({ displayName: 'Language ISO', required: true }),
    format: Property.ShortText({ displayName: 'Format', description: 'Lokalise file format such as json, yaml, po, strings, or xml.', required: true }),
    fileContent: Property.LongText({ displayName: 'File Content', description: 'Text content to upload. Avoid pasting secrets or unbounded production exports.', required: true }),
    replaceModified: Property.Checkbox({ displayName: 'Replace Modified', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; filename: string; languageIso: string; format: string; fileContent: string; replaceModified?: boolean }
    return lokaliseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/files/upload`, 'POST', {
      filename: props.filename,
      lang_iso: props.languageIso,
      format: props.format,
      data: textToBase64(props.fileContent),
      replace_modified: props.replaceModified ? 1 : 0,
    })
  },
})

const downloadFileAction = createAction({
  name: 'download_file',
  displayName: 'Download File',
  description: 'Start a Lokalise file download and return the bundle URL or async process payload.',
  requireAuth: true,
  props: {
    projectId,
    format: Property.ShortText({ displayName: 'Format', required: true }),
    originalFilenames: Property.Checkbox({ displayName: 'Original Filenames', required: false, defaultValue: true }),
    allPlatforms: Property.Checkbox({ displayName: 'All Platforms', required: false, defaultValue: true }),
    languageIso: Property.ShortText({ displayName: 'Language ISO', description: 'Optional single language ISO to export.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; format: string; originalFilenames?: boolean; allPlatforms?: boolean; languageIso?: string }
    const body: Record<string, unknown> = {
      format: props.format,
      original_filenames: props.originalFilenames ? true : false,
      all_platforms: props.allPlatforms ? true : false,
    }
    if (props.languageIso) body.filter_langs = [props.languageIso]
    return lokaliseRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/files/download`, 'POST', body)
  },
})

const newKeyTrigger = createTrigger({
  name: 'new_key',
  displayName: 'New Key',
  description: 'Poll Lokalise keys and emit keys first seen after the trigger baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  },
  sampleData: { key_id: 123, key_name: { web: 'home.title' }, created_at: '2026-06-21 08:00:00 (Etc/UTC)' },
  async onEnable(context) {
    await context.store.delete('seenKeys')
  },
  async onDisable(context) {
    await context.store.delete('seenKeys')
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; limit?: number }
    const response = await lokaliseRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/keys`, { limit: props.limit ?? 100, include_translations: 0 }))
    const keys = Array.isArray(response?.keys) ? response.keys : []
    const previous = (await context.store.get('seenKeys') as Record<string, true> | undefined) ?? {}
    const next: Record<string, true> = {}
    const created: any[] = []
    for (const key of keys) {
      const id = String(key?.key_id ?? key?.key_name?.web ?? JSON.stringify(key).slice(0, 120))
      next[id] = true
      if (previous[id]) continue
      if (Object.keys(previous).length > 0) created.push({ ...key, _dedupe_key: `lokalise:key:${id}` })
    }
    await context.store.put('seenKeys', next)
    return created
  },
})

export const lokalise = createPiece({
  displayName: 'Lokalise',
  description: 'Manage Lokalise localization projects, keys, languages, and file imports or exports.',
  logoUrl: 'https://weavz.io/integrations/lokalise.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Lokalise API token sent as X-Api-Token.',
    required: true,
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    listLanguagesAction,
    listKeysAction,
    getKeyAction,
    createKeyAction,
    updateKeyAction,
    uploadFileAction,
    downloadFileAction,
  ],
  triggers: [newKeyTrigger],
})
