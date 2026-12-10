import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const GCS_BASE_URL = 'https://www.googleapis.com/storage/v1'
const PUBSUB_BASE_URL = 'https://pubsub.googleapis.com/v1'
const RESOURCE_MANAGER_URL = 'https://cloudresourcemanager.googleapis.com/v1'

type GoogleAuthValue = string | {
  access_token?: string
  accessToken?: string
  props?: GoogleAuthValue
}

type SelectOption = { label: string; value: string }
type IamPolicy = {
  version?: number
  etag?: string
  bindings?: Array<{ role: string; members?: string[] }>
}

type RequestOptions = {
  method?: string
  body?: unknown
  query?: Record<string, unknown>
}

function getAccessToken(auth: unknown): string {
  const value = ((auth as { props?: GoogleAuthValue } | undefined)?.props ?? auth) as GoogleAuthValue | undefined
  if (typeof value === 'string') return value
  const token = value?.access_token ?? value?.accessToken
  if (!token) throw new Error('A Google Cloud OAuth access token is required.')
  return token
}

function appendQuery(url: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const qs = params.toString()
  if (!qs) return url
  return `${url}${url.includes('?') ? '&' : '?'}${qs}`
}

function apiUrl(baseUrl: string, path: string, query?: Record<string, unknown>): string {
  const url = path.startsWith('http') ? path : `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`
  return appendQuery(url, query)
}

async function googleRequest(baseUrl: string, auth: unknown, path: string, options: RequestOptions = {}) {
  const response = await fetch(apiUrl(baseUrl, path, options.query), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${getAccessToken(auth)}`,
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })

  const text = await response.text()
  const payload = text ? parseJson(text) : {}
  if (!response.ok) {
    const message = googleErrorMessage(payload) || text || response.statusText
    throw new Error(`Google Cloud API error (${response.status}): ${message}`)
  }
  return payload
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function googleErrorMessage(payload: unknown): string | undefined {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const error = (payload as { error?: { message?: string } | string }).error
    if (typeof error === 'string') return error
    return error?.message
  }
  return undefined
}

function gcsRequest(auth: unknown, path: string, options: RequestOptions = {}) {
  return googleRequest(GCS_BASE_URL, auth, path, options)
}

function pubsubRequest(auth: unknown, path: string, options: RequestOptions = {}) {
  return googleRequest(PUBSUB_BASE_URL, auth, path, options)
}

async function ensureTopicPublisher(auth: unknown, projectId: string, topicId: string) {
  const serviceAccount = await gcsRequest(auth, `/projects/${projectId}/serviceAccount`) as { email_address?: string }
  if (!serviceAccount.email_address) {
    throw new Error('Could not resolve the Google Cloud Storage service agent email.')
  }

  const member = `serviceAccount:${serviceAccount.email_address}`
  const policy = await pubsubRequest(auth, `/projects/${projectId}/topics/${topicId}:getIamPolicy`, {
    method: 'POST',
    body: {},
  }) as IamPolicy

  const bindings = (policy.bindings ?? []).map(binding => ({
    ...binding,
    members: [...(binding.members ?? [])],
  }))
  let publisherBinding = bindings.find(binding => binding.role === 'roles/pubsub.publisher')
  if (!publisherBinding) {
    publisherBinding = { role: 'roles/pubsub.publisher', members: [] }
    bindings.push(publisherBinding)
  }
  if (publisherBinding.members?.includes(member)) return

  publisherBinding.members = [...(publisherBinding.members ?? []), member]
  await pubsubRequest(auth, `/projects/${projectId}/topics/${topicId}:setIamPolicy`, {
    method: 'POST',
    body: { policy: { ...policy, bindings } },
  })
}

function encodePathPart(value: unknown): string {
  return encodeURIComponent(String(value ?? ''))
}

function compact(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue
    result[key] = entry
  }
  return result
}

function decodeBase64Json(value: string): unknown {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return JSON.parse(new TextDecoder().decode(bytes))
}

async function sleep(ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function isPermissionPropagationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  return message.includes('(403)') || message.includes('permission') || message.includes('forbidden') || message.includes('not authorized')
}

const googleCloudStorageAuth = PieceAuth.OAuth2({
  description: '',
  authUrl: 'https://accounts.google.com/o/oauth2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  required: true,
  scope: [
    'https://www.googleapis.com/auth/devstorage.read_write',
    'https://www.googleapis.com/auth/devstorage.full_control',
    'https://www.googleapis.com/auth/cloud-platform.read-only',
    'https://www.googleapis.com/auth/pubsub',
  ],
})

const projectIdProperty = Property.Dropdown({
  displayName: 'Project',
  required: true,
  auth: googleCloudStorageAuth,
  refreshers: [],
  options: async ({ auth }) => {
    if (!auth) {
      return { disabled: true, options: [], placeholder: 'Please connect your account first' }
    }
    try {
      const response = await googleRequest(RESOURCE_MANAGER_URL, auth, '/projects', {
        query: { filter: 'lifecycleState:ACTIVE' },
      }) as { projects?: Array<{ displayName?: string; name?: string; projectId: string }> }
      return {
        disabled: false,
        options: (response.projects ?? []).map(project => ({
          label: `${project.displayName || project.name || project.projectId} (${project.projectId})`,
          value: project.projectId,
        })),
      }
    } catch {
      return { disabled: true, options: [], placeholder: 'Failed to load projects. Check your permissions.' }
    }
  },
})

const bucketDropdown = Property.Dropdown({
  displayName: 'Bucket',
  required: true,
  refreshers: ['projectId'],
  auth: googleCloudStorageAuth,
  options: async ({ auth, projectId }) => {
    if (!auth || !projectId) {
      return {
        disabled: true,
        options: [],
        placeholder: projectId ? 'Please connect your account first' : 'Please enter project ID first',
      }
    }
    try {
      const response = await gcsRequest(auth, '/b', { query: { project: projectId } }) as { items?: Array<{ name: string }> }
      return {
        disabled: false,
        options: (response.items ?? []).map(bucket => ({ label: bucket.name, value: bucket.name })),
      }
    } catch {
      return { disabled: true, options: [], placeholder: 'Failed to load buckets' }
    }
  },
})

function objectDropdown(bucketProperty: string) {
  return Property.Dropdown({
    displayName: 'Object',
    required: true,
    auth: googleCloudStorageAuth,
    refreshers: [bucketProperty],
    options: async ({ auth, [bucketProperty]: bucket }) => {
      if (!auth || !bucket) {
        return {
          disabled: true,
          options: [],
          placeholder: bucket ? 'Please connect your account first' : 'Please select a bucket first',
        }
      }
      try {
        const response = await gcsRequest(auth, `/b/${bucket}/o`, { query: { maxResults: 100 } }) as { items?: Array<{ name: string }> }
        return {
          disabled: false,
          options: (response.items ?? []).map(object => ({ label: object.name, value: object.name })),
        }
      } catch {
        return { disabled: true, options: [], placeholder: 'Failed to load objects' }
      }
    },
  })
}

const bucketNameProperty = Property.ShortText({
  displayName: 'Bucket Name',
  description: 'Unique name for your bucket (must be globally unique, 3-63 characters)',
  required: true,
})

const locationProperty = Property.StaticDropdown({
  displayName: 'Location',
  required: false,
  options: {
    options: [
      { label: 'US (Multi-region)', value: 'US' },
      { label: 'EU (Multi-region)', value: 'EU' },
      { label: 'ASIA (Multi-region)', value: 'ASIA' },
      { label: 'us-central1 (Iowa)', value: 'us-central1' },
      { label: 'us-east1 (South Carolina)', value: 'us-east1' },
      { label: 'us-east4 (Northern Virginia)', value: 'us-east4' },
      { label: 'us-west1 (Oregon)', value: 'us-west1' },
      { label: 'us-west2 (Los Angeles)', value: 'us-west2' },
      { label: 'us-west3 (Salt Lake City)', value: 'us-west3' },
      { label: 'us-west4 (Las Vegas)', value: 'us-west4' },
      { label: 'us-south1 (Dallas)', value: 'us-south1' },
      { label: 'europe-central2 (Warsaw)', value: 'europe-central2' },
      { label: 'europe-north1 (Finland)', value: 'europe-north1' },
      { label: 'europe-southwest1 (Madrid)', value: 'europe-southwest1' },
      { label: 'europe-west1 (Belgium)', value: 'europe-west1' },
      { label: 'europe-west2 (London)', value: 'europe-west2' },
      { label: 'europe-west3 (Frankfurt)', value: 'europe-west3' },
      { label: 'europe-west4 (Netherlands)', value: 'europe-west4' },
      { label: 'europe-west6 (Zurich)', value: 'europe-west6' },
      { label: 'europe-west8 (Milan)', value: 'europe-west8' },
      { label: 'europe-west9 (Paris)', value: 'europe-west9' },
      { label: 'asia-east1 (Taiwan)', value: 'asia-east1' },
      { label: 'asia-east2 (Hong Kong)', value: 'asia-east2' },
      { label: 'asia-northeast1 (Tokyo)', value: 'asia-northeast1' },
      { label: 'asia-northeast2 (Osaka)', value: 'asia-northeast2' },
      { label: 'asia-northeast3 (Seoul)', value: 'asia-northeast3' },
      { label: 'asia-south1 (Mumbai)', value: 'asia-south1' },
      { label: 'asia-south2 (Delhi)', value: 'asia-south2' },
      { label: 'asia-southeast1 (Singapore)', value: 'asia-southeast1' },
      { label: 'asia-southeast2 (Jakarta)', value: 'asia-southeast2' },
      { label: 'australia-southeast1 (Sydney)', value: 'australia-southeast1' },
      { label: 'australia-southeast2 (Melbourne)', value: 'australia-southeast2' },
      { label: 'northamerica-northeast1 (Montreal)', value: 'northamerica-northeast1' },
      { label: 'northamerica-northeast2 (Toronto)', value: 'northamerica-northeast2' },
      { label: 'southamerica-east1 (Sao Paulo)', value: 'southamerica-east1' },
      { label: 'southamerica-west1 (Santiago)', value: 'southamerica-west1' },
    ],
  },
})

const storageClassProperty = Property.StaticDropdown({
  displayName: 'Storage Class',
  required: false,
  options: {
    options: [
      { label: 'Standard', value: 'STANDARD' },
      { label: 'Nearline', value: 'NEARLINE' },
      { label: 'Coldline', value: 'COLDLINE' },
      { label: 'Archive', value: 'ARCHIVE' },
      { label: 'Multi-regional', value: 'MULTI_REGIONAL' },
      { label: 'Regional', value: 'REGIONAL' },
      { label: 'Durable Reduced Availability', value: 'DURABLE_REDUCED_AVAILABILITY' },
    ],
  },
})

const aclEntityProperty = Property.ShortText({
  displayName: 'Entity',
  description: 'The entity to grant access to, such as user-emailAddress, group-emailAddress, domain-domainName, allUsers, or allAuthenticatedUsers.',
  required: true,
})

const bucketAclRoleProperty = Property.StaticDropdown({
  displayName: 'Role',
  required: true,
  options: { options: [
    { label: 'Reader', value: 'READER' },
    { label: 'Writer', value: 'WRITER' },
    { label: 'Owner', value: 'OWNER' },
  ] },
})

const objectAclRoleProperty = Property.StaticDropdown({
  displayName: 'Role',
  required: true,
  options: { options: [
    { label: 'Reader', value: 'READER' },
    { label: 'Owner', value: 'OWNER' },
  ] },
})

const createBucket = createAction({
  auth: googleCloudStorageAuth,
  name: 'create_bucket',
  displayName: 'Create Bucket',
  description: 'Create a new bucket in a specified location/configuration. Perfect for automating storage provisioning for new projects.',
  props: {
    projectId: projectIdProperty,
    name: bucketNameProperty,
    location: locationProperty,
    storageClass: storageClassProperty,
    versioning: Property.Checkbox({ displayName: 'Enable Versioning', required: false }),
    uniformBucketLevelAccess: Property.Checkbox({ displayName: 'Uniform Bucket Level Access', required: false }),
    labels: Property.Object({ displayName: 'Labels', description: 'Key-value pairs for bucket labels', required: false }),
  },
  async run(context) {
    const { projectId, name, location, storageClass, versioning, uniformBucketLevelAccess, labels } = context.propsValue as Record<string, unknown>
    const body = compact({
      name,
      location: location || 'US',
      storageClass: storageClass || 'STANDARD',
      versioning: versioning ? { enabled: true } : undefined,
      iamConfiguration: uniformBucketLevelAccess === undefined ? undefined : {
        uniformBucketLevelAccess: { enabled: uniformBucketLevelAccess },
      },
      labels,
    })
    return gcsRequest(context.auth, '/b', { method: 'POST', query: { project: projectId }, body })
  },
})

const deleteEmptyBucket = createAction({
  auth: googleCloudStorageAuth,
  name: 'delete_empty_bucket',
  displayName: 'Delete Empty Bucket',
  description: 'Clean up unused buckets by deleting them if they contain no live objects.',
  props: {
    projectId: projectIdProperty,
    bucket: bucketDropdown,
  },
  async run(context) {
    const { bucket } = context.propsValue as { bucket: string }
    await gcsRequest(context.auth, `/b/${bucket}`, { method: 'DELETE' })
    return { success: true, message: `Bucket "${bucket}" deleted successfully` }
  },
})

const cloneObject = createAction({
  auth: googleCloudStorageAuth,
  name: 'clone_object',
  displayName: 'Clone Object',
  description: 'Copy / clone an object (file) to a new location (same or different bucket), optionally overriding metadata. Perfect for duplicating files as backup or version.',
  props: {
    projectId: projectIdProperty,
    sourceBucket: bucketDropdown,
    sourceObject: objectDropdown('sourceBucket'),
    destBucket: bucketDropdown,
    destObject: Property.ShortText({ displayName: 'Destination Object Name', description: 'Name for the copied object (must be valid object name)', required: true }),
    metadataOverrides: Property.Object({ displayName: 'Metadata Overrides', description: 'Optional metadata and properties to override in the copied object (contentType, cacheControl, contentDisposition, etc.)', required: false }),
  },
  async run(context) {
    const { sourceBucket, sourceObject, destBucket, destObject, metadataOverrides } = context.propsValue as Record<string, unknown>
    const object = await gcsRequest(
      context.auth,
      `/b/${sourceBucket}/o/${encodePathPart(sourceObject)}/copyTo/b/${destBucket}/o/${encodePathPart(destObject)}`,
      { method: 'POST', body: metadataOverrides || undefined },
    )
    return {
      success: true,
      source: { bucket: sourceBucket, object: sourceObject },
      destination: { bucket: destBucket, object: destObject },
      object,
    }
  },
})

const deleteObject = createAction({
  auth: googleCloudStorageAuth,
  name: 'delete_object',
  displayName: 'Delete Object',
  description: 'Permanently delete a specific object. Perfect for removing obsolete files.',
  props: {
    projectId: projectIdProperty,
    bucket: bucketDropdown,
    object: objectDropdown('bucket'),
    generation: Property.Number({ displayName: 'Generation', description: 'Optional generation number for versioned objects (permanently deletes a specific revision)', required: false }),
  },
  async run(context) {
    const { bucket, object, generation } = context.propsValue as Record<string, unknown>
    await gcsRequest(context.auth, `/b/${bucket}/o/${encodePathPart(object)}`, {
      method: 'DELETE',
      query: { generation },
    })
    return {
      success: true,
      bucket,
      object,
      generation: generation || 'latest',
      message: `Object "${object}" deleted successfully from bucket "${bucket}"`,
    }
  },
})

const searchObjects = createAction({
  auth: googleCloudStorageAuth,
  name: 'search_objects',
  displayName: 'Search Objects',
  description: 'Search objects by criteria. Perfect for finding files in your bucket.',
  props: {
    projectId: projectIdProperty,
    bucket: bucketDropdown,
    prefix: Property.ShortText({ displayName: 'Prefix', description: 'Filter objects whose names begin with this prefix', required: false }),
    matchGlob: Property.ShortText({ displayName: 'Glob Pattern', description: 'Glob pattern to filter results (e.g., "folder/*", "backup-*.txt")', required: false }),
    delimiter: Property.ShortText({ displayName: 'Delimiter', description: 'Delimiter for hierarchical listing (commonly "/")', required: false }),
    includeFoldersAsPrefixes: Property.Checkbox({ displayName: 'Include Folders', description: 'Include empty folders and managed folders in results', required: false }),
    versions: Property.Checkbox({ displayName: 'Include Versions', description: 'List all versions of objects as distinct results', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', description: 'Token for pagination (from previous response)', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: 'Maximum number of objects to return (recommended: <=1000)', required: false }),
  },
  async run(context) {
    const { bucket, prefix, matchGlob, delimiter, includeFoldersAsPrefixes, versions, pageToken, maxResults } = context.propsValue as Record<string, unknown>
    const response = await gcsRequest(context.auth, `/b/${bucket}/o`, {
      query: { prefix, matchGlob, delimiter, includeFoldersAsPrefixes, versions, pageToken, maxResults },
    }) as { items?: unknown[]; nextPageToken?: string; prefixes?: string[] }
    return {
      success: true,
      bucket,
      items: response.items || [],
      nextPageToken: response.nextPageToken,
      prefixes: response.prefixes || [],
      totalItems: response.items?.length || 0,
    }
  },
})

const searchBuckets = createAction({
  auth: googleCloudStorageAuth,
  name: 'search_buckets',
  displayName: 'Search Buckets',
  description: 'Search buckets by name. Perfect for finding buckets in your project.',
  props: {
    projectId: projectIdProperty,
    prefix: Property.ShortText({ displayName: 'Name Prefix', description: 'Filter buckets whose names begin with this prefix', required: false }),
    includeSoftDeleted: Property.Checkbox({ displayName: 'Include Soft-Deleted', description: 'Include soft-deleted bucket versions in results', required: false }),
    projection: Property.StaticDropdown({
      displayName: 'Projection',
      description: 'Set of properties to return',
      required: false,
      options: { options: [
        { label: 'No ACLs (faster)', value: 'noAcl' },
        { label: 'Full (includes ACLs)', value: 'full' },
      ] },
    }),
    pageToken: Property.ShortText({ displayName: 'Page Token', description: 'Token for pagination (from previous response)', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: 'Maximum number of buckets to return', required: false }),
  },
  async run(context) {
    const { projectId, prefix, includeSoftDeleted, projection, pageToken, maxResults } = context.propsValue as Record<string, unknown>
    const response = await gcsRequest(context.auth, '/b', {
      query: { project: projectId, prefix, softDeleted: includeSoftDeleted, projection, pageToken, maxResults },
    }) as { items?: unknown[]; nextPageToken?: string }
    return {
      success: true,
      projectId,
      items: response.items || [],
      nextPageToken: response.nextPageToken,
      totalBuckets: response.items?.length || 0,
    }
  },
})

function createAclAction(name: string, displayName: string, description: string, pathBuilder: (props: Record<string, unknown>) => string, roleProperty = bucketAclRoleProperty) {
  return createAction({
    auth: googleCloudStorageAuth,
    name,
    displayName,
    description,
    props: {
      projectId: projectIdProperty,
      bucket: bucketDropdown,
      ...(name.includes('object_acl') ? {
        object: objectDropdown('bucket'),
      } : {}),
      entity: aclEntityProperty,
      ...(name.startsWith('create') ? { role: roleProperty } : {}),
      ...(name.includes('object_acl') ? {
        generation: Property.Number({ displayName: 'Generation', description: 'Optional generation number for versioned objects', required: false }),
      } : {}),
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      const path = pathBuilder(props)
      if (name.startsWith('create')) {
        const acl = await gcsRequest(context.auth, path, {
          method: 'POST',
          query: { generation: props.generation },
          body: { entity: props.entity, role: props.role },
        })
        return {
          success: true,
          bucket: props.bucket,
          ...(props.object ? { object: props.object, generation: props.generation || 'latest' } : {}),
          acl,
        }
      }
      await gcsRequest(context.auth, path, { method: 'DELETE', query: { generation: props.generation } })
      return {
        success: true,
        bucket: props.bucket,
        ...(props.object ? { object: props.object, generation: props.generation || 'latest' } : {}),
        entity: props.entity,
        message: `ACL entry for entity "${props.entity}" removed successfully`,
      }
    },
  })
}

const createObjectAcl = createAclAction(
  'create_object_acl',
  'Create Object ACL',
  'Add an ACL entry to an object (grant a permission). Perfect for granting read/write access to a user or group.',
  props => `/b/${props.bucket}/o/${encodePathPart(props.object)}/acl`,
  objectAclRoleProperty,
)

const deleteObjectAcl = createAclAction(
  'delete_object_acl',
  'Delete Object ACL',
  'Remove an ACL entry from an object. Perfect for revoking access for a user.',
  props => `/b/${props.bucket}/o/${encodePathPart(props.object)}/acl/${encodePathPart(props.entity)}`,
)

const createBucketAcl = createAclAction(
  'create_bucket_acl',
  'Create Bucket ACL',
  'Add an ACL entry at bucket level. Perfect for granting permission to manage the bucket.',
  props => `/b/${props.bucket}/acl`,
)

const deleteBucketAcl = createAclAction(
  'delete_bucket_acl',
  'Delete Bucket ACL',
  'Remove an ACL entry from a bucket. Perfect for revoking access for a user or group.',
  props => `/b/${props.bucket}/acl/${encodePathPart(props.entity)}`,
)

const createBucketDefaultObjectAcl = createAclAction(
  'create_bucket_default_object_acl',
  'Create Bucket Default Object ACL',
  'Set default ACLs for new objects added to a bucket. Perfect for automatically assigning permissions to new uploads.',
  props => `/b/${props.bucket}/defaultObjectAcl`,
  objectAclRoleProperty,
)

const deleteBucketDefaultObjectAcl = createAclAction(
  'delete_bucket_default_object_acl',
  'Delete Bucket Default Object ACL',
  'Remove default ACL settings from a bucket. Perfect for reverting to default behavior.',
  props => `/b/${props.bucket}/defaultObjectAcl/${encodePathPart(props.entity)}`,
)

function createStorageTrigger(kind: 'created' | 'updated') {
  const isCreated = kind === 'created'
  const eventTypes = isCreated ? ['OBJECT_FINALIZE'] : ['OBJECT_FINALIZE', 'OBJECT_METADATA_UPDATE']
  return createTrigger({
    auth: googleCloudStorageAuth,
    name: isCreated ? 'new_object_created' : 'object_updated',
    displayName: isCreated ? 'New Object Created' : 'Object Updated',
    description: isCreated ? 'Triggers when a new object is created in a bucket' : 'Triggers when an existing object is updated in a bucket',
    props: {
      projectId: projectIdProperty,
      bucket: bucketDropdown,
      prefix: Property.ShortText({
        displayName: 'Prefix Filter',
        description: 'Only trigger for objects with this prefix',
        required: false,
      }),
    },
    type: TriggerStrategy.WEBHOOK,
    sampleData: {
      kind: 'storage#object',
      id: 'example-bucket/example-object/1234567890',
      name: 'example-object.txt',
      bucket: 'example-bucket',
      generation: '1234567890',
      contentType: 'text/plain',
      timeCreated: '2023-01-01T00:00:00.000Z',
      updated: isCreated ? '2023-01-01T00:00:00.000Z' : '2023-01-01T01:00:00.000Z',
      size: isCreated ? '1024' : '2048',
    },
    async onEnable(context) {
      const { projectId, bucket, prefix } = context.propsValue as { projectId: string; bucket: string; prefix?: string }
      const triggerId = `ap-gcs-${isCreated ? '' : 'update-'}${bucket}-${Date.now()}`
      const topicName = `projects/${projectId}/topics/${triggerId}`
      const subscriptionName = `projects/${projectId}/subscriptions/${triggerId}`
      let notificationId: string | undefined
      try {
        await pubsubRequest(context.auth, `/projects/${projectId}/topics/${triggerId}`, { method: 'PUT' })
        await ensureTopicPublisher(context.auth, projectId, triggerId)
        const notification = await createNotificationConfig(context.auth, bucket, {
          topic: topicName,
          payload_format: 'JSON_API_V1',
          event_types: eventTypes,
          object_name_prefix: prefix,
        }) as { id?: string }
        notificationId = notification.id
        await pubsubRequest(context.auth, `/projects/${projectId}/subscriptions/${triggerId}`, {
          method: 'PUT',
          body: {
            topic: topicName,
            pushConfig: { pushEndpoint: context.webhookUrl },
            ackDeadlineSeconds: 60,
          },
        })
        await context.store.put('_trigger', { topicName: triggerId, subscriptionName: triggerId, notificationId })
      } catch (error) {
        await cleanupTrigger(context.auth, projectId, bucket, triggerId, triggerId, notificationId)
        throw new Error(`Failed to setup Pub/Sub notifications: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
    async onDisable(context) {
      const triggerData = await context.store.get('_trigger') as { topicName?: string; subscriptionName?: string; notificationId?: string } | undefined
      if (!triggerData) return
      const { projectId, bucket } = context.propsValue as { projectId: string; bucket: string }
      await cleanupTrigger(context.auth, projectId, bucket, triggerData.topicName, triggerData.subscriptionName, triggerData.notificationId)
    },
    async run(context) {
      const payload = (context.payload.body ?? {}) as { message?: { data?: string } }
      if (!payload.message?.data) return []
      return [decodeBase64Json(payload.message.data)]
    },
  })
}

async function createNotificationConfig(auth: unknown, bucket: string, body: Record<string, unknown>) {
  let lastError: unknown
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await gcsRequest(auth, `/b/${bucket}/notificationConfigs`, {
        method: 'POST',
        body: compact(body),
      })
    } catch (error) {
      lastError = error
      if (!isPermissionPropagationError(error) || attempt === 3) break
      await sleep([5000, 10000, 15000][attempt])
    }
  }
  throw lastError
}

async function cleanupTrigger(auth: unknown, projectId: string, bucket: string, topicName?: string, subscriptionName?: string, notificationId?: string) {
  if (subscriptionName) {
    try { await pubsubRequest(auth, `/projects/${projectId}/subscriptions/${subscriptionName}`, { method: 'DELETE' }) } catch {}
  }
  if (notificationId) {
    try { await gcsRequest(auth, `/b/${bucket}/notificationConfigs/${notificationId}`, { method: 'DELETE' }) } catch {}
  }
  if (topicName) {
    try { await pubsubRequest(auth, `/projects/${projectId}/topics/${topicName}`, { method: 'DELETE' }) } catch {}
  }
}

export const googleCloudStorage = createPiece({
  displayName: 'Google Cloud Storage',
  description: 'Automate file storage operations with Google Cloud Storage. Upload, download, manage buckets, set permissions, and monitor changes with real-time triggers.',
  auth: googleCloudStorageAuth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/google-cloud-storage.png',
  authors: ['sparkybug'],
  categories: [PieceCategory.CONTENT_AND_FILES],
  actions: [
    createBucket,
    deleteEmptyBucket,
    cloneObject,
    deleteObject,
    searchObjects,
    searchBuckets,
    createObjectAcl,
    deleteObjectAcl,
    createBucketAcl,
    deleteBucketAcl,
    createBucketDefaultObjectAcl,
    deleteBucketDefaultObjectAcl,
  ],
  triggers: [
    createStorageTrigger('created'),
    createStorageTrigger('updated'),
  ],
})
