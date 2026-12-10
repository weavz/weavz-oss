import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type CloudinaryAuth = { cloudName: string; apiKey: string; apiSecret: string; apiHost?: string }
type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  const body: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    body[key] = value
  }
  return body
}

function jsonValue(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  return value
}

function jsonObject(value: unknown, label: string): JsonObject {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return {}
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed as JsonObject
}

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('[')) {
      const parsed = jsonValue(trimmed, label)
      if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array or comma-separated string.`)
      return parsed.map(item => String(item).trim()).filter(Boolean)
    }
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function requiredString(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return text
}

function authHeader(auth: CloudinaryAuth): string {
  return `Basic ${btoa(`${auth.apiKey}:${auth.apiSecret}`)}`
}

function apiOrigin(auth: CloudinaryAuth): string {
  const host = String(auth.apiHost ?? 'api.cloudinary.com').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')
  return `https://${host || 'api.cloudinary.com'}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function appendQuery(path: string, queryParams?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path
}

function appendFormValue(body: URLSearchParams, key: string, value: unknown) {
  if (!hasValue(value)) return
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasValue(item)) body.append(`${key}[]`, String(item))
    }
    return
  }
  if (typeof value === 'object') {
    body.set(key, JSON.stringify(value))
    return
  }
  body.set(key, String(value))
}

function formBody(values: JsonObject): URLSearchParams {
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) appendFormValue(body, key, value)
  return body
}

function pipePairs(value: unknown, label: string): string | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'string') return value
  const object = jsonObject(value, label)
  return Object.entries(object)
    .filter(([, fieldValue]) => hasValue(fieldValue))
    .map(([key, fieldValue]) => `${key}=${Array.isArray(fieldValue) || typeof fieldValue === 'object' ? JSON.stringify(fieldValue) : String(fieldValue)}`)
    .join('|')
}

async function readResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function adminRequest(auth: CloudinaryAuth, path: string, method = 'GET', body?: JsonObject, queryParams?: JsonObject) {
  const headers: Record<string, string> = {
    Authorization: authHeader(auth),
    Accept: 'application/json',
  }
  let requestBody: BodyInit | undefined
  if (body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    requestBody = JSON.stringify(body)
  }
  const response = await fetch(`${apiOrigin(auth)}/v1_1/${encodeURIComponent(auth.cloudName)}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(requestBody !== undefined ? { body: requestBody } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Cloudinary API error (${response.status}): ${payload?.error?.message ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

async function uploadRequest(auth: CloudinaryAuth, resourceType: string, path: string, body: URLSearchParams) {
  body.set('api_key', auth.apiKey)
  const response = await fetch(`${apiOrigin(auth)}/v1_1/${encodeURIComponent(auth.cloudName)}/${encodeSegment(resourceType)}${path}`, {
    method: 'POST',
    headers: {
      Authorization: authHeader(auth),
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Cloudinary Upload API error (${response.status}): ${payload?.error?.message ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

async function imageGenerationRequest(auth: CloudinaryAuth, path: string, method = 'GET', body?: JsonObject) {
  const headers: Record<string, string> = {
    Authorization: authHeader(auth),
    Accept: 'application/json',
  }
  let requestBody: BodyInit | undefined
  if (body !== undefined && method !== 'GET') {
    headers['Content-Type'] = 'application/json'
    requestBody = JSON.stringify(body)
  }
  const response = await fetch(`${apiOrigin(auth)}/v2/generate/${encodeURIComponent(auth.cloudName)}${path}`, {
    method,
    headers,
    ...(requestBody !== undefined ? { body: requestBody } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Cloudinary Image Generation API error (${response.status}): ${payload?.error?.message ?? payload?.body ?? JSON.stringify(payload)}`)
  return payload
}

function resourceTypeProp(required = false) {
  return Property.StaticDropdown({
    displayName: 'Resource Type',
    required,
    defaultValue: 'image',
    options: {
      options: [
        { label: 'Image', value: 'image' },
        { label: 'Video', value: 'video' },
        { label: 'Raw', value: 'raw' },
      ],
    },
  })
}

const deliveryTypeProp = Property.StaticDropdown({
  displayName: 'Delivery Type',
  required: false,
  defaultValue: 'upload',
  options: {
    options: [
      { label: 'Upload', value: 'upload' },
      { label: 'Private', value: 'private' },
      { label: 'Authenticated', value: 'authenticated' },
      { label: 'Fetch', value: 'fetch' },
    ],
  },
})

const listResourcesAction = createAction({
  name: 'list_resources',
  displayName: 'List Resources',
  description: 'List Cloudinary assets with pagination. Keep metadata opt-in because media metadata can include sensitive content details.',
  requireAuth: true,
  props: {
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 30 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
    prefix: Property.ShortText({ displayName: 'Public ID Prefix', required: false }),
    tags: Property.Checkbox({ displayName: 'Include Tags', required: false, defaultValue: false }),
    context: Property.Checkbox({ displayName: 'Include Context Metadata', required: false, defaultValue: false }),
    metadata: Property.Checkbox({ displayName: 'Include Structured Metadata', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      resourceType?: string; type?: string; maxResults?: number; nextCursor?: string; prefix?: string; tags?: boolean; context?: boolean; metadata?: boolean
    }
    const auth = context.auth as unknown as CloudinaryAuth
    return adminRequest(auth, `/resources/${props.resourceType ?? 'image'}/${props.type ?? 'upload'}`, 'GET', undefined, {
      max_results: props.maxResults ?? 30,
      next_cursor: props.nextCursor,
      prefix: props.prefix,
      tags: props.tags ? true : undefined,
      context: props.context ? true : undefined,
      metadata: props.metadata ? true : undefined,
    })
  },
})

const searchResourcesAction = createAction({
  name: 'search_resources',
  displayName: 'Search Resources',
  description: 'Search Cloudinary assets using Cloudinary search expressions. Use explicit metadata toggles for sensitive fields.',
  requireAuth: true,
  props: {
    expression: Property.LongText({ displayName: 'Search Expression', description: 'Cloudinary search expression, for example resource_type:image AND tags=hero.', required: true }),
    sortBy: Property.Json({ displayName: 'Sort By', description: 'Optional sort_by array accepted by the Cloudinary Admin search API.', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 30 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
    withField: Property.Array({ displayName: 'Fields To Include', description: 'Optional fields such as context, tags, metadata, image_metadata, or derived.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { expression: string; sortBy?: unknown; maxResults?: number; nextCursor?: string; withField?: string[] }
    const auth = context.auth as unknown as CloudinaryAuth
    return adminRequest(auth, '/resources/search', 'POST', cleanObject({
      expression: props.expression,
      sort_by: props.sortBy,
      max_results: props.maxResults ?? 30,
      next_cursor: props.nextCursor,
      with_field: props.withField,
    }))
  },
})

const getResourceAction = createAction({
  name: 'get_resource',
  displayName: 'Get Resource',
  description: 'Get details for a specific Cloudinary asset by public ID.',
  requireAuth: true,
  props: {
    publicId: Property.ShortText({ displayName: 'Public ID', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    derived: Property.Checkbox({ displayName: 'Include Derived Assets', required: false, defaultValue: false }),
    context: Property.Checkbox({ displayName: 'Include Context Metadata', required: false, defaultValue: false }),
    metadata: Property.Checkbox({ displayName: 'Include Structured Metadata', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { publicId: string; resourceType?: string; type?: string; derived?: boolean; context?: boolean; metadata?: boolean }
    const auth = context.auth as unknown as CloudinaryAuth
    return adminRequest(auth, `/resources/${props.resourceType ?? 'image'}/${props.type ?? 'upload'}/${encodeSegment(props.publicId)}`, 'GET', undefined, {
      derived: props.derived ? true : undefined,
      context: props.context ? true : undefined,
      metadata: props.metadata ? true : undefined,
    })
  },
})

const uploadResourceAction = createAction({
  name: 'upload_resource',
  displayName: 'Upload Resource',
  description: 'Upload or import an image, video, or raw asset from a remote URL or data URI.',
  requireAuth: true,
  props: {
    file: Property.LongText({ displayName: 'File URL Or Data URI', description: 'Remote URL, allowlisted storage URL, or data URI. Avoid sending sensitive media unless the workspace is approved for it.', required: true }),
    resourceType: resourceTypeProp(false),
    publicId: Property.ShortText({ displayName: 'Public ID', required: false }),
    folder: Property.ShortText({ displayName: 'Folder', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV', required: false }),
    context: Property.ShortText({ displayName: 'Context Metadata', description: 'Pipe-separated key=value pairs such as alt=Hero|caption=Launch.', required: false }),
    overwrite: Property.Checkbox({ displayName: 'Overwrite Existing Public ID', required: false, defaultValue: false }),
    eager: Property.ShortText({ displayName: 'Eager Transformations', description: 'Pipe-separated Cloudinary transformation strings.', required: false }),
    eagerAsync: Property.Checkbox({ displayName: 'Eager Async', required: false, defaultValue: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', description: 'Optional Cloudinary notification URL for asynchronous processing.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const auth = context.auth as unknown as CloudinaryAuth
    const body = new URLSearchParams()
    for (const [key, value] of Object.entries({
      file: props.file,
      public_id: props.publicId,
      folder: props.folder,
      tags: props.tags,
      context: props.context,
      overwrite: props.overwrite,
      eager: props.eager,
      eager_async: props.eagerAsync,
      notification_url: props.notificationUrl,
    })) {
      if (hasValue(value)) body.set(key, String(value))
    }
    return uploadRequest(auth, String(props.resourceType ?? 'image'), '/upload', body)
  },
})

const updateResourceMetadataAction = createAction({
  name: 'update_resource_metadata',
  displayName: 'Update Resource Metadata',
  description: 'Update tags, context, moderation status, or structured metadata for one Cloudinary asset.',
  requireAuth: true,
  props: {
    publicId: Property.ShortText({ displayName: 'Public ID', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    tags: Property.Array({ displayName: 'Tags', required: false }),
    context: Property.Json({ displayName: 'Context Metadata', description: 'Object of context metadata fields.', required: false }),
    metadata: Property.Json({ displayName: 'Structured Metadata', description: 'Object of structured metadata fields.', required: false }),
    moderationStatus: Property.StaticDropdown({
      displayName: 'Moderation Status',
      required: false,
      options: { options: [
        { label: 'Approved', value: 'approved' },
        { label: 'Rejected', value: 'rejected' },
      ] },
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      publicId: string; resourceType?: string; type?: string; tags?: string[]; context?: JsonObject; metadata?: JsonObject; moderationStatus?: string
    }
    const auth = context.auth as unknown as CloudinaryAuth
    return adminRequest(auth, `/resources/${props.resourceType ?? 'image'}/${props.type ?? 'upload'}/${encodeSegment(props.publicId)}`, 'POST', cleanObject({
      tags: props.tags,
      context: props.context,
      metadata: props.metadata,
      moderation_status: props.moderationStatus,
    }))
  },
})

const createTransformationAction = createAction({
  name: 'create_transformation',
  displayName: 'Create Named Transformation',
  description: 'Create or update a named transformation used for derived renditions.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Transformation Name', required: true }),
    transformation: Property.Json({ displayName: 'Transformation Definition', description: 'Cloudinary transformation object or array.', required: true }),
    allowedForStrict: Property.Checkbox({ displayName: 'Allowed For Strict Transformations', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { name: string; transformation: unknown; allowedForStrict?: boolean }
    const auth = context.auth as unknown as CloudinaryAuth
    return adminRequest(auth, `/transformations/${encodeSegment(props.name)}`, 'PUT', cleanObject({
      transformation: props.transformation,
      allowed_for_strict: props.allowedForStrict,
    }))
  },
})

const generateDerivedResourceAction = createAction({
  name: 'generate_derived_resource',
  displayName: 'Generate Derived Resource',
  description: 'Apply eager transformations to an existing asset and return generated rendition details.',
  requireAuth: true,
  props: {
    publicId: Property.ShortText({ displayName: 'Public ID', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    eager: Property.ShortText({ displayName: 'Eager Transformations', description: 'Pipe-separated Cloudinary transformation strings.', required: true }),
    eagerAsync: Property.Checkbox({ displayName: 'Eager Async', required: false, defaultValue: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { publicId: string; resourceType?: string; type?: string; eager: string; eagerAsync?: boolean; notificationUrl?: string }
    const auth = context.auth as unknown as CloudinaryAuth
    const body = new URLSearchParams()
    body.set('public_id', props.publicId)
    body.set('type', props.type ?? 'upload')
    body.set('eager', props.eager)
    if (hasValue(props.eagerAsync)) body.set('eager_async', String(props.eagerAsync))
    if (props.notificationUrl) body.set('notification_url', props.notificationUrl)
    return uploadRequest(auth, props.resourceType ?? 'image', '/explicit', body)
  },
})

const deleteResourceAction = createAction({
  name: 'delete_resource',
  displayName: 'Delete Resource',
  description: 'Delete one Cloudinary asset by exact public ID. Requires a matching confirmation value.',
  requireAuth: true,
  props: {
    publicId: Property.ShortText({ displayName: 'Public ID', required: true }),
    confirmPublicId: Property.ShortText({ displayName: 'Confirm Public ID', description: 'Must exactly match Public ID.', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    invalidate: Property.Checkbox({ displayName: 'Invalidate CDN Cache', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { publicId: string; confirmPublicId: string; resourceType?: string; type?: string; invalidate?: boolean }
    if (props.confirmPublicId !== props.publicId) throw new Error('Confirm Public ID must exactly match Public ID.')
    const auth = context.auth as unknown as CloudinaryAuth
    const body = new URLSearchParams()
    body.set('public_id', props.publicId)
    body.set('type', props.type ?? 'upload')
    if (props.invalidate) body.set('invalidate', 'true')
    return uploadRequest(auth, props.resourceType ?? 'image', '/destroy', body)
  },
})

const renameResourceAction = createAction({
  name: 'rename_resource',
  displayName: 'Rename Resource',
  description: 'Rename or move one Cloudinary asset by public ID.',
  requireAuth: true,
  props: {
    fromPublicId: Property.ShortText({ displayName: 'From Public ID', required: true }),
    toPublicId: Property.ShortText({ displayName: 'To Public ID', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    overwrite: Property.Checkbox({ displayName: 'Overwrite Destination', required: false, defaultValue: false }),
    invalidate: Property.Checkbox({ displayName: 'Invalidate CDN Cache', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return uploadRequest(context.auth as unknown as CloudinaryAuth, String(props.resourceType ?? 'image'), '/rename', formBody({
      from_public_id: props.fromPublicId,
      to_public_id: props.toPublicId,
      type: props.type ?? 'upload',
      overwrite: props.overwrite,
      invalidate: props.invalidate,
    }))
  },
})

const restoreResourcesAction = createAction({
  name: 'restore_resources',
  displayName: 'Restore Resources',
  description: 'Restore deleted Cloudinary resources from backups by public ID.',
  requireAuth: true,
  props: {
    publicIds: Property.LongText({ displayName: 'Public IDs', description: 'Comma-separated or JSON array.', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    versions: Property.LongText({ displayName: 'Versions', description: 'Optional comma-separated or JSON array of backup versions.', required: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/resources/${props.resourceType ?? 'image'}/${props.type ?? 'upload'}/restore`, 'POST', cleanObject({
      public_ids: stringList(props.publicIds, 'Public IDs'),
      versions: stringList(props.versions, 'Versions'),
      notification_url: props.notificationUrl,
    }))
  },
})

const deleteResourcesAction = createAction({
  name: 'delete_resources',
  displayName: 'Delete Resources',
  description: 'Delete multiple Cloudinary resources by public ID or asset ID. Requires exact confirmation.',
  requireAuth: true,
  props: {
    publicIds: Property.LongText({ displayName: 'Public IDs', description: 'Comma-separated or JSON array.', required: false }),
    assetIds: Property.LongText({ displayName: 'Asset IDs', description: 'Comma-separated or JSON array.', required: false }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    invalidate: Property.Checkbox({ displayName: 'Invalidate CDN Cache', required: false, defaultValue: false }),
    keepOriginal: Property.Checkbox({ displayName: 'Keep Original', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting resources.')
    const publicIds = stringList(props.publicIds, 'Public IDs')
    const assetIds = stringList(props.assetIds, 'Asset IDs')
    if (publicIds.length === 0 && assetIds.length === 0) throw new Error('Provide at least one Public ID or Asset ID.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/resources/${props.resourceType ?? 'image'}/${props.type ?? 'upload'}`, 'DELETE', cleanObject({
      public_ids: publicIds,
      asset_ids: assetIds,
      invalidate: props.invalidate,
      keep_original: props.keepOriginal,
    }))
  },
})

const deleteResourcesByPrefixAction = createAction({
  name: 'delete_resources_by_prefix',
  displayName: 'Delete Resources By Prefix',
  description: 'Delete Cloudinary resources whose public IDs start with a prefix.',
  requireAuth: true,
  props: {
    prefix: Property.ShortText({ displayName: 'Public ID Prefix', required: true }),
    confirmPrefix: Property.ShortText({ displayName: 'Confirm Prefix', description: 'Must exactly match Public ID Prefix.', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    invalidate: Property.Checkbox({ displayName: 'Invalidate CDN Cache', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmPrefix !== props.prefix) throw new Error('Confirm Prefix must exactly match Public ID Prefix.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/resources/${props.resourceType ?? 'image'}/${props.type ?? 'upload'}`, 'DELETE', cleanObject({
      prefix: props.prefix,
      invalidate: props.invalidate,
    }))
  },
})

const deleteResourcesByTagAction = createAction({
  name: 'delete_resources_by_tag',
  displayName: 'Delete Resources By Tag',
  description: 'Delete Cloudinary resources assigned to a specific tag.',
  requireAuth: true,
  props: {
    tag: Property.ShortText({ displayName: 'Tag', required: true }),
    confirmTag: Property.ShortText({ displayName: 'Confirm Tag', description: 'Must exactly match Tag.', required: true }),
    resourceType: resourceTypeProp(false),
    invalidate: Property.Checkbox({ displayName: 'Invalidate CDN Cache', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmTag !== props.tag) throw new Error('Confirm Tag must exactly match Tag.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/resources/${props.resourceType ?? 'image'}/tags/${encodeSegment(String(props.tag))}`, 'DELETE', cleanObject({
      invalidate: props.invalidate,
    }))
  },
})

const deleteDerivedResourcesAction = createAction({
  name: 'delete_derived_resources',
  displayName: 'Delete Derived Resources',
  description: 'Delete derived Cloudinary resources by derived resource ID.',
  requireAuth: true,
  props: {
    derivedResourceIds: Property.LongText({ displayName: 'Derived Resource IDs', description: 'Comma-separated or JSON array.', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmDelete !== true) throw new Error('Confirm Delete must be checked before deleting derived resources.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/derived_resources', 'DELETE', {
      derived_resource_ids: stringList(props.derivedResourceIds, 'Derived Resource IDs'),
    })
  },
})

const manageResourceTagsAction = createAction({
  name: 'manage_resource_tags',
  displayName: 'Manage Resource Tags',
  description: 'Add, remove, replace, or remove all tags on one or more Cloudinary resources.',
  requireAuth: true,
  props: {
    command: Property.StaticDropdown({
      displayName: 'Command',
      required: true,
      options: { options: [
        { label: 'Add Tag', value: 'add' },
        { label: 'Remove Tag', value: 'remove' },
        { label: 'Replace Tags', value: 'replace' },
        { label: 'Remove All Tags', value: 'remove_all' },
      ] },
    }),
    tag: Property.ShortText({ displayName: 'Tag', description: 'Required for add/remove. For replace, use Tags CSV.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV', description: 'Used by replace.', required: false }),
    publicIds: Property.LongText({ displayName: 'Public IDs', description: 'Comma-separated or JSON array.', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return uploadRequest(context.auth as unknown as CloudinaryAuth, String(props.resourceType ?? 'image'), '/tags', formBody({
      command: props.command,
      tag: props.tag,
      tags: props.tags,
      public_ids: stringList(props.publicIds, 'Public IDs'),
      type: props.type ?? 'upload',
    }))
  },
})

const manageContextMetadataAction = createAction({
  name: 'manage_context_metadata',
  displayName: 'Manage Context Metadata',
  description: 'Add or remove contextual metadata on one or more Cloudinary resources.',
  requireAuth: true,
  props: {
    command: Property.StaticDropdown({
      displayName: 'Command',
      required: true,
      options: { options: [
        { label: 'Add Context', value: 'add' },
        { label: 'Remove All Context', value: 'remove_all' },
      ] },
    }),
    context: Property.Json({ displayName: 'Context Metadata', description: 'Object converted to Cloudinary key=value context pairs.', required: false }),
    publicIds: Property.LongText({ displayName: 'Public IDs', description: 'Comma-separated or JSON array.', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return uploadRequest(context.auth as unknown as CloudinaryAuth, String(props.resourceType ?? 'image'), '/context', formBody({
      command: props.command,
      context: pipePairs(props.context, 'Context Metadata'),
      public_ids: stringList(props.publicIds, 'Public IDs'),
      type: props.type ?? 'upload',
    }))
  },
})

const setStructuredMetadataAction = createAction({
  name: 'set_structured_metadata',
  displayName: 'Set Structured Metadata',
  description: 'Set structured metadata fields on one or more Cloudinary resources.',
  requireAuth: true,
  props: {
    metadata: Property.Json({ displayName: 'Structured Metadata', description: 'Object converted to Cloudinary key=value metadata pairs.', required: true }),
    publicIds: Property.LongText({ displayName: 'Public IDs', description: 'Comma-separated or JSON array.', required: true }),
    resourceType: resourceTypeProp(false),
    type: deliveryTypeProp,
    clearInvalid: Property.Checkbox({ displayName: 'Clear Invalid Metadata', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return uploadRequest(context.auth as unknown as CloudinaryAuth, String(props.resourceType ?? 'image'), '/metadata', formBody({
      metadata: pipePairs(props.metadata, 'Structured Metadata'),
      public_ids: stringList(props.publicIds, 'Public IDs'),
      type: props.type ?? 'upload',
      clear_invalid: props.clearInvalid,
    }))
  },
})

const listFoldersAction = createAction({
  name: 'list_folders',
  displayName: 'List Folders',
  description: 'List Cloudinary root folders or subfolders under a folder path.',
  requireAuth: true,
  props: {
    folder: Property.ShortText({ displayName: 'Folder Path', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = props.folder ? `/folders/${encodeSegment(String(props.folder))}` : '/folders'
    return adminRequest(context.auth as unknown as CloudinaryAuth, path, 'GET', undefined, {
      max_results: props.maxResults ?? 50,
      next_cursor: props.nextCursor,
    })
  },
})

const searchFoldersAction = createAction({
  name: 'search_folders',
  displayName: 'Search Folders',
  description: 'Search Cloudinary folders by expression with cursor pagination.',
  requireAuth: true,
  props: {
    expression: Property.LongText({ displayName: 'Search Expression', required: false }),
    sortBy: Property.Json({ displayName: 'Sort By', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/folders/search', 'GET', undefined, {
      expression: props.expression,
      sort_by: hasValue(props.sortBy) ? JSON.stringify(jsonValue(props.sortBy, 'Sort By')) : undefined,
      max_results: props.maxResults ?? 50,
      next_cursor: props.nextCursor,
    })
  },
})

const createFolderAction = createAction({
  name: 'create_folder',
  displayName: 'Create Folder',
  description: 'Create a Cloudinary asset folder.',
  requireAuth: true,
  props: {
    folder: Property.ShortText({ displayName: 'Folder Path', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/folders/${encodeSegment(requiredString(props.folder, 'Folder Path'))}`, 'POST')
  },
})

const updateFolderAction = createAction({
  name: 'update_folder',
  displayName: 'Update Folder',
  description: 'Rename or move a Cloudinary asset folder.',
  requireAuth: true,
  props: {
    folder: Property.ShortText({ displayName: 'Folder Path', required: true }),
    toFolder: Property.ShortText({ displayName: 'Destination Folder Path', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/folders/${encodeSegment(requiredString(props.folder, 'Folder Path'))}`, 'PUT', {
      to_folder: props.toFolder,
    })
  },
})

const deleteFolderAction = createAction({
  name: 'delete_folder',
  displayName: 'Delete Folder',
  description: 'Delete an empty Cloudinary asset folder. Requires exact confirmation.',
  requireAuth: true,
  props: {
    folder: Property.ShortText({ displayName: 'Folder Path', required: true }),
    confirmFolder: Property.ShortText({ displayName: 'Confirm Folder Path', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmFolder !== props.folder) throw new Error('Confirm Folder Path must exactly match Folder Path.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/folders/${encodeSegment(requiredString(props.folder, 'Folder Path'))}`, 'DELETE')
  },
})

const listUploadPresetsAction = createAction({
  name: 'list_upload_presets',
  displayName: 'List Upload Presets',
  description: 'List Cloudinary upload presets.',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/upload_presets', 'GET', undefined, {
      max_results: props.maxResults ?? 50,
      next_cursor: props.nextCursor,
    })
  },
})

const getUploadPresetAction = createAction({
  name: 'get_upload_preset',
  displayName: 'Get Upload Preset',
  description: 'Retrieve one Cloudinary upload preset.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Upload Preset Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/upload_presets/${encodeSegment(requiredString(props.name, 'Upload Preset Name'))}`)
  },
})

const createUploadPresetAction = createAction({
  name: 'create_upload_preset',
  displayName: 'Create Upload Preset',
  description: 'Create a Cloudinary upload preset from an official preset payload.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Upload Preset Name', required: false }),
    unsigned: Property.Checkbox({ displayName: 'Unsigned Preset', required: false, defaultValue: false }),
    folder: Property.ShortText({ displayName: 'Folder', required: false }),
    allowedFormats: Property.ShortText({ displayName: 'Allowed Formats CSV', required: false }),
    eager: Property.ShortText({ displayName: 'Eager Transformations', required: false }),
    body: Property.Json({ displayName: 'Additional Preset Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/upload_presets', 'POST', cleanObject({
      name: props.name,
      unsigned: props.unsigned,
      folder: props.folder,
      allowed_formats: props.allowedFormats,
      eager: props.eager,
      ...jsonObject(props.body, 'Additional Preset Fields'),
    }))
  },
})

const updateUploadPresetAction = createAction({
  name: 'update_upload_preset',
  displayName: 'Update Upload Preset',
  description: 'Update a Cloudinary upload preset.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Upload Preset Name', required: true }),
    body: Property.Json({ displayName: 'Preset Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/upload_presets/${encodeSegment(requiredString(props.name, 'Upload Preset Name'))}`, 'PUT', jsonObject(props.body, 'Preset Fields'))
  },
})

const deleteUploadPresetAction = createAction({
  name: 'delete_upload_preset',
  displayName: 'Delete Upload Preset',
  description: 'Delete a Cloudinary upload preset. Requires exact confirmation.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Upload Preset Name', required: true }),
    confirmName: Property.ShortText({ displayName: 'Confirm Upload Preset Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmName !== props.name) throw new Error('Confirm Upload Preset Name must exactly match Upload Preset Name.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/upload_presets/${encodeSegment(requiredString(props.name, 'Upload Preset Name'))}`, 'DELETE')
  },
})

const listMetadataFieldsAction = createAction({
  name: 'list_metadata_fields',
  displayName: 'List Metadata Fields',
  description: 'List Cloudinary structured metadata field definitions.',
  requireAuth: true,
  props: {},
  async run(context) {
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/metadata_fields')
  },
})

const getMetadataFieldAction = createAction({
  name: 'get_metadata_field',
  displayName: 'Get Metadata Field',
  description: 'Retrieve one Cloudinary structured metadata field definition.',
  requireAuth: true,
  props: {
    fieldExternalId: Property.ShortText({ displayName: 'Field External ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/metadata_fields/${encodeSegment(requiredString(props.fieldExternalId, 'Field External ID'))}`)
  },
})

const createMetadataFieldAction = createAction({
  name: 'create_metadata_field',
  displayName: 'Create Metadata Field',
  description: 'Create a Cloudinary structured metadata field definition.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Metadata Field Payload', required: true }),
  },
  async run(context) {
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/metadata_fields', 'POST', jsonObject((context.propsValue as JsonObject).body, 'Metadata Field Payload'))
  },
})

const updateMetadataFieldAction = createAction({
  name: 'update_metadata_field',
  displayName: 'Update Metadata Field',
  description: 'Update a Cloudinary structured metadata field definition.',
  requireAuth: true,
  props: {
    fieldExternalId: Property.ShortText({ displayName: 'Field External ID', required: true }),
    body: Property.Json({ displayName: 'Metadata Field Payload', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/metadata_fields/${encodeSegment(requiredString(props.fieldExternalId, 'Field External ID'))}`, 'PUT', jsonObject(props.body, 'Metadata Field Payload'))
  },
})

const deleteMetadataFieldAction = createAction({
  name: 'delete_metadata_field',
  displayName: 'Delete Metadata Field',
  description: 'Delete a Cloudinary structured metadata field definition. Requires exact confirmation.',
  requireAuth: true,
  props: {
    fieldExternalId: Property.ShortText({ displayName: 'Field External ID', required: true }),
    confirmFieldExternalId: Property.ShortText({ displayName: 'Confirm Field External ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmFieldExternalId !== props.fieldExternalId) throw new Error('Confirm Field External ID must exactly match Field External ID.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/metadata_fields/${encodeSegment(requiredString(props.fieldExternalId, 'Field External ID'))}`, 'DELETE')
  },
})

const searchMetadataDatasourceAction = createAction({
  name: 'search_metadata_datasource',
  displayName: 'Search Metadata Datasource',
  description: 'Search Cloudinary structured metadata datasource values.',
  requireAuth: true,
  props: {
    fieldExternalId: Property.ShortText({ displayName: 'Field External ID', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/metadata_fields/${encodeSegment(requiredString(props.fieldExternalId, 'Field External ID'))}/datasource/search`, 'POST', cleanObject({
      query: props.query,
      max_results: props.maxResults ?? 50,
      next_cursor: props.nextCursor,
    }))
  },
})

const listTransformationsAction = createAction({
  name: 'list_transformations',
  displayName: 'List Transformations',
  description: 'List named and used Cloudinary transformations.',
  requireAuth: true,
  props: {
    named: Property.Checkbox({ displayName: 'Named Only', required: false, defaultValue: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/transformations', 'GET', undefined, {
      named: props.named ? true : undefined,
      max_results: props.maxResults ?? 50,
      next_cursor: props.nextCursor,
    })
  },
})

const getTransformationAction = createAction({
  name: 'get_transformation',
  displayName: 'Get Transformation',
  description: 'Retrieve a Cloudinary transformation definition and usage details.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Transformation Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/transformations/${encodeSegment(requiredString(props.name, 'Transformation Name'))}`)
  },
})

const updateTransformationAction = createAction({
  name: 'update_transformation',
  displayName: 'Update Transformation',
  description: 'Update a Cloudinary named transformation.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Transformation Name', required: true }),
    transformation: Property.Json({ displayName: 'Transformation Definition', required: false }),
    allowedForStrict: Property.Checkbox({ displayName: 'Allowed For Strict Transformations', required: false }),
    unsafeUpdate: Property.Checkbox({ displayName: 'Unsafe Update', description: 'Allow updating transformations that are already used in derived assets.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/transformations/${encodeSegment(requiredString(props.name, 'Transformation Name'))}`, 'PUT', cleanObject({
      transformation: props.transformation,
      allowed_for_strict: props.allowedForStrict,
      unsafe_update: props.unsafeUpdate,
    }))
  },
})

const deleteTransformationAction = createAction({
  name: 'delete_transformation',
  displayName: 'Delete Transformation',
  description: 'Delete a Cloudinary named transformation. Requires exact confirmation.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Transformation Name', required: true }),
    confirmName: Property.ShortText({ displayName: 'Confirm Transformation Name', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmName !== props.name) throw new Error('Confirm Transformation Name must exactly match Transformation Name.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/transformations/${encodeSegment(requiredString(props.name, 'Transformation Name'))}`, 'DELETE')
  },
})

const generateArchiveAction = createAction({
  name: 'generate_archive',
  displayName: 'Generate Archive',
  description: 'Generate a Cloudinary ZIP archive from tags, public IDs, prefixes, or raw API options.',
  requireAuth: true,
  props: {
    mode: Property.StaticDropdown({
      displayName: 'Archive Mode',
      required: true,
      defaultValue: 'create',
      options: { options: [
        { label: 'Create ZIP', value: 'create' },
        { label: 'Download ZIP URL', value: 'download' },
      ] },
    }),
    targetFormat: Property.ShortText({ displayName: 'Target Format', required: false, defaultValue: 'zip' }),
    publicIds: Property.LongText({ displayName: 'Public IDs', description: 'Comma-separated or JSON array.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags CSV', required: false }),
    prefixes: Property.ShortText({ displayName: 'Prefixes CSV', required: false }),
    transformations: Property.Json({ displayName: 'Transformations', required: false }),
    options: Property.Json({ displayName: 'Additional Archive Options', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = props.mode === 'download' ? '/download_archive' : '/generate_archive'
    return uploadRequest(context.auth as unknown as CloudinaryAuth, 'image', path, formBody({
      target_format: props.targetFormat ?? 'zip',
      public_ids: stringList(props.publicIds, 'Public IDs'),
      tags: props.tags,
      prefixes: props.prefixes,
      transformations: props.transformations,
      ...jsonObject(props.options, 'Additional Archive Options'),
    }))
  },
})

const createTextImageAction = createAction({
  name: 'create_text_image',
  displayName: 'Create Text Image',
  description: 'Create an image from text using Cloudinary text generation endpoint.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    publicId: Property.ShortText({ displayName: 'Public ID', required: false }),
    fontFamily: Property.ShortText({ displayName: 'Font Family', required: false }),
    fontSize: Property.Number({ displayName: 'Font Size', required: false }),
    fontColor: Property.ShortText({ displayName: 'Font Color', required: false }),
    background: Property.ShortText({ displayName: 'Background', required: false }),
    transformation: Property.ShortText({ displayName: 'Transformation', required: false }),
    options: Property.Json({ displayName: 'Additional Text Options', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return uploadRequest(context.auth as unknown as CloudinaryAuth, 'image', '/text', formBody({
      text: props.text,
      public_id: props.publicId,
      font_family: props.fontFamily,
      font_size: props.fontSize,
      font_color: props.fontColor,
      background: props.background,
      transformation: props.transformation,
      ...jsonObject(props.options, 'Additional Text Options'),
    }))
  },
})

const generateImageAction = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Start a Cloudinary Image Generation text-to-image task using the official add-on API.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    publicId: Property.ShortText({ displayName: 'Public ID', description: 'Optional target public ID when supported by the add-on payload.', required: false }),
    assetFolder: Property.ShortText({ displayName: 'Asset Folder', required: false }),
    notificationUrl: Property.ShortText({ displayName: 'Notification URL', required: false }),
    body: Property.Json({ displayName: 'Additional Generation Fields', description: 'Additional current Image Generation API fields merged with the prompt.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return imageGenerationRequest(context.auth as unknown as CloudinaryAuth, '/text_to_image', 'POST', cleanObject({
      prompt: props.prompt,
      public_id: props.publicId,
      asset_folder: props.assetFolder,
      notification_url: props.notificationUrl,
      ...jsonObject(props.body, 'Additional Generation Fields'),
    }))
  },
})

const getImageGenerationTaskAction = createAction({
  name: 'get_image_generation_task',
  displayName: 'Get Image Generation Task',
  description: 'Retrieve the status/result of a Cloudinary Image Generation task.',
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return imageGenerationRequest(context.auth as unknown as CloudinaryAuth, `/tasks/${encodeSegment(requiredString(props.taskId, 'Task ID'))}`)
  },
})

const listNotificationTriggersAction = createAction({
  name: 'list_notification_triggers',
  displayName: 'List Notification Triggers',
  description: 'List Cloudinary notification triggers configured for the product environment.',
  requireAuth: true,
  props: {},
  async run(context) {
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/triggers')
  },
})

const createNotificationTriggerAction = createAction({
  name: 'create_notification_trigger',
  displayName: 'Create Notification Trigger',
  description: 'Create a Cloudinary notification trigger. Delivery verification is handled outside this action.',
  requireAuth: true,
  props: {
    uri: Property.LongText({ displayName: 'Notification URL', required: true }),
    eventType: Property.ShortText({ displayName: 'Event Type', required: true }),
    body: Property.Json({ displayName: 'Additional Trigger Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/triggers', 'POST', cleanObject({
      uri: props.uri,
      event_type: props.eventType,
      ...jsonObject(props.body, 'Additional Trigger Fields'),
    }))
  },
})

const updateNotificationTriggerAction = createAction({
  name: 'update_notification_trigger',
  displayName: 'Update Notification Trigger',
  description: 'Update a Cloudinary notification trigger.',
  requireAuth: true,
  props: {
    triggerId: Property.ShortText({ displayName: 'Trigger ID', required: true }),
    body: Property.Json({ displayName: 'Trigger Fields', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/triggers/${encodeSegment(requiredString(props.triggerId, 'Trigger ID'))}`, 'PUT', jsonObject(props.body, 'Trigger Fields'))
  },
})

const testNotificationTriggerAction = createAction({
  name: 'test_notification_trigger',
  displayName: 'Test Notification Trigger',
  description: 'Send a Cloudinary test notification for a configured trigger.',
  requireAuth: true,
  props: {
    triggerId: Property.ShortText({ displayName: 'Trigger ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/triggers/${encodeSegment(requiredString(props.triggerId, 'Trigger ID'))}/test`, 'POST')
  },
})

const deleteNotificationTriggerAction = createAction({
  name: 'delete_notification_trigger',
  displayName: 'Delete Notification Trigger',
  description: 'Delete a Cloudinary notification trigger. Requires exact confirmation.',
  requireAuth: true,
  props: {
    triggerId: Property.ShortText({ displayName: 'Trigger ID', required: true }),
    confirmTriggerId: Property.ShortText({ displayName: 'Confirm Trigger ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmTriggerId !== props.triggerId) throw new Error('Confirm Trigger ID must exactly match Trigger ID.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/triggers/${encodeSegment(requiredString(props.triggerId, 'Trigger ID'))}`, 'DELETE')
  },
})

const getUsageAction = createAction({
  name: 'get_usage',
  displayName: 'Get Usage',
  description: 'Retrieve Cloudinary account usage and quota information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/usage')
  },
})

const createLastAccessReportAction = createAction({
  name: 'create_last_access_report',
  displayName: 'Create Last Access Report',
  description: 'Create a Cloudinary asset last-access report.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Report Request Payload', required: false }),
  },
  async run(context) {
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/last_access_reports', 'POST', jsonObject((context.propsValue as JsonObject).body, 'Report Request Payload'))
  },
})

const listLastAccessReportsAction = createAction({
  name: 'list_last_access_reports',
  displayName: 'List Last Access Reports',
  description: 'List Cloudinary last-access reports.',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, '/last_access_reports', 'GET', undefined, {
      max_results: props.maxResults ?? 50,
      next_cursor: props.nextCursor,
    })
  },
})

const getLastAccessReportAction = createAction({
  name: 'get_last_access_report',
  displayName: 'Get Last Access Report',
  description: 'Retrieve one Cloudinary last-access report.',
  requireAuth: true,
  props: {
    reportId: Property.ShortText({ displayName: 'Report ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/last_access_reports/${encodeSegment(requiredString(props.reportId, 'Report ID'))}`)
  },
})

const listLastAccessReportResourcesAction = createAction({
  name: 'list_last_access_report_resources',
  displayName: 'List Last Access Report Resources',
  description: 'List resources in a Cloudinary last-access report.',
  requireAuth: true,
  props: {
    reportId: Property.ShortText({ displayName: 'Report ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 50 }),
    nextCursor: Property.ShortText({ displayName: 'Next Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return adminRequest(context.auth as unknown as CloudinaryAuth, `/last_access_reports/${encodeSegment(requiredString(props.reportId, 'Report ID'))}/resources`, 'GET', undefined, {
      max_results: props.maxResults ?? 50,
      next_cursor: props.nextCursor,
    })
  },
})

const customAdminApiCallAction = createAction({
  name: 'custom_admin_api_call',
  displayName: 'Custom Admin API Call',
  description: 'Run a bounded custom Cloudinary Admin API request under /v1_1/{cloud_name}.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Path beginning with /, for example /resources/image/upload.', required: true }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutating Request', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const method = String(props.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutating Request must be checked for non-GET custom Admin API calls.')
    const path = requiredString(props.path, 'Path')
    if (!path.startsWith('/')) throw new Error('Path must begin with /.')
    return adminRequest(context.auth as unknown as CloudinaryAuth, path, method, method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'), jsonObject(props.query, 'Query Params'))
  },
})

const customUploadApiCallAction = createAction({
  name: 'custom_upload_api_call',
  displayName: 'Custom Upload API Call',
  description: 'Run a bounded custom Cloudinary Upload API form request for the selected resource type.',
  requireAuth: true,
  props: {
    resourceType: resourceTypeProp(false),
    path: Property.ShortText({ displayName: 'Path', description: 'Upload API path such as /upload, /explicit, /tags, or /rename.', required: true }),
    form: Property.Json({ displayName: 'Form Fields', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Request', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (props.confirmMutation !== true) throw new Error('Confirm Request must be checked for custom Upload API calls.')
    const path = requiredString(props.path, 'Path')
    if (!path.startsWith('/')) throw new Error('Path must begin with /.')
    return uploadRequest(context.auth as unknown as CloudinaryAuth, String(props.resourceType ?? 'image'), path, formBody(jsonObject(props.form, 'Form Fields')))
  },
})

const resourceChangedTrigger = createTrigger({
  name: 'resource_changed',
  displayName: 'Resource Changed',
  description: 'Polls Cloudinary search results and emits assets whose updated_at value changed since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    expression: Property.LongText({ displayName: 'Search Expression', description: 'Cloudinary search expression to monitor.', required: false }),
    includeMetadata: Property.Checkbox({ displayName: 'Include Metadata', description: 'Includes tags/context/metadata in returned events.', required: false, defaultValue: false }),
  },
  sampleData: {
    public_id: 'samples/hero',
    resource_type: 'image',
    type: 'upload',
    updated_at: '2026-06-21T12:00:00Z',
    _dedupe_key: 'samples/hero:2026-06-21T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as { expression?: string; includeMetadata?: boolean }
    const lastPoll = (await context.store.get('lastPoll') as string) || new Date().toISOString()
    const now = new Date().toISOString()
    const expression = props.expression ? `(${props.expression}) AND updated_at>${lastPoll}` : `updated_at>${lastPoll}`
    const result = await adminRequest(context.auth as unknown as CloudinaryAuth, '/resources/search', 'POST', cleanObject({
      expression,
      sort_by: [{ updated_at: 'desc' }],
      max_results: 100,
      with_field: props.includeMetadata ? ['tags', 'context', 'metadata'] : undefined,
    })) as { resources?: Array<JsonObject> }
    await context.store.put('lastPoll', now)
    return (result.resources ?? []).map((resource) => ({
      ...resource,
      _dedupe_key: `${resource.public_id ?? resource.asset_id ?? 'asset'}:${resource.updated_at ?? now}`,
    }))
  },
})

const webhookInstructions = `## Setup Instructions

Use this trigger as the notification URL for Cloudinary asynchronous upload, eager transformation, moderation, or add-on callbacks.

Webhook URL: \`{{webhookUrl}}\`
`

const notificationReceivedTrigger = createTrigger({
  name: 'notification_received',
  displayName: 'Notification Received',
  description: 'Receives Cloudinary notification_url webhook payloads. This trigger returns parsed payloads and does not perform provider signature verification.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    instructions: Property.MarkDown({ value: webhookInstructions }),
  },
  sampleData: {
    notification_type: 'eager',
    public_id: 'samples/hero',
    resource_type: 'image',
    eager: [],
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    return [context.payload.body]
  },
})

const newResourceTrigger = createTrigger({
  name: 'new_resource',
  displayName: 'New Resource',
  description: 'Polls Cloudinary search results and emits assets created since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    expression: Property.LongText({ displayName: 'Search Expression', description: 'Optional Cloudinary search expression to combine with created_at polling.', required: false }),
    includeMetadata: Property.Checkbox({ displayName: 'Include Metadata', required: false, defaultValue: false }),
  },
  sampleData: {
    public_id: 'samples/new-hero',
    resource_type: 'image',
    type: 'upload',
    created_at: '2026-06-30T12:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('cloudinaryNewResourceLastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('cloudinaryNewResourceLastPoll')
  },
  async run(context) {
    const props = context.propsValue as { expression?: string; includeMetadata?: boolean }
    const lastPoll = (await context.store.get('cloudinaryNewResourceLastPoll') as string) || new Date().toISOString()
    const now = new Date().toISOString()
    const expression = props.expression ? `(${props.expression}) AND created_at>${lastPoll}` : `created_at>${lastPoll}`
    const result = await adminRequest(context.auth as unknown as CloudinaryAuth, '/resources/search', 'POST', cleanObject({
      expression,
      sort_by: [{ created_at: 'desc' }],
      max_results: 100,
      with_field: props.includeMetadata ? ['tags', 'context', 'metadata'] : undefined,
    })) as { resources?: Array<JsonObject> }
    await context.store.put('cloudinaryNewResourceLastPoll', now)
    return result.resources ?? []
  },
})

const newFolderTrigger = createTrigger({
  name: 'new_folder',
  displayName: 'New Folder',
  description: 'Polls Cloudinary folder search and emits folders first seen since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    expression: Property.LongText({ displayName: 'Folder Search Expression', required: false }),
  },
  sampleData: { path: 'campaigns/summer-2026', name: 'summer-2026', created_at: '2026-06-30T12:00:00Z' },
  async onEnable(context) {
    await context.store.put('cloudinaryFolderIds', '[]')
  },
  async onDisable(context) {
    await context.store.delete('cloudinaryFolderIds')
  },
  async run(context) {
    const props = context.propsValue as { expression?: string }
    const result = await adminRequest(context.auth as unknown as CloudinaryAuth, '/folders/search', 'GET', undefined, {
      expression: props.expression,
      max_results: 100,
    }) as { folders?: Array<JsonObject> }
    const seen = new Set(JSON.parse(((await context.store.get('cloudinaryFolderIds')) as string | null) ?? '[]') as string[])
    const fresh = (result.folders ?? []).filter(folder => {
      const id = String(folder.path ?? folder.external_id ?? folder.name ?? '')
      return id && !seen.has(id)
    })
    for (const folder of result.folders ?? []) {
      const id = String(folder.path ?? folder.external_id ?? folder.name ?? '')
      if (id) seen.add(id)
    }
    await context.store.put('cloudinaryFolderIds', JSON.stringify([...seen].slice(-2000)))
    return fresh
  },
})

const usageChangedTrigger = createTrigger({
  name: 'usage_changed',
  displayName: 'Usage Changed',
  description: 'Polls Cloudinary usage and emits an event when the usage snapshot changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { credits: { used: 1234, limit: 10000 }, storage: { usage: 123456789 } },
  async onEnable(context) {
    await context.store.put('cloudinaryUsageSnapshot', JSON.stringify(await adminRequest(context.auth as unknown as CloudinaryAuth, '/usage')))
  },
  async onDisable(context) {
    await context.store.delete('cloudinaryUsageSnapshot')
  },
  async run(context) {
    const current = await adminRequest(context.auth as unknown as CloudinaryAuth, '/usage')
    const previous = ((await context.store.get('cloudinaryUsageSnapshot')) as string | null) ?? ''
    const next = JSON.stringify(current)
    await context.store.put('cloudinaryUsageSnapshot', next)
    return previous && previous !== next ? [current] : []
  },
})

const imageGenerationTaskCompletedTrigger = createTrigger({
  name: 'image_generation_task_completed',
  displayName: 'Image Generation Task Completed',
  description: 'Polls a Cloudinary Image Generation task and emits when it reaches a completed status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    taskId: Property.ShortText({ displayName: 'Task ID', required: true }),
  },
  sampleData: {
    id: 'task_123',
    status: 'completed',
    asset: { public_id: 'generated/campaign-hero' },
  },
  async onEnable(context) {
    await context.store.put('cloudinaryImageGenerationTaskCompleted', 'false')
  },
  async onDisable(context) {
    await context.store.delete('cloudinaryImageGenerationTaskCompleted')
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const task = await imageGenerationRequest(context.auth as unknown as CloudinaryAuth, `/tasks/${encodeSegment(requiredString(props.taskId, 'Task ID'))}`) as JsonObject
    const status = String(task.status ?? task.state ?? '').toLowerCase()
    const alreadyCompleted = ((await context.store.get('cloudinaryImageGenerationTaskCompleted')) as string | null) === 'true'
    const completed = ['completed', 'complete', 'done', 'succeeded', 'success'].includes(status)
    if (completed) await context.store.put('cloudinaryImageGenerationTaskCompleted', 'true')
    return completed && !alreadyCompleted ? [task] : []
  },
})

export const cloudinary = createPiece({
  displayName: 'Cloudinary',
  description: 'Cloud-based image and video management platform',
  logoUrl: 'https://weavz.io/integrations/cloudinary.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Cloudinary product environment credentials.',
    required: true,
    props: {
      cloudName: Property.ShortText({ displayName: 'Cloud Name', required: true }),
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      apiSecret: PieceAuth.SecretText({ displayName: 'API Secret', description: 'Your Cloudinary API secret.', required: true }),
      apiHost: Property.ShortText({ displayName: 'API Host', description: 'Optional regional API host, for example api-eu.cloudinary.com or api-ap.cloudinary.com.', required: false }),
    },
  }),
  actions: [
    listResourcesAction,
    searchResourcesAction,
    getResourceAction,
    uploadResourceAction,
    updateResourceMetadataAction,
    createTransformationAction,
    generateDerivedResourceAction,
    deleteResourceAction,
    renameResourceAction,
    restoreResourcesAction,
    deleteResourcesAction,
    deleteResourcesByPrefixAction,
    deleteResourcesByTagAction,
    deleteDerivedResourcesAction,
    manageResourceTagsAction,
    manageContextMetadataAction,
    setStructuredMetadataAction,
    listFoldersAction,
    searchFoldersAction,
    createFolderAction,
    updateFolderAction,
    deleteFolderAction,
    listUploadPresetsAction,
    getUploadPresetAction,
    createUploadPresetAction,
    updateUploadPresetAction,
    deleteUploadPresetAction,
    listMetadataFieldsAction,
    getMetadataFieldAction,
    createMetadataFieldAction,
    updateMetadataFieldAction,
    deleteMetadataFieldAction,
    searchMetadataDatasourceAction,
    listTransformationsAction,
    getTransformationAction,
    updateTransformationAction,
    deleteTransformationAction,
    generateArchiveAction,
    createTextImageAction,
    generateImageAction,
    getImageGenerationTaskAction,
    listNotificationTriggersAction,
    createNotificationTriggerAction,
    updateNotificationTriggerAction,
    testNotificationTriggerAction,
    deleteNotificationTriggerAction,
    getUsageAction,
    createLastAccessReportAction,
    listLastAccessReportsAction,
    getLastAccessReportAction,
    listLastAccessReportResourcesAction,
    customAdminApiCallAction,
    customUploadApiCallAction,
  ],
  triggers: [resourceChangedTrigger, notificationReceivedTrigger, newResourceTrigger, newFolderTrigger, usageChangedTrigger, imageGenerationTaskCompletedTrigger],
})
