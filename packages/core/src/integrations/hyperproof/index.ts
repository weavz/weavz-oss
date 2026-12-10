import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>

const hyperproofAuth = PieceAuth.OAuth2({
  displayName: 'Hyperproof OAuth2 Client Credentials',
  description: 'Use a Hyperproof API client configured in Weavz custom OAuth apps.',
  required: true,
  authUrl: 'https://accounts.hyperproof.app/oauth/authorize',
  tokenUrl: 'https://accounts.hyperproof.app/oauth/token',
  scope: [],
})
;(hyperproofAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(hyperproofAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

function addParams(params: URLSearchParams, props: JsonRecord, keys: string[]) {
  for (const key of keys) {
    const value = props[key]
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
}

async function request(auth: unknown, path: string, init: RequestInit = {}) {
  const response = await fetch(`https://api.hyperproof.app/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Hyperproof access token')}`,
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init.headers ?? {}),
    },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Hyperproof API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function listAction(name: string, displayName: string, resource: string, description: string, extraProps: Record<string, unknown> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      limit: Property.Number({ displayName: 'Limit', required: false }),
      offset: Property.ShortText({ displayName: 'Offset Token', required: false }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const params = new URLSearchParams()
      addParams(params, props, Object.keys(props))
      return request(context.auth, `/${resource}${params.size ? `?${params}` : ''}`)
    },
  })
}

function getAction(name: string, displayName: string, resource: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: { id: Property.ShortText({ displayName: 'ID', required: true }) },
    async run(context) {
      return request(context.auth, `/${resource}/${encodeURIComponent((context.propsValue as { id: string }).id)}`)
    },
  })
}

function bodyAction(name: string, displayName: string, resource: string, method: 'POST' | 'PATCH', description: string, idName?: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      ...(idName ? { id: Property.ShortText({ displayName: idName, required: true }) } : {}),
      fields: Property.Json({ displayName: 'Fields', description: 'JSON body using official Hyperproof fields for this endpoint.', required: true }),
      confirmWrite: Property.Checkbox({ displayName: 'Confirm Write', required: true, defaultValue: false }),
    },
    async run(context) {
      const props = context.propsValue as JsonRecord & { id?: string; fields: unknown; confirmWrite?: boolean }
      if (props.confirmWrite !== true) throw new Error('Confirm Write must be checked.')
      const suffix = props.id ? `/${encodeURIComponent(props.id)}` : ''
      return request(context.auth, `/${resource}${suffix}`, { method, body: JSON.stringify(props.fields) })
    },
  })
}

const uploadProof = createAction({
  name: 'upload_proof',
  displayName: 'Upload Proof',
  description: 'Upload proof evidence at organization scope or directly link it to a control, label, or task.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Proof File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    ownerUserId: Property.ShortText({ displayName: 'Owner User ID', description: 'Optional hp-proof-owned-by value for service-account uploads.', required: false }),
    objectType: Property.StaticDropdown({
      displayName: 'Linked Object Type',
      required: false,
      options: { options: [{ label: 'Control', value: 'control' }, { label: 'Label', value: 'label' }, { label: 'Task', value: 'task' }] },
    }),
    objectId: Property.ShortText({ displayName: 'Linked Object ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { filename?: string; ownerUserId?: string; objectType?: string; objectId?: string }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename ?? 'proof' })
    const form = new FormData()
    form.append('proof', new Blob([resolved.bytes], { type: resolved.mimeType }), props.filename ?? resolved.filename ?? 'proof')
    if (props.ownerUserId) form.append('hp-proof-owned-by', props.ownerUserId)
    const linked = props.objectType && props.objectId
    const path = linked ? `/${props.objectType}s/${encodeURIComponent(props.objectId as string)}/proof` : '/proof'
    return request(context.auth, path, { method: 'POST', body: form })
  },
})

const uploadProofVersion = createAction({
  name: 'upload_proof_version',
  displayName: 'Upload Proof Version',
  description: 'Upload a new version for an existing Hyperproof proof item.',
  requireAuth: true,
  props: {
    proofId: Property.ShortText({ displayName: 'Proof ID', required: true }),
    file: Property.File({ displayName: 'Proof File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { proofId: string; filename?: string }
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename ?? 'proof' })
    const form = new FormData()
    form.append('proof', new Blob([resolved.bytes], { type: resolved.mimeType }), props.filename ?? resolved.filename ?? 'proof')
    return request(context.auth, `/proof/${encodeURIComponent(props.proofId)}/versions`, { method: 'POST', body: form })
  },
})

const listProof = listAction('list_proof', 'List Proof', 'proof', 'List Hyperproof proof metadata with optional object and search filters.', {
  objectType: Property.StaticDropdown({ displayName: 'Object Type', required: false, options: { options: [{ label: 'Control', value: 'control' }, { label: 'Label', value: 'label' }, { label: 'Task', value: 'task' }] } }),
  objectId: Property.ShortText({ displayName: 'Object ID', required: false }),
  search: Property.ShortText({ displayName: 'Search', required: false }),
  ownedByMe: Property.Checkbox({ displayName: 'Owned By Me', required: false }),
  sortBy: Property.StaticDropdown({ displayName: 'Sort By', required: false, options: { options: ['createdBy', 'createdOn', 'filename', 'uploadedOn'].map(value => ({ label: value, value })) } }),
  sortDirection: Property.StaticDropdown({ displayName: 'Sort Direction', required: false, options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] } }),
})

const newOrUpdatedTasks = createTrigger({
  name: 'new_or_updated_tasks',
  displayName: 'New Or Updated Tasks',
  description: 'Poll Hyperproof tasks and emit tasks whose updatedOn value changes.',
  type: TriggerStrategy.POLLING,
  props: { limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }) },
  sampleData: { id: 'task-id', updatedOn: '2026-06-22T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('taskVersions', {})
  },
  async onDisable(context) {
    await context.store.delete('taskVersions')
  },
  async run(context) {
    const params = new URLSearchParams({ limit: String((context.propsValue as { limit?: number }).limit ?? 100) })
    const result = await request(context.auth, `/tasks?${params}`) as unknown
    const rows = Array.isArray(result) ? result : Array.isArray((result as { data?: unknown[] }).data) ? (result as { data: unknown[] }).data : []
    const previous = (await context.store.get('taskVersions') ?? {}) as Record<string, string>
    const next: Record<string, string> = { ...previous }
    const changed: unknown[] = []
    for (const item of rows as JsonRecord[]) {
      const id = String(item.id ?? '')
      const version = String(item.updatedOn ?? item.updatedAt ?? item.modifiedOn ?? '')
      if (!id || !version) continue
      if (previous[id] && previous[id] !== version) changed.push(item)
      next[id] = version
    }
    await context.store.put('taskVersions', next)
    return changed
  },
})

export const hyperproof = createPiece({
  displayName: 'Hyperproof',
  description: 'GRC and compliance program APIs for controls, proof, risks, tasks, vendors, users, and test results.',
  logoUrl: 'https://weavz.io/integrations/hyperproof.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: hyperproofAuth,
  actions: [
    listAction('list_controls', 'List Controls', 'controls', 'List Hyperproof controls.'),
    getAction('get_control', 'Get Control', 'controls', 'Get a Hyperproof control by ID.'),
    bodyAction('create_control', 'Create Control', 'controls', 'POST', 'Create a Hyperproof control using official fields.'),
    bodyAction('update_control', 'Update Control', 'controls', 'PATCH', 'Update a Hyperproof control using official fields.', 'Control ID'),
    listProof,
    uploadProof,
    uploadProofVersion,
    listAction('list_risks', 'List Risks', 'risks', 'List Hyperproof risks.'),
    getAction('get_risk', 'Get Risk', 'risks', 'Get a Hyperproof risk by ID.'),
    bodyAction('create_risk', 'Create Risk', 'risks', 'POST', 'Create a Hyperproof risk using official fields.'),
    bodyAction('update_risk', 'Update Risk', 'risks', 'PATCH', 'Update a Hyperproof risk using official fields.', 'Risk ID'),
    listAction('list_tasks', 'List Tasks', 'tasks', 'List Hyperproof tasks.'),
    getAction('get_task', 'Get Task', 'tasks', 'Get a Hyperproof task by ID.'),
    bodyAction('create_task', 'Create Task', 'tasks', 'POST', 'Create a Hyperproof task using official fields.'),
    bodyAction('update_task', 'Update Task', 'tasks', 'PATCH', 'Update a Hyperproof task using official fields.', 'Task ID'),
    listAction('list_vendors', 'List Vendors', 'vendors', 'List Hyperproof vendors.'),
    getAction('get_vendor', 'Get Vendor', 'vendors', 'Get a Hyperproof vendor by ID.'),
    bodyAction('create_vendor', 'Create Vendor', 'vendors', 'POST', 'Create a Hyperproof vendor using official fields.'),
    bodyAction('update_vendor', 'Update Vendor', 'vendors', 'PATCH', 'Update a Hyperproof vendor using official fields.', 'Vendor ID'),
    listAction('list_test_results', 'List Test Results', 'testresults', 'List Hyperproof test results.'),
    listAction('list_users', 'List Users', 'users', 'List Hyperproof users for owner/assignee lookup.'),
  ],
  triggers: [newOrUpdatedTasks],
})
