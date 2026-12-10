import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import type { InputPropertyMap } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.thebrief.ai/v1'

type JsonRecord = Record<string, unknown>
type TheBriefMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type TheBriefAuth = { clientId?: string; clientSecret?: string }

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

function stringList(value: unknown, label = 'List'): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(String).map(item => item.trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function numberList(value: unknown, label = 'Number List'): number[] | undefined {
  const items = stringList(value, label)
  if (!items) return undefined
  return items.map(item => {
    const parsed = Number(item)
    if (!Number.isFinite(parsed)) throw new Error(`${label} contains a non-numeric value: ${item}`)
    return parsed
  })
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

function authValue(auth: unknown): TheBriefAuth {
  const candidate = isRecord(auth) && isRecord(auth.props) ? auth.props : auth
  if (!isRecord(candidate)) return {}
  return {
    clientId: typeof candidate.clientId === 'string' ? candidate.clientId : undefined,
    clientSecret: typeof candidate.clientSecret === 'string' ? candidate.clientSecret : undefined,
  }
}

function requireCredentials(auth: unknown): { clientId: string; clientSecret: string } {
  const value = authValue(auth)
  const clientId = value.clientId?.trim()
  const clientSecret = value.clientSecret?.trim()
  if (!clientId || !clientSecret) throw new Error('The Brief client ID and client secret are required.')
  return { clientId, clientSecret }
}

async function getBearerToken(auth: unknown): Promise<string> {
  const response = await fetch(`${BASE_URL}/auth/token`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(requireCredentials(auth)),
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`The Brief auth error (${response.status}).`) }
  const text = await response.text()
  const parsed = parseJson(text)
  if (isRecord(parsed) && typeof parsed.token === 'string' && parsed.token.trim()) return parsed.token.trim()
  throw new Error('The Brief auth response did not include a token.')
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('The Brief API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(BASE_URL)) throw new Error(`The Brief API path must be relative to ${BASE_URL}.`)
  const withoutBase = trimmed.startsWith(BASE_URL) ? trimmed.slice(BASE_URL.length) : trimmed
  const cleanPath = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  const url = new URL(`${BASE_URL}${cleanPath}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}

async function theBriefRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: TheBriefMethod; query?: JsonRecord; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    redirect: 'manual',
    headers: {
      Authorization: `Bearer ${await getBearerToken(auth)}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    body: body === undefined || method === 'GET' ? undefined : isForm ? body : JSON.stringify(body),
  })
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`The Brief API error (${response.status}).`) }
  const text = await response.text()
  const parsed = parseJson(text)
  return parsed as T
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

function responseOf(value: unknown): unknown {
  return isRecord(value) && 'response' in value ? value.response : value
}

function nodesOf(value: unknown): JsonRecord[] {
  const response = responseOf(value)
  const nodes = isRecord(response) ? response.nodes : undefined
  return Array.isArray(nodes) ? nodes.filter(isRecord) : []
}

function arrayResponseOf(value: unknown): JsonRecord[] {
  const response = responseOf(value)
  if (Array.isArray(response)) return response.filter(isRecord)
  if (!isRecord(response)) return []
  for (const key of ['nodes', 'webhooks', 'items', 'data']) {
    const nested = response[key]
    if (Array.isArray(nested)) return nested.filter(isRecord)
  }
  const candidate = response.id ?? response.hash ?? response.templateHash ?? response.designHash ?? response.email ?? response.name
  return candidate === undefined || candidate === null || candidate === '' ? [] : [response]
}

function statusOf(value: unknown): string {
  const response = responseOf(value)
  const candidate = isRecord(response) ? response : isRecord(value) ? value : {}
  return String(candidate.status ?? candidate.state ?? '').toLowerCase()
}

function itemKey(item: JsonRecord): string {
  const candidate = item.id ?? item.hash ?? item.templateHash ?? item.designHash ?? item.email ?? item.name
  if (candidate === undefined || candidate === null || candidate === '') throw new Error('The Brief item did not include a stable id, hash, email, or name.')
  return String(candidate)
}

const theBriefAuth = PieceAuth.CustomAuth({
  description: 'The Brief API credentials from Settings -> API credentials. The integration exchanges them for a bearer token at runtime.',
  required: true,
  props: {
    clientId: Property.ShortText({ displayName: 'Client ID', required: true }),
    clientSecret: PieceAuth.SecretText({ displayName: 'Client Secret', required: true }),
  },
})

const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', description: 'Optional extra The Brief request fields from the current API schema.', required: false })
const advancedQueryProp = Property.Json({ displayName: 'Additional Query Params', description: 'Optional extra query parameters.', required: false })
const confirmationProp = Property.ShortText({ displayName: 'Confirmation', description: 'Type the expected confirmation text shown in the action description.', required: true })

const orderByProp = Property.StaticDropdown({
  displayName: 'Order By',
  required: false,
  options: { options: ['ID', 'NAME', 'CREATED_AT', 'UPDATED_AT'].map(value => ({ label: value.replaceAll('_', ' '), value })) },
})

const orderDirectionProp = Property.StaticDropdown({
  displayName: 'Order Direction',
  required: false,
  options: { options: [{ label: 'Ascending', value: 'ASC' }, { label: 'Descending', value: 'DESC' }] },
})

const exportTypeProp = Property.StaticDropdown({
  displayName: 'Export Type',
  required: true,
  options: { options: ['jpg', 'png', 'webp', 'gif', 'mp4', 'html', 'pdf'].map(value => ({ label: value.toUpperCase(), value })) },
})

const exportSettingsProps = {
  quality: Property.Number({ displayName: 'Quality', description: 'HTML quality from 1 to 100.', required: false }),
  gifPreset: Property.StaticDropdown({ displayName: 'GIF Preset', required: false, options: { options: [{ label: 'High Quality', value: 'highQuality' }, { label: 'Optimized', value: 'optimized' }, { label: 'Static', value: 'static' }] } }),
  networkId: Property.Number({ displayName: 'Network ID', required: false }),
  pdfPreset: Property.StaticDropdown({ displayName: 'PDF Preset', required: false, options: { options: [{ label: 'Standard', value: 'PDF_STANDARD' }, { label: 'Print', value: 'PDF_PRINT' }] } }),
  slides: Property.Array({ displayName: 'Slides', description: 'Slide numbers to export, starting at 0.', required: false }),
  scale: Property.Number({ displayName: 'Scale', required: false }),
  targetFPS: Property.Number({ displayName: 'Target FPS', required: false }),
  retina: Property.Checkbox({ displayName: 'Retina', required: false, defaultValue: false }),
  retinaOnly: Property.Checkbox({ displayName: 'Retina Only', required: false, defaultValue: false }),
  convertCustomFonts: Property.Checkbox({ displayName: 'Convert Custom Fonts', required: false, defaultValue: false }),
  minifyHtml: Property.Checkbox({ displayName: 'Minify HTML', required: false, defaultValue: false }),
  urlTarget: Property.StaticDropdown({ displayName: 'URL Target', required: false, options: { options: ['_blank', '_self', '_top', '_parent'].map(value => ({ label: value, value })) } }),
  useAsClickTag: Property.Checkbox({ displayName: 'Use As Click Tag', required: false, defaultValue: false }),
  clickTagUrl: Property.ShortText({ displayName: 'Click Tag URL', required: false }),
  includeFallbackImage: Property.Checkbox({ displayName: 'Include Fallback Image', required: false, defaultValue: false }),
  allowedSizeHashesOnly: Property.Array({ displayName: 'Allowed Size Hashes Only', required: false }),
  exportMp4V3: Property.Checkbox({ displayName: 'Export MP4 V3', required: false, defaultValue: false }),
  responsiveScaling: Property.Checkbox({ displayName: 'Responsive Scaling', required: false }),
  advancedExportSettings: Property.Json({ displayName: 'Advanced Export Settings', required: false }),
}

function exportSettings(props: JsonRecord): JsonRecord | undefined {
  const base = cleanObject({
    quality: props.quality,
    gifPreset: props.gifPreset,
    networkId: props.networkId,
    pdfPreset: props.pdfPreset,
    slide: numberList(props.slides, 'Slides'),
    scale: props.scale,
    targetFPS: props.targetFPS,
    retina: props.retina === true ? true : undefined,
    retinaOnly: props.retinaOnly === true ? true : undefined,
    convertCustomFonts: props.convertCustomFonts === true ? true : undefined,
    minifyHtml: props.minifyHtml === true ? true : undefined,
    urlTarget: props.urlTarget,
    useAsClickTag: props.useAsClickTag === true ? true : undefined,
    clickTagUrl: props.clickTagUrl,
    includeFallbackImage: props.includeFallbackImage === true ? true : undefined,
    allowedSizeHashesOnly: stringList(props.allowedSizeHashesOnly, 'Allowed Size Hashes'),
    exportMp4V3: props.exportMp4V3 === true ? true : undefined,
    responsiveScaling: props.responsiveScaling,
    ...jsonObject(props.advancedExportSettings, 'Advanced Export Settings'),
  })
  return Object.keys(base).length ? base : undefined
}

function listQuery(props: JsonRecord, keys: string[]): JsonRecord {
  const query: JsonRecord = {}
  for (const key of keys) query[key] = props[key]
  return cleanObject({ ...query, ...jsonObject(props.additionalQueryParams, 'Additional Query Params') })
}

function paginatedListProps(extra: InputPropertyMap = {}) {
  return {
    keyword: Property.ShortText({ displayName: 'Keyword', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    orderBy: orderByProp,
    orderDirection: orderDirectionProp,
    ...extra,
    additionalQueryParams: advancedQueryProp,
  }
}

function createGetAction(name: string, displayName: string, description: string, props: InputPropertyMap, path: (props: JsonRecord) => string, query?: (props: JsonRecord) => JsonRecord) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const propsValue = context.propsValue as JsonRecord
      return theBriefRequest(context.auth, path(propsValue), { query: cleanObject({ ...(query ? query(propsValue) : {}), ...jsonObject(propsValue.additionalQueryParams, 'Additional Query Params') }) })
    },
  })
}

function createBodyAction(name: string, displayName: string, description: string, method: TheBriefMethod, path: (props: JsonRecord) => string, props: InputPropertyMap, body: (props: JsonRecord) => JsonRecord, options: { confirmation?: (props: JsonRecord) => string; query?: (props: JsonRecord) => JsonRecord } = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { ...props, ...(options.confirmation ? { confirmation: confirmationProp } : {}) },
    async run(context) {
      const propsValue = context.propsValue as JsonRecord
      if (options.confirmation) requireConfirmation(propsValue.confirmation, options.confirmation(propsValue))
      return theBriefRequest(context.auth, path(propsValue), {
        method,
        query: options.query ? options.query(propsValue) : undefined,
        body: cleanObject({ ...body(propsValue), ...jsonObject(propsValue.additionalFields, 'Additional Fields') }),
      })
    },
  })
}

const createExportWithChanges = createAction({
  name: 'create_export_with_changes',
  displayName: 'Create Export With Changes',
  description: 'Export a template while applying element changes, creating a new generated design.',
  requireAuth: true,
  props: {
    templateHash: Property.ShortText({ displayName: 'Template Hash', required: true }),
    type: exportTypeProp,
    elementsChanges: Property.Json({ displayName: 'Element Changes', description: 'Array of elementName + changes objects.', required: true }),
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', description: 'Optional The Brief callback URL for export completion.', required: false }),
    backgroundColor: Property.ShortText({ displayName: 'Background Color', required: false }),
    newDesignProjectId: Property.Number({ displayName: 'New Design Project ID', required: false }),
    newDesignFolderId: Property.Number({ displayName: 'New Design Folder ID', required: false }),
    newDesignName: Property.ShortText({ displayName: 'New Design Name', required: false }),
    generalChanges: Property.Json({ displayName: 'General Changes', required: false }),
    generalSettings: Property.Json({ displayName: 'General Settings', required: false }),
    ...exportSettingsProps,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return theBriefRequest(context.auth, '/export-with-changes', {
      method: 'POST',
      body: cleanObject({
        templateHash: props.templateHash,
        type: props.type,
        exportSettings: exportSettings(props),
        webhookUrl: props.webhookUrl,
        elementsChanges: jsonArray(props.elementsChanges, 'Element Changes'),
        generalChanges: cleanObject({ backgroundColor: props.backgroundColor, ...jsonObject(props.generalChanges, 'General Changes') }),
        generalSettings: cleanObject({ newDesignProjectId: props.newDesignProjectId, newDesignFolderId: props.newDesignFolderId, newDesignName: props.newDesignName, ...jsonObject(props.generalSettings, 'General Settings') }),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const createExport = createAction({
  name: 'create_export',
  displayName: 'Create Export',
  description: 'Export an existing The Brief design or creative by hash.',
  requireAuth: true,
  props: {
    creativeHash: Property.ShortText({ displayName: 'Creative Hash', required: true }),
    type: exportTypeProp,
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', description: 'Optional The Brief callback URL for export completion.', required: false }),
    ...exportSettingsProps,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return theBriefRequest(context.auth, '/export', {
      method: 'POST',
      body: cleanObject({ creativeHash: props.creativeHash, type: props.type, webhookUrl: props.webhookUrl, exportSettings: exportSettings(props), ...jsonObject(props.additionalFields, 'Additional Fields') }),
    })
  },
})

const getExport = createGetAction('get_export', 'Get Export', 'Get export status, generated creative statuses, and temporary download URLs.', { exportId: Property.ShortText({ displayName: 'Export ID', required: true }) }, props => `/export/${encodeURIComponent(String(props.exportId))}`)
const getCreative = createGetAction('get_creative', 'Get Creative', 'Refresh a generated creative status and temporary download URL.', { creativeId: Property.ShortText({ displayName: 'Creative ID', required: true }) }, props => `/creative/${encodeURIComponent(String(props.creativeId))}`)

const listTemplates = createGetAction(
  'list_templates',
  'List Templates',
  'List templates and optionally filter by project, folder, API-generated status, and search text.',
  paginatedListProps({ projectId: Property.Number({ displayName: 'Project ID', required: false }), folderId: Property.Number({ displayName: 'Folder ID', required: false }), apiGenerated: Property.Checkbox({ displayName: 'API Generated Only', required: false }), onlyTemplates: Property.Checkbox({ displayName: 'Only Templates', required: false }), exactSearch: Property.Checkbox({ displayName: 'Exact Search', required: false }) }),
  () => '/templates',
  props => listQuery(props, ['keyword', 'projectId', 'folderId', 'limit', 'cursor', 'apiGenerated', 'onlyTemplates', 'exactSearch', 'orderBy', 'orderDirection']),
)

const listDesigns = createGetAction(
  'list_designs',
  'List Designs',
  'List designs that are not templates.',
  paginatedListProps({ projectId: Property.Number({ displayName: 'Project ID', required: false }), folderId: Property.Number({ displayName: 'Folder ID', required: false }), apiGenerated: Property.Checkbox({ displayName: 'API Generated Only', required: false }), exactSearch: Property.Checkbox({ displayName: 'Exact Search', required: false }) }),
  () => '/designs',
  props => listQuery(props, ['keyword', 'projectId', 'folderId', 'limit', 'cursor', 'apiGenerated', 'exactSearch', 'orderBy', 'orderDirection']),
)

const deleteTemplate = createBodyAction('delete_template', 'Delete Template', 'Delete a template or design by hash. Confirmation must equal DELETE followed by the hash.', 'DELETE', () => '/templates', { hash: Property.ShortText({ displayName: 'Template Hash', required: true }) }, props => ({ hash: props.hash }), { confirmation: props => `DELETE ${props.hash}` })
const listTemplateElements = createGetAction('list_template_elements', 'List Template Elements', 'List editable elements and current layer values for a template.', { templateHash: Property.ShortText({ displayName: 'Template Hash', required: true }) }, props => `/templates/${encodeURIComponent(String(props.templateHash))}/elements`)
const listTemplateSizes = createGetAction('list_template_sizes', 'List Template Sizes', 'List size hashes for a template or design set.', { templateHash: Property.ShortText({ displayName: 'Template Hash', required: true }) }, props => `/templates/${encodeURIComponent(String(props.templateHash))}/design-sizes`)
const listTemplateFontVariants = createGetAction('list_template_font_variants', 'List Template Font Variants', 'List valid FONTVARIANT values for a template text layer.', { templateHash: Property.ShortText({ displayName: 'Template Hash', required: true }), layerName: Property.ShortText({ displayName: 'Layer Name', required: true }) }, () => '/templates/fontVariants', props => ({ templateHash: props.templateHash, layerName: props.layerName }))
const listDesignFonts = createGetAction('list_design_fonts', 'List Design Fonts', 'List fonts and variants that can be used with a template or design.', { templateHash: Property.ShortText({ displayName: 'Template Hash', required: true }) }, () => '/designFonts', props => ({ templateHash: props.templateHash }))
const getShareLink = createGetAction('get_share_link', 'Get Share Link', 'Get the share link and comments for a template or generated design.', { templateHash: Property.ShortText({ displayName: 'Template Hash', required: true }) }, props => `/shareLink/${encodeURIComponent(String(props.templateHash))}`)

const generateShareLink = createBodyAction(
  'generate_share_link',
  'Generate Share Link',
  'Generate a share-link preview while applying element changes.',
  'POST',
  () => '/shareLink/generate',
  { templateHash: Property.ShortText({ displayName: 'Template Hash', required: true }), elementsChanges: Property.Json({ displayName: 'Element Changes', required: true }), backgroundColor: Property.ShortText({ displayName: 'Background Color', required: false }), generalChanges: Property.Json({ displayName: 'General Changes', required: false }), additionalFields: additionalFieldsProp },
  props => ({ templateHash: props.templateHash, elementsChanges: jsonArray(props.elementsChanges, 'Element Changes'), generalChanges: cleanObject({ backgroundColor: props.backgroundColor, ...jsonObject(props.generalChanges, 'General Changes') }) }),
)

const listProjects = createGetAction('list_projects', 'List Projects', 'List projects available to the API credentials.', paginatedListProps(), () => '/projects', props => listQuery(props, ['keyword', 'limit', 'cursor', 'orderBy', 'orderDirection']))
const createProject = createBodyAction('create_project', 'Create Project', 'Create a new project assigned to a brand kit.', 'POST', () => '/projects', { name: Property.ShortText({ displayName: 'Name', required: true }), brandKitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), additionalFields: additionalFieldsProp }, props => ({ name: props.name, brandKitId: props.brandKitId }))
const updateProject = createBodyAction('update_project', 'Update Project', 'Update a project name, assigned brand kit, and editor brand-kit selection behavior.', 'PUT', () => '/projects', { projectId: Property.Number({ displayName: 'Project ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: false }), assignedBrandKitId: Property.Number({ displayName: 'Assigned Brand Kit ID', required: false }), isBrandKitSelectable: Property.Checkbox({ displayName: 'Brand Kits Selectable In Editor', required: false }), additionalFields: additionalFieldsProp }, props => ({ projectId: props.projectId, name: props.name, assignedBrandKitId: props.assignedBrandKitId, isBrandKitSelectable: props.isBrandKitSelectable }))
const deleteProject = createBodyAction('delete_project', 'Delete Project', 'Delete a project. Confirmation must equal DELETE PROJECT followed by the project ID.', 'DELETE', () => '/projects', { projectId: Property.Number({ displayName: 'Project ID', required: true }) }, props => ({ projectId: props.projectId }), { confirmation: props => `DELETE PROJECT ${props.projectId}` })

const listProjectUsers = createGetAction('list_project_users', 'List Project Users', 'List users assigned to a project.', { projectId: Property.Number({ displayName: 'Project ID', required: true }), additionalQueryParams: advancedQueryProp }, () => '/project/users', props => ({ projectId: props.projectId }))
const addProjectUser = createBodyAction('add_project_user', 'Add Project User', 'Add an existing team user to a project.', 'POST', () => '/project/users', { userId: Property.Number({ displayName: 'User ID', required: true }), projectId: Property.Number({ displayName: 'Project ID', required: true }), additionalFields: additionalFieldsProp }, props => ({ userId: props.userId, projectId: props.projectId }))
const removeProjectUser = createBodyAction('remove_project_user', 'Remove Project User', 'Remove a user from a project. Confirmation must equal REMOVE USER followed by user ID and project ID.', 'DELETE', () => '/project/users', { userId: Property.Number({ displayName: 'User ID', required: true }), projectId: Property.Number({ displayName: 'Project ID', required: true }) }, props => ({ userId: props.userId, projectId: props.projectId }), { confirmation: props => `REMOVE USER ${props.userId} FROM PROJECT ${props.projectId}` })

const listFolders = createGetAction('list_folders', 'List Folders', 'List project folders at the root or under a parent folder.', { projectId: Property.Number({ displayName: 'Project ID', required: true }), parentId: Property.Number({ displayName: 'Parent Folder ID', required: false }), additionalQueryParams: advancedQueryProp }, () => '/folders', props => ({ projectId: props.projectId, parentId: props.parentId }))
const createFolder = createBodyAction('create_folder', 'Create Folder', 'Create a folder inside a project or parent folder.', 'POST', () => '/folders', { name: Property.ShortText({ displayName: 'Name', required: true }), projectId: Property.Number({ displayName: 'Project ID', required: true }), parentId: Property.Number({ displayName: 'Parent Folder ID', required: false }), additionalFields: additionalFieldsProp }, props => ({ name: props.name, projectId: props.projectId, parentId: props.parentId }))
const updateFolder = createBodyAction('update_folder', 'Update Folder', 'Rename a folder.', 'PUT', () => '/folders', { folderId: Property.Number({ displayName: 'Folder ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: true }), additionalFields: additionalFieldsProp }, props => ({ folderId: props.folderId, name: props.name }))
const deleteFolder = createBodyAction('delete_folder', 'Delete Folder', 'Delete a folder. Confirmation must equal DELETE FOLDER followed by the folder ID.', 'DELETE', () => '/folders', { folderId: Property.Number({ displayName: 'Folder ID', required: true }) }, props => ({ folderId: props.folderId }), { confirmation: props => `DELETE FOLDER ${props.folderId}` })
const moveDesignToFolder = createBodyAction('move_design_to_folder', 'Move Design To Folder', 'Move a design to a folder. Use -1 as folder ID to move it to the project root.', 'POST', () => '/moveDesignToFolder', { designHash: Property.ShortText({ displayName: 'Design Hash', required: true }), folderId: Property.Number({ displayName: 'Folder ID', required: true }), additionalFields: additionalFieldsProp }, props => ({ designHash: props.designHash, folderId: props.folderId }))

const listBrandKits = createGetAction('list_brand_kits', 'List Brand Kits', 'List brand kits available to the API credentials.', paginatedListProps(), () => '/brandkits', props => listQuery(props, ['keyword', 'limit', 'cursor', 'orderBy', 'orderDirection']))
const createBrandKit = createBodyAction('create_brand_kit', 'Create Brand Kit', 'Create a brand kit with brand metadata, voice, and tone.', 'POST', () => '/brandkits/create', { name: Property.ShortText({ displayName: 'Name', required: true }), brandName: Property.ShortText({ displayName: 'Brand Name', required: false }), website: Property.ShortText({ displayName: 'Website', required: false }), description: Property.LongText({ displayName: 'Description', required: false }), voice: Property.LongText({ displayName: 'Voice', required: false }), tone: Property.Array({ displayName: 'Tone', required: false }), additionalFields: additionalFieldsProp }, props => ({ name: props.name, brandName: props.brandName, website: props.website, description: props.description, voice: props.voice, tone: stringList(props.tone, 'Tone') }))
const updateBrandKit = createBodyAction('update_brand_kit', 'Update Brand Kit', 'Update a brand kit name and brand metadata.', 'PUT', () => '/brandkits', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: false }), brandName: Property.ShortText({ displayName: 'Brand Name', required: false }), website: Property.ShortText({ displayName: 'Website', required: false }), description: Property.LongText({ displayName: 'Description', required: false }), voice: Property.LongText({ displayName: 'Voice', required: false }), tone: Property.Array({ displayName: 'Tone', required: false }), additionalFields: additionalFieldsProp }, props => ({ brandkitId: props.brandkitId, name: props.name, brandName: props.brandName, website: props.website, description: props.description, voice: props.voice, tone: stringList(props.tone, 'Tone') }))
const deleteBrandKit = createBodyAction('delete_brand_kit', 'Delete Brand Kit', 'Delete a brand kit. Confirmation must equal DELETE BRANDKIT followed by the brand kit ID.', 'DELETE', () => '/brandkits', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }) }, props => ({ brandkitId: props.brandkitId }), { confirmation: props => `DELETE BRANDKIT ${props.brandkitId}` })

const listBrandKitAssets = createGetAction('list_brand_kit_assets', 'List Brand Kit Assets', 'List image, video, and audio assets in a brand kit.', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), first: Property.Number({ displayName: 'First', required: false }), cursor: Property.ShortText({ displayName: 'Cursor', required: false }), parentId: Property.Number({ displayName: 'Parent Folder ID', required: false }), search: Property.ShortText({ displayName: 'Search', required: false }), mediaFormat: Property.ShortText({ displayName: 'Media Format', description: 'jpg, png, svg, mp4, mp3, mov, webm, and other supported formats.', required: false }), mediaType: Property.StaticDropdown({ displayName: 'Media Type', required: false, options: { options: [{ label: 'Image', value: 'IMAGE' }, { label: 'Video', value: 'VIDEO' }, { label: 'Audio', value: 'AUDIO' }] } }), additionalQueryParams: advancedQueryProp }, props => `/brandkit/${encodeURIComponent(String(props.brandkitId))}/assets`, props => listQuery(props, ['first', 'cursor', 'parentId', 'search', 'mediaFormat', 'mediaType']))
const uploadBrandKitAssets = createBodyAction('upload_brand_kit_assets', 'Upload Brand Kit Assets From URLs', 'Upload image, video, or audio assets to a brand kit from public direct URLs.', 'POST', () => '/brandkit/uploadAssets', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), mediaFolderId: Property.Number({ displayName: 'Media Folder ID', required: false }), sources: Property.Array({ displayName: 'Source URLs', required: true }), additionalFields: additionalFieldsProp }, props => ({ brandkitId: props.brandkitId, mediaFolderId: props.mediaFolderId, sources: stringList(props.sources, 'Source URLs') ?? [] }))
const uploadBrandKitLogos = createBodyAction('upload_brand_kit_logos', 'Upload Brand Kit Logos From URLs', 'Upload logo image assets to a brand kit from public direct URLs.', 'POST', () => '/brandkit/uploadLogos', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), sources: Property.Array({ displayName: 'Source URLs', required: true }), additionalFields: additionalFieldsProp }, props => ({ brandkitId: props.brandkitId, sources: stringList(props.sources, 'Source URLs') ?? [] }))
const listBrandKitFonts = createGetAction('list_brand_kit_fonts', 'List Brand Kit Fonts', 'List fonts uploaded to a brand kit.', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }) }, props => `/brandkit/${encodeURIComponent(String(props.brandkitId))}/fonts`)

const uploadBrandKitFont = createAction({
  name: 'upload_brand_kit_font',
  displayName: 'Upload Brand Kit Font',
  description: 'Upload a TTF, OTF, or WOFF font file to a brand kit using multipart form data.',
  requireAuth: true,
  props: { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), file: Property.File({ displayName: 'Font File', required: true }), name: Property.ShortText({ displayName: 'Font Name', required: false }) },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const resolved = await resolveFileInput(props.file, { defaultFilename: typeof props.name === 'string' && props.name.trim() ? props.name : 'font' })
    const form = new FormData()
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), resolved.filename)
    if (typeof props.name === 'string' && props.name.trim()) form.append('name', props.name.trim())
    return theBriefRequest(context.auth, `/brandkit/${encodeURIComponent(String(props.brandkitId))}/fonts`, { method: 'POST', body: form })
  },
})

const deleteBrandKitFont = createBodyAction('delete_brand_kit_font', 'Delete Brand Kit Font', 'Delete a font from a brand kit. Confirmation must equal DELETE FONT followed by the font ID.', 'DELETE', props => `/brandkit/${encodeURIComponent(String(props.brandkitId))}/fonts`, { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), fontId: Property.Number({ displayName: 'Font ID', required: true }) }, props => ({ fontId: props.fontId }), { confirmation: props => `DELETE FONT ${props.fontId}` })

function folderActions(kind: 'logo' | 'asset' | 'template') {
  const pathByKind = { logo: '/brandkits/logos/folders', asset: '/brandkits/assets/folders', template: '/brandkits/templates/folders' }
  const labelByKind = { logo: 'Brand Kit Logo Folder', asset: 'Brand Kit Asset Folder', template: 'Brand Template Folder' }
  const nameByKind = { logo: 'brand_kit_logo_folder', asset: 'brand_kit_asset_folder', template: 'brand_template_folder' }
  const path = pathByKind[kind]
  const label = labelByKind[kind]
  const name = nameByKind[kind]
  return {
    list: createGetAction(`list_${name}s`, `List ${label}s`, `List ${label.toLowerCase()}s in a brand kit.`, { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), parentId: Property.Number({ displayName: 'Parent Folder ID', required: false }), additionalQueryParams: advancedQueryProp }, () => path, props => ({ brandkitId: props.brandkitId, parentId: props.parentId })),
    create: createBodyAction(`create_${name}`, `Create ${label}`, `Create a ${label.toLowerCase()}.`, 'POST', () => path, { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: true }), parentId: Property.Number({ displayName: 'Parent Folder ID', required: false }), additionalFields: additionalFieldsProp }, props => ({ brandkitId: props.brandkitId, name: props.name, parentId: props.parentId })),
    rename: createBodyAction(`rename_${name}`, `Rename ${label}`, `Rename a ${label.toLowerCase()}.`, 'PUT', () => path, { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), folderId: Property.Number({ displayName: 'Folder ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: true }), additionalFields: additionalFieldsProp }, props => ({ brandkitId: props.brandkitId, folderId: props.folderId, name: props.name })),
    delete: createBodyAction(`delete_${name}`, `Delete ${label}`, `Delete a ${label.toLowerCase()}. Confirmation must equal DELETE FOLDER followed by the folder ID.`, 'DELETE', () => path, { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), folderId: Property.Number({ displayName: 'Folder ID', required: true }) }, props => ({ brandkitId: props.brandkitId, folderId: props.folderId }), { confirmation: props => `DELETE FOLDER ${props.folderId}` }),
  }
}

const logoFolderActions = folderActions('logo')
const assetFolderActions = folderActions('asset')
const templateFolderActions = folderActions('template')

const listBrandKitMediaFolders = createGetAction('list_brand_kit_media_folders', 'List Brand Kit Media Folders', 'List legacy brand-kit media folders.', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), parentId: Property.Number({ displayName: 'Parent Folder ID', required: false }), additionalQueryParams: advancedQueryProp }, () => '/brandkit/mediaFolders', props => ({ brandkitId: props.brandkitId, parentId: props.parentId }))
const listBrandKitColorPalettes = createGetAction('list_brand_kit_color_palettes', 'List Brand Kit Color Palettes', 'List color palettes for a brand kit.', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }) }, props => `/brandkit/${encodeURIComponent(String(props.brandkitId))}/colors`)
const createBrandKitColorPalette = createBodyAction('create_brand_kit_color_palette', 'Create Brand Kit Color Palette', 'Create a color palette in a brand kit.', 'POST', props => `/brandkit/${encodeURIComponent(String(props.brandkitId))}/colors`, { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: false }), colors: Property.Json({ displayName: 'Colors', description: 'Array of { name?, hex } objects.', required: true }), additionalFields: additionalFieldsProp }, props => ({ name: props.name, colors: jsonArray(props.colors, 'Colors') }))
const updateBrandKitColorPalette = createBodyAction('update_brand_kit_color_palette', 'Update Brand Kit Color Palette', 'Update the name and colors for a brand-kit color palette.', 'PUT', props => `/brandkit/${encodeURIComponent(String(props.brandkitId))}/colors`, { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), paletteId: Property.Number({ displayName: 'Palette ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: false }), colors: Property.Json({ displayName: 'Colors', description: 'Array of { name?, hex } objects.', required: true }), additionalFields: additionalFieldsProp }, props => ({ paletteId: props.paletteId, name: props.name, colors: jsonArray(props.colors, 'Colors') }))
const deleteBrandKitColorPalette = createBodyAction('delete_brand_kit_color_palette', 'Delete Brand Kit Color Palette', 'Delete a brand-kit color palette. Confirmation must equal DELETE PALETTE followed by the palette ID.', 'DELETE', props => `/brandkit/${encodeURIComponent(String(props.brandkitId))}/colors`, { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: true }), paletteId: Property.Number({ displayName: 'Palette ID', required: true }) }, props => ({ paletteId: props.paletteId }), { confirmation: props => `DELETE PALETTE ${props.paletteId}` })

const listBrandTemplates = createGetAction('list_brand_templates', 'List Brand Templates', 'List brand templates from one or all brand kits.', paginatedListProps({ brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: false }), folderId: Property.Number({ displayName: 'Folder ID', required: false }), apiGenerated: Property.Checkbox({ displayName: 'API Generated Only', required: false }), exactSearch: Property.Checkbox({ displayName: 'Exact Search', required: false }) }), () => '/brandkits/templates', props => listQuery(props, ['keyword', 'brandkitId', 'folderId', 'limit', 'cursor', 'apiGenerated', 'exactSearch', 'orderBy', 'orderDirection']))

const listUsers = createGetAction('list_users', 'List Team Users', 'List users in the The Brief team.', paginatedListProps(), () => '/users', props => listQuery(props, ['keyword', 'limit', 'cursor', 'orderBy', 'orderDirection']))
const createUser = createBodyAction('create_user', 'Create Team User', 'Create a new team user.', 'POST', () => '/users', { name: Property.ShortText({ displayName: 'Name', required: true }), email: Property.ShortText({ displayName: 'Email', required: true }), role: Property.ShortText({ displayName: 'Role', required: true }), additionalFields: additionalFieldsProp }, props => ({ name: props.name, email: props.email, role: props.role }))
const deleteUser = createBodyAction('delete_user', 'Delete Team User', 'Delete a team user by email. Confirmation must equal DELETE USER followed by the email.', 'DELETE', () => '/users', { email: Property.ShortText({ displayName: 'Email', required: true }) }, props => ({ email: props.email }), { confirmation: props => `DELETE USER ${props.email}` })
const updateTeamUserRole = createBodyAction('update_team_user_role', 'Update Team User Role', 'Update a team user role by user ID and role ID.', 'PUT', () => '/users/updateTeamUserRole', { userId: Property.Number({ displayName: 'User ID', required: true }), roleId: Property.Number({ displayName: 'Role ID', required: true }), additionalFields: additionalFieldsProp }, props => ({ userId: props.userId, roleId: props.roleId }))

const listTeamRoles = createGetAction('list_team_roles', 'List Team Roles', 'List team roles available for users.', {}, () => '/teamRoles')
const listWebhookActionTypes = createGetAction('list_webhook_action_types', 'List Webhook Action Types', 'List action type IDs usable when creating team webhooks.', {}, () => '/webhookActions')
const listWebhooks = createGetAction('list_webhooks', 'List Webhooks', 'List The Brief team webhooks.', {}, () => '/webhooks')
const createWebhook = createBodyAction('create_webhook', 'Create Webhook', 'Create a team webhook with selected action type IDs.', 'POST', () => '/webhooks', { name: Property.ShortText({ displayName: 'Name', required: true }), url: Property.ShortText({ displayName: 'Webhook URL', required: true }), actions: Property.Array({ displayName: 'Action Type IDs', required: true }), additionalFields: additionalFieldsProp }, props => ({ name: props.name, url: props.url, actions: numberList(props.actions, 'Action Type IDs') ?? [] }))
const updateWebhook = createBodyAction('update_webhook', 'Update Webhook', 'Update a team webhook name, URL, and action type IDs.', 'PUT', () => '/webhooks', { webhookId: Property.Number({ displayName: 'Webhook ID', required: true }), name: Property.ShortText({ displayName: 'Name', required: false }), url: Property.ShortText({ displayName: 'Webhook URL', required: false }), actions: Property.Array({ displayName: 'Action Type IDs', required: false }), additionalFields: additionalFieldsProp }, props => ({ webhookId: props.webhookId, name: props.name, url: props.url, actions: numberList(props.actions, 'Action Type IDs') }))
const deleteWebhook = createBodyAction('delete_webhook', 'Delete Webhook', 'Delete a team webhook. Confirmation must equal DELETE WEBHOOK followed by the webhook ID.', 'DELETE', () => '/webhooks', { webhookId: Property.Number({ displayName: 'Webhook ID', required: true }) }, props => ({ webhookId: props.webhookId }), { confirmation: props => `DELETE WEBHOOK ${props.webhookId}` })

const listAdNetworksForAdServing = createGetAction('list_ad_networks_for_ad_serving', 'List Ad Networks For Ad Serving', 'List ad networks that support ad serving tags.', {}, () => '/adnetworks/forAdserving')
const listAdNetworksForHtml = createGetAction('list_ad_networks_for_html', 'List Ad Networks For HTML', 'List ad networks that support HTML export settings.', {}, () => '/adnetworks/forHtml')
const enableAdTag = createBodyAction('enable_ad_tag', 'Enable Ad Tag', 'Enable ad serving for a design hash.', 'POST', props => `/adServing/${encodeURIComponent(String(props.designHash))}`, { designHash: Property.ShortText({ displayName: 'Design Hash', required: true }) }, () => ({}))
const disableAdTag = createBodyAction('disable_ad_tag', 'Disable Ad Tag', 'Disable ad serving for a design hash. Confirmation must equal DISABLE AD TAG followed by the design hash.', 'DELETE', props => `/adServing/${encodeURIComponent(String(props.designHash))}`, { designHash: Property.ShortText({ displayName: 'Design Hash', required: true }) }, () => ({}), { confirmation: props => `DISABLE AD TAG ${props.designHash}` })
const updateAdTagSettings = createBodyAction('update_ad_tag_settings', 'Update Ad Tag Settings', 'Update click-tag, target, responsive-scaling, and network settings for ad serving.', 'POST', props => `/adServing/${encodeURIComponent(String(props.designHash))}/update-settings`, { designHash: Property.ShortText({ displayName: 'Design Hash', required: true }), useAsClickTag: Property.Checkbox({ displayName: 'Use As Click Tag', required: false }), url: Property.ShortText({ displayName: 'URL', required: false }), target: Property.StaticDropdown({ displayName: 'Target', required: false, options: { options: [{ label: '_blank', value: '_blank' }, { label: '_top', value: '_top' }] } }), responsiveScaling: Property.Checkbox({ displayName: 'Responsive Scaling', required: false }), networkIds: Property.Array({ displayName: 'Network IDs', required: false }), additionalFields: additionalFieldsProp }, props => ({ useAsClickTag: props.useAsClickTag, url: props.url, target: props.target, responsiveScaling: props.responsiveScaling, networkIds: numberList(props.networkIds, 'Network IDs') }))
const generateAdTagCode = createGetAction('generate_ad_tag_code', 'Generate Ad Tag Code', 'Generate HTML embed code for a design ad tag.', { designHash: Property.ShortText({ displayName: 'Design Hash', required: true }) }, props => `/adServing/${encodeURIComponent(String(props.designHash))}/generate-code`)
const generateAdTagFile = createBodyAction('generate_ad_tag_file', 'Generate Ad Tag File', 'Generate a temporary XLSX or CSV file URL containing ad tag data.', 'POST', props => `/adServing/${encodeURIComponent(String(props.designHash))}/generate-file`, { designHash: Property.ShortText({ displayName: 'Design Hash', required: true }), format: Property.StaticDropdown({ displayName: 'Format', required: true, options: { options: [{ label: 'XLSX', value: 'XLSX' }, { label: 'CSV', value: 'CSV' }] } }) }, () => ({}), { query: props => ({ format: props.format }) })
const getAdServingReport = createBodyAction('get_ad_serving_report', 'Get Ad Serving Report', 'Generate an ad-serving analytics report with optional project and network filters.', 'POST', () => '/adServing/report', { from: Property.ShortText({ displayName: 'From Date', description: 'YYYY-MM-DD.', required: true }), to: Property.ShortText({ displayName: 'To Date', description: 'YYYY-MM-DD.', required: true }), breakdowns: Property.Array({ displayName: 'Breakdowns', description: 'project, design, network, design_size, feed_variation, date_daily, or date_monthly.', required: false }), projects: Property.Array({ displayName: 'Project IDs', required: false }), networks: Property.Array({ displayName: 'Network IDs', required: false }), additionalFields: additionalFieldsProp }, props => ({ from: props.from, to: props.to, breakdowns: stringList(props.breakdowns, 'Breakdowns'), projects: numberList(props.projects, 'Project IDs'), networks: numberList(props.networks, 'Network IDs') }))

const listDesignVersions = createGetAction('list_design_versions', 'List Design Versions', 'List saved versions for a design.', { hash: Property.ShortText({ displayName: 'Design Hash', required: true }) }, () => '/designVersion', props => ({ hash: props.hash }))
const createDesignVersion = createBodyAction('create_design_version', 'Create Design Version', 'Create a named version for a design.', 'POST', () => '/designVersion', { hash: Property.ShortText({ displayName: 'Design Hash', required: true }), versionName: Property.ShortText({ displayName: 'Version Name', required: true }), additionalFields: additionalFieldsProp }, props => ({ hash: props.hash, versionName: props.versionName }))
const updateDesignVersion = createBodyAction('update_design_version', 'Update Design Version', 'Rename a saved design version.', 'PUT', () => '/designVersion', { hash: Property.ShortText({ displayName: 'Design Hash', required: true }), versionId: Property.ShortText({ displayName: 'Version ID', required: true }), versionName: Property.ShortText({ displayName: 'Version Name', required: true }), additionalFields: additionalFieldsProp }, props => ({ hash: props.hash, versionId: props.versionId, versionName: props.versionName }))
const restoreDesignVersion = createBodyAction('restore_design_version', 'Restore Design Version', 'Restore a saved design version. Confirmation must equal RESTORE VERSION followed by the version ID.', 'POST', () => '/designVersion/restore', { hash: Property.ShortText({ displayName: 'Design Hash', required: true }), versionId: Property.ShortText({ displayName: 'Version ID', required: true }), additionalFields: additionalFieldsProp }, props => ({ hash: props.hash, versionId: props.versionId }), { confirmation: props => `RESTORE VERSION ${props.versionId}` })

const getSubscriptionInfo = createGetAction('get_subscription_info', 'Get Subscription Info', 'Get credit balances, plan information, and subscription addons for a team.', { teamId: Property.Number({ displayName: 'Team ID', required: true }) }, () => '/credits/subscription-info', props => ({ teamId: props.teamId }))
const getTeamConsumptionReport = createGetAction('get_team_consumption_report', 'Get Team Consumption Report', 'Get team credit consumption by user and feature over a date range.', { teamId: Property.Number({ displayName: 'Team ID', required: true }), startDate: Property.ShortText({ displayName: 'Start Date', description: 'ISO 8601 timestamp.', required: true }), endDate: Property.ShortText({ displayName: 'End Date', description: 'ISO 8601 timestamp.', required: true }), userIds: Property.Array({ displayName: 'User IDs', required: false }), creditOperationIds: Property.Array({ displayName: 'Credit Operation IDs', required: false }), additionalQueryParams: advancedQueryProp }, () => '/credits/team-consumption-report', props => ({ teamId: props.teamId, startDate: props.startDate, endDate: props.endDate, userIds: stringList(props.userIds, 'User IDs')?.join(','), creditOperationIds: stringList(props.creditOperationIds, 'Credit Operation IDs')?.join(',') }))
const listCreditOperations = createGetAction('list_credit_operations', 'List Credit Operations', 'List available credit operations and their costs.', {}, () => '/credits/operations')

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call another The Brief REST API endpoint under https://api.thebrief.ai/v1.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, options: { options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /projects or /brandkits/templates.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = props.method as TheBriefMethod
    return theBriefRequest(context.auth, String(props.path), { method, query: jsonObject(props.query, 'Query Params'), body: method === 'GET' ? undefined : jsonObject(props.body, 'Body') })
  },
})

function statusTrigger(name: string, displayName: string, idProp: string, idLabel: string, path: (id: string) => string, targetStatuses?: string[]) {
  return createTrigger({
    name,
    displayName,
    description: targetStatuses?.length ? `Triggers when the ${idLabel.toLowerCase()} reaches ${targetStatuses.join(' or ')}.` : `Triggers when the ${idLabel.toLowerCase()} status changes.`,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { [idProp]: Property.ShortText({ displayName: idLabel, required: true }) },
    sampleData: { response: { id: 'example-id', status: targetStatuses?.[0] ?? 'complete' } },
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const id = String(props[idProp])
      await context.store.put(`${name}:${id}`, statusOf(await theBriefRequest(context.auth, path(id))))
    },
    async onDisable(context) {
      const props = context.propsValue as JsonRecord
      await context.store.delete(`${name}:${props[idProp]}`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const id = String(props[idProp])
      const result = await theBriefRequest(context.auth, path(id))
      const status = statusOf(result)
      const key = `${name}:${id}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, status)
      if (!previous || previous === status) return []
      if (targetStatuses?.length && !targetStatuses.includes(status)) return []
      return [result]
    },
  })
}

function newNodesTrigger(name: string, displayName: string, description: string, path: string, extraProps: InputPropertyMap, queryKeys: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { ...extraProps, limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }) },
    sampleData: { id: 'example-id', name: 'Example' },
    async onEnable(context) {
      const props = context.propsValue as JsonRecord
      const result = await theBriefRequest(context.auth, path, { query: cleanObject({ orderBy: 'CREATED_AT', orderDirection: 'DESC', ...listQuery(props, queryKeys) }) })
      await context.store.put(`${name}:seen`, nodesOf(result).map(itemKey))
    },
    async onDisable(context) {
      await context.store.delete(`${name}:seen`)
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const result = await theBriefRequest(context.auth, path, { query: cleanObject({ orderBy: 'CREATED_AT', orderDirection: 'DESC', ...listQuery(props, queryKeys) }) })
      const items = nodesOf(result)
      const previous = new Set((await context.store.get(`${name}:seen`) as string[] | null) ?? [])
      await context.store.put(`${name}:seen`, items.map(itemKey))
      return items.filter(item => !previous.has(itemKey(item)))
    },
  })
}

function newArrayTrigger(name: string, displayName: string, description: string, path: string) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {},
    sampleData: { id: 'example-id', name: 'Example' },
    async onEnable(context) {
      const result = await theBriefRequest(context.auth, path)
      await context.store.put(`${name}:seen`, arrayResponseOf(result).map(itemKey))
    },
    async onDisable(context) {
      await context.store.delete(`${name}:seen`)
    },
    async run(context) {
      const result = await theBriefRequest(context.auth, path)
      const items = arrayResponseOf(result)
      const previous = new Set((await context.store.get(`${name}:seen`) as string[] | null) ?? [])
      await context.store.put(`${name}:seen`, items.map(itemKey))
      return items.filter(item => !previous.has(itemKey(item)))
    },
  })
}

const exportStatusChanged = statusTrigger('export_status_changed', 'Export Status Changed', 'exportId', 'Export ID', id => `/export/${encodeURIComponent(id)}`)
const exportCompleted = statusTrigger('export_completed', 'Export Completed', 'exportId', 'Export ID', id => `/export/${encodeURIComponent(id)}`, ['complete', 'completed', 'success', 'succeeded'])
const exportFailed = statusTrigger('export_failed', 'Export Failed', 'exportId', 'Export ID', id => `/export/${encodeURIComponent(id)}`, ['failed', 'error'])
const creativeStatusChanged = statusTrigger('creative_status_changed', 'Creative Status Changed', 'creativeId', 'Creative ID', id => `/creative/${encodeURIComponent(id)}`)
const creativeCompleted = statusTrigger('creative_completed', 'Creative Completed', 'creativeId', 'Creative ID', id => `/creative/${encodeURIComponent(id)}`, ['complete', 'completed', 'success', 'succeeded'])
const creativeFailed = statusTrigger('creative_failed', 'Creative Failed', 'creativeId', 'Creative ID', id => `/creative/${encodeURIComponent(id)}`, ['failed', 'error'])
const newDesign = newNodesTrigger('new_design', 'New Design', 'Triggers when a new design appears in the first page of the design list.', '/designs', { projectId: Property.Number({ displayName: 'Project ID', required: false }), folderId: Property.Number({ displayName: 'Folder ID', required: false }), apiGenerated: Property.Checkbox({ displayName: 'API Generated Only', required: false }) }, ['projectId', 'folderId', 'apiGenerated', 'limit'])
const newTemplate = newNodesTrigger('new_template', 'New Template', 'Triggers when a new template appears in the first page of the template list.', '/templates', { projectId: Property.Number({ displayName: 'Project ID', required: false }), folderId: Property.Number({ displayName: 'Folder ID', required: false }), apiGenerated: Property.Checkbox({ displayName: 'API Generated Only', required: false }), onlyTemplates: Property.Checkbox({ displayName: 'Only Templates', required: false }) }, ['projectId', 'folderId', 'apiGenerated', 'onlyTemplates', 'limit'])
const newBrandTemplate = newNodesTrigger('new_brand_template', 'New Brand Template', 'Triggers when a new brand template appears in the first page of the brand-template list.', '/brandkits/templates', { brandkitId: Property.Number({ displayName: 'Brand Kit ID', required: false }), folderId: Property.Number({ displayName: 'Folder ID', required: false }), apiGenerated: Property.Checkbox({ displayName: 'API Generated Only', required: false }) }, ['brandkitId', 'folderId', 'apiGenerated', 'limit'])
const newProject = newNodesTrigger('new_project', 'New Project', 'Triggers when a new project appears in the first page of the project list.', '/projects', {}, ['limit'])
const newTeamUser = newNodesTrigger('new_team_user', 'New Team User', 'Triggers when a new team user appears in the first page of the users list.', '/users', {}, ['limit'])
const newWebhook = newArrayTrigger('new_webhook', 'New Webhook', 'Triggers when a new team webhook appears in the webhook list.', '/webhooks')

export const theBrief = createPiece({
  displayName: 'The Brief',
  description: 'Automate The Brief creative exports, brand kits, projects, templates, users, webhooks, ad serving, and credit usage.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/the-brief.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: theBriefAuth,
  actions: [
    createExportWithChanges, createExport, getExport, getCreative, listTemplates, listDesigns, deleteTemplate, listTemplateElements, listTemplateSizes, listTemplateFontVariants, listDesignFonts, getShareLink, generateShareLink,
    listProjects, createProject, updateProject, deleteProject, listProjectUsers, addProjectUser, removeProjectUser, listFolders, createFolder, updateFolder, deleteFolder, moveDesignToFolder,
    listBrandKits, createBrandKit, updateBrandKit, deleteBrandKit, listBrandKitAssets, uploadBrandKitAssets, uploadBrandKitLogos, listBrandKitFonts, uploadBrandKitFont, deleteBrandKitFont,
    logoFolderActions.list, logoFolderActions.create, logoFolderActions.rename, logoFolderActions.delete, assetFolderActions.list, assetFolderActions.create, assetFolderActions.rename, assetFolderActions.delete, listBrandKitMediaFolders,
    listBrandKitColorPalettes, createBrandKitColorPalette, updateBrandKitColorPalette, deleteBrandKitColorPalette, listBrandTemplates, templateFolderActions.list, templateFolderActions.create, templateFolderActions.rename, templateFolderActions.delete,
    listUsers, createUser, deleteUser, updateTeamUserRole, listTeamRoles, listWebhookActionTypes, listWebhooks, createWebhook, updateWebhook, deleteWebhook, listAdNetworksForAdServing, listAdNetworksForHtml,
    enableAdTag, disableAdTag, updateAdTagSettings, generateAdTagCode, generateAdTagFile, getAdServingReport, listDesignVersions, createDesignVersion, updateDesignVersion, restoreDesignVersion,
    getSubscriptionInfo, getTeamConsumptionReport, listCreditOperations, customApiCall,
  ],
  triggers: [exportStatusChanged, exportCompleted, exportFailed, creativeStatusChanged, creativeCompleted, creativeFailed, newDesign, newTemplate, newBrandTemplate, newProject, newTeamUser, newWebhook],
})
