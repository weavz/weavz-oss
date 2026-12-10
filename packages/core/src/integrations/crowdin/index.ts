import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type CrowdinAuthValue = {
  apiToken?: string
  baseUrl?: string
  props?: CrowdinAuthValue
}

function getAuth(auth: unknown): { token: string; baseUrl: string } {
  const value = ((auth as CrowdinAuthValue | undefined)?.props ?? auth) as CrowdinAuthValue | undefined
  const token = value?.apiToken
  if (!token) throw new Error('A Crowdin personal access token is required.')
  const baseUrl = (value?.baseUrl || 'https://api.crowdin.com/api/v2').replace(/\/+$/, '')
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

async function crowdinRequest(auth: unknown, path: string, method = 'GET', body?: Record<string, unknown>, extraHeaders?: Record<string, string>, rawBody?: BodyInit): Promise<any> {
  const { token, baseUrl } = getAuth(auth)
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(rawBody === undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    ...(rawBody !== undefined ? { body: rawBody } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Crowdin API error (${response.status}): ${payload?.error?.message ?? payload?.message ?? payload?.raw ?? JSON.stringify(payload)}`)
  }
  return payload
}

const projectId = Property.ShortText({ displayName: 'Project ID', required: true })

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Crowdin projects visible to the token.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; offset?: number }
    return crowdinRequest(context.auth, addQuery('/projects', { limit: props.limit ?? 50, offset: props.offset ?? 0 }))
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get a Crowdin project by ID.',
  requireAuth: true,
  props: { projectId },
  async run(context) {
    const props = context.propsValue as { projectId: string }
    return crowdinRequest(context.auth, `/projects/${encodeSegment(props.projectId)}`)
  },
})

const listFilesAction = createAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List source files in a Crowdin project.',
  requireAuth: true,
  props: {
    projectId,
    directoryId: Property.Number({ displayName: 'Directory ID', required: false }),
    branchId: Property.Number({ displayName: 'Branch ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; directoryId?: number; branchId?: number; limit?: number; offset?: number }
    return crowdinRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/files`, {
      directoryId: props.directoryId,
      branchId: props.branchId,
      limit: props.limit ?? 50,
      offset: props.offset ?? 0,
    }))
  },
})

const listStringsAction = createAction({
  name: 'list_strings',
  displayName: 'List Strings',
  description: 'List Crowdin source strings, optionally filtered by file.',
  requireAuth: true,
  props: {
    projectId,
    fileId: Property.Number({ displayName: 'File ID', required: false }),
    labelIdsCsv: Property.ShortText({ displayName: 'Label IDs CSV', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; fileId?: number; labelIdsCsv?: string; limit?: number; offset?: number }
    return crowdinRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/strings`, {
      fileId: props.fileId,
      labelIds: props.labelIdsCsv,
      limit: props.limit ?? 50,
      offset: props.offset ?? 0,
    }))
  },
})

const getStringAction = createAction({
  name: 'get_string',
  displayName: 'Get String',
  description: 'Get a Crowdin source string by ID.',
  requireAuth: true,
  props: {
    projectId,
    stringId: Property.ShortText({ displayName: 'String ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; stringId: string }
    return crowdinRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/strings/${encodeSegment(props.stringId)}`)
  },
})

const createStringAction = createAction({
  name: 'create_string',
  displayName: 'Create String',
  description: 'Create a source string in a Crowdin project.',
  requireAuth: true,
  props: {
    projectId,
    text: Property.LongText({ displayName: 'Source Text', description: 'Source text to localize. Keep PII-sensitive text explicit and bounded.', required: true }),
    identifier: Property.ShortText({ displayName: 'Identifier', required: true }),
    fileId: Property.Number({ displayName: 'File ID', required: false }),
    context: Property.LongText({ displayName: 'Context', required: false }),
    maxLength: Property.Number({ displayName: 'Max Length', required: false }),
    hidden: Property.Checkbox({ displayName: 'Hidden', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; text: string; identifier: string; fileId?: number; context?: string; maxLength?: number; hidden?: boolean }
    const body: Record<string, unknown> = {
      text: props.text,
      identifier: props.identifier,
      isHidden: props.hidden ?? false,
    }
    if (props.fileId !== undefined) body.fileId = props.fileId
    if (props.context) body.context = props.context
    if (props.maxLength !== undefined) body.maxLength = props.maxLength
    return crowdinRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/strings`, 'POST', body)
  },
})

const updateStringAction = createAction({
  name: 'update_string',
  displayName: 'Update String',
  description: 'Patch a Crowdin source string text, context, or hidden state.',
  requireAuth: true,
  props: {
    projectId,
    stringId: Property.ShortText({ displayName: 'String ID', required: true }),
    text: Property.LongText({ displayName: 'Source Text', required: false }),
    context: Property.LongText({ displayName: 'Context', required: false }),
    hidden: Property.Checkbox({ displayName: 'Hidden', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; stringId: string; text?: string; context?: string; hidden?: boolean }
    const patch: Array<Record<string, unknown>> = []
    if (props.text !== undefined) patch.push({ op: 'replace', path: '/text', value: props.text })
    if (props.context !== undefined) patch.push({ op: 'replace', path: '/context', value: props.context })
    if (props.hidden !== undefined) patch.push({ op: 'replace', path: '/isHidden', value: props.hidden })
    if (patch.length === 0) throw new Error('Provide at least one field to update.')
    return crowdinRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/strings/${encodeSegment(props.stringId)}`, 'PATCH', patch as unknown as Record<string, unknown>)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a bounded text source file through Crowdin Storage, then create a project file.',
  requireAuth: true,
  props: {
    projectId,
    filename: Property.ShortText({ displayName: 'Filename', required: true }),
    fileContent: Property.LongText({ displayName: 'File Content', description: 'Text content to upload. Avoid secrets or unbounded export payloads.', required: true }),
    fileType: Property.ShortText({ displayName: 'File Type', description: 'Crowdin file type such as json, yaml, gettext, android, ios_strings, or xml.', required: true }),
    directoryId: Property.Number({ displayName: 'Directory ID', required: false }),
    branchId: Property.Number({ displayName: 'Branch ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; filename: string; fileContent: string; fileType: string; directoryId?: number; branchId?: number }
    const storage = await crowdinRequest(
      context.auth,
      '/storages',
      'POST',
      undefined,
      { 'Crowdin-API-FileName': props.filename, 'Content-Type': 'application/octet-stream' },
      new Blob([props.fileContent], { type: 'text/plain;charset=utf-8' }),
    )
    const storageId = storage?.data?.id ?? storage?.id
    const body: Record<string, unknown> = {
      storageId,
      name: props.filename,
      type: props.fileType,
    }
    if (props.directoryId !== undefined) body.directoryId = props.directoryId
    if (props.branchId !== undefined) body.branchId = props.branchId
    return crowdinRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/files`, 'POST', body)
  },
})

const createTranslationBuildAction = createAction({
  name: 'create_translation_build',
  displayName: 'Create Translation Build',
  description: 'Create an asynchronous Crowdin translation build for selected target languages.',
  requireAuth: true,
  props: {
    projectId,
    targetLanguageIdsCsv: Property.ShortText({ displayName: 'Target Language IDs CSV', description: 'Comma-separated Crowdin target language IDs.', required: true }),
    skipUntranslatedStrings: Property.Checkbox({ displayName: 'Skip Untranslated Strings', required: false, defaultValue: true }),
    exportApprovedOnly: Property.Checkbox({ displayName: 'Export Approved Only', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; targetLanguageIdsCsv: string; skipUntranslatedStrings?: boolean; exportApprovedOnly?: boolean }
    return crowdinRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/translations/builds`, 'POST', {
      targetLanguageIds: props.targetLanguageIdsCsv.split(',').map(value => value.trim()).filter(Boolean),
      skipUntranslatedStrings: props.skipUntranslatedStrings ?? true,
      exportApprovedOnly: props.exportApprovedOnly ?? false,
    })
  },
})

const getTranslationBuildAction = createAction({
  name: 'get_translation_build',
  displayName: 'Get Translation Build',
  description: 'Get status for a Crowdin translation build.',
  requireAuth: true,
  props: {
    projectId,
    buildId: Property.ShortText({ displayName: 'Build ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; buildId: string }
    return crowdinRequest(context.auth, `/projects/${encodeSegment(props.projectId)}/translations/builds/${encodeSegment(props.buildId)}`)
  },
})

const newFileTrigger = createTrigger({
  name: 'new_file',
  displayName: 'New File',
  description: 'Poll Crowdin project files and emit files first seen after the trigger baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId,
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { data: { id: 42, name: 'en.json', createdAt: '2026-06-21T08:00:00+00:00' } },
  async onEnable(context) {
    await context.store.delete('seenFiles')
  },
  async onDisable(context) {
    await context.store.delete('seenFiles')
  },
  async run(context) {
    const props = context.propsValue as { projectId: string; limit?: number }
    const response = await crowdinRequest(context.auth, addQuery(`/projects/${encodeSegment(props.projectId)}/files`, { limit: props.limit ?? 50, offset: 0 }))
    const files = Array.isArray(response?.data) ? response.data : []
    const previous = (await context.store.get('seenFiles') as Record<string, true> | undefined) ?? {}
    const next: Record<string, true> = {}
    const created: any[] = []
    for (const file of files) {
      const data = file?.data ?? file
      const id = String(data?.id ?? JSON.stringify(data).slice(0, 120))
      next[id] = true
      if (previous[id]) continue
      if (Object.keys(previous).length > 0) created.push({ ...file, _dedupe_key: `crowdin:file:${id}` })
    }
    await context.store.put('seenFiles', next)
    return created
  },
})

export const crowdin = createPiece({
  displayName: 'Crowdin',
  description: 'Manage Crowdin projects, files, source strings, and translation builds.',
  logoUrl: 'https://weavz.io/integrations/crowdin.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Crowdin Personal Access Token',
    description: 'Crowdin API v2 personal access token. Enterprise accounts can override the API base URL.',
    required: true,
    props: {
      apiToken: PieceAuth.SecretText({ displayName: 'Personal Access Token', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: 'https://api.crowdin.com/api/v2' }),
    },
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    listFilesAction,
    listStringsAction,
    getStringAction,
    createStringAction,
    updateStringAction,
    uploadFileAction,
    createTranslationBuildAction,
    getTranslationBuildAction,
  ],
  triggers: [newFileTrigger],
})
