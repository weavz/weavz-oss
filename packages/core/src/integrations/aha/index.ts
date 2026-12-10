import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AhaAuth = {
  accountSubdomain: string
  apiKey: string
}

type JsonObject = Record<string, unknown>

const MAX_PER_PAGE = 200

// Official Aha! REST API docs checked 2026-06-21:
// https://www.aha.io/api and https://www.aha.io/openapi.json

function getAuth(auth: unknown): AhaAuth {
  const value = auth as AhaAuth
  if (!value.accountSubdomain?.trim()) throw new Error('Aha! account subdomain is required.')
  if (!value.apiKey?.trim()) throw new Error('Aha! API key is required.')
  return {
    accountSubdomain: value.accountSubdomain.trim().replace(/^https?:\/\//, '').replace(/\.aha\.io\/?$/, '').replace(/\/$/, ''),
    apiKey: value.apiKey.trim(),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    output[key] = value
  }
  return output
}

function parseJsonObject(value: unknown, label: string): JsonObject | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function perPage(value: unknown, defaultValue = 50): number {
  const number = Number(value ?? defaultValue)
  if (!Number.isFinite(number)) return defaultValue
  return Math.max(1, Math.min(MAX_PER_PAGE, Math.trunc(number)))
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true }
  const text = await response.text()
  if (!text) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function ahaRequest(authInput: unknown, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const auth = getAuth(authInput)
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const response = await fetch(`https://${auth.accountSubdomain}.aha.io/api/v1${normalizedPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.apiKey}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Aha! API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listProductsAction = createAction({
  name: 'list_products',
  displayName: 'List Products',
  description: 'List Aha! products/workspaces with pagination.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', description: '1-indexed page number.', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: '1 to 200 records.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ahaRequest(context.auth, appendQuery('/products', { page: props.page ?? 1, per_page: perPage(props.perPage) }))
  },
})

const listFeaturesAction = createAction({
  name: 'list_features',
  displayName: 'List Features',
  description: 'List Aha! features globally or for a product, release, initiative, or goal.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', description: 'Optional Aha! product/workspace ID.', required: false }),
    releaseId: Property.ShortText({ displayName: 'Release ID', required: false }),
    initiativeId: Property.ShortText({ displayName: 'Initiative ID', required: false }),
    goalId: Property.ShortText({ displayName: 'Goal ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: '1 to 200 records.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    let path = '/features'
    if (props.productId) path = `/products/${encodeURIComponent(String(props.productId))}/features`
    else if (props.releaseId) path = `/releases/${encodeURIComponent(String(props.releaseId))}/features`
    else if (props.initiativeId) path = `/initiatives/${encodeURIComponent(String(props.initiativeId))}/features`
    else if (props.goalId) path = `/goals/${encodeURIComponent(String(props.goalId))}/features`
    return ahaRequest(context.auth, appendQuery(path, { page: props.page ?? 1, per_page: perPage(props.perPage) }))
  },
})

const getFeatureAction = createAction({
  name: 'get_feature',
  displayName: 'Get Feature',
  description: 'Get an Aha! feature by ID or reference number.',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID or Reference', required: true }),
  },
  async run(context) {
    const { featureId } = context.propsValue as { featureId: string }
    return ahaRequest(context.auth, `/features/${encodeURIComponent(featureId)}`)
  },
})

const createFeatureAction = createAction({
  name: 'create_feature',
  displayName: 'Create Feature',
  description: 'Create a feature under a product/workspace or release using Aha! fields.',
  requireAuth: true,
  props: {
    parentType: Property.StaticDropdown({
      displayName: 'Parent Type',
      required: true,
      defaultValue: 'product',
      options: { options: [
        { label: 'Product', value: 'product' },
        { label: 'Release', value: 'release' },
      ] },
    }),
    parentId: Property.ShortText({ displayName: 'Parent ID', description: 'Product ID for product parent or release ID for release parent.', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    workflowStatus: Property.ShortText({ displayName: 'Workflow Status', required: false }),
    assignedToUser: Property.ShortText({ displayName: 'Assigned To User Email or ID', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Feature Fields', description: 'Extra fields merged into the feature object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fields = compact({
      ...parseJsonObject(props.additionalFields, 'Additional Feature Fields'),
      name: props.name,
      description: props.description,
      workflow_status: props.workflowStatus,
      assigned_to_user: props.assignedToUser,
    })
    const parentId = encodeURIComponent(String(props.parentId))
    const path = props.parentType === 'release' ? `/releases/${parentId}/features` : `/products/${parentId}/features`
    return ahaRequest(context.auth, path, 'POST', { feature: fields })
  },
})

const updateFeatureAction = createAction({
  name: 'update_feature',
  displayName: 'Update Feature',
  description: 'Update an Aha! feature by ID or reference number.',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID or Reference', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    workflowStatus: Property.ShortText({ displayName: 'Workflow Status', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Feature Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const fields = compact({
      ...parseJsonObject(props.additionalFields, 'Additional Feature Fields'),
      name: props.name,
      description: props.description,
      workflow_status: props.workflowStatus,
    })
    return ahaRequest(context.auth, `/features/${encodeURIComponent(String(props.featureId))}`, 'PUT', { feature: fields })
  },
})

const listIdeasAction = createAction({
  name: 'list_ideas',
  displayName: 'List Ideas',
  description: 'List Aha! ideas globally or for a product/workspace.',
  requireAuth: true,
  props: {
    productId: Property.ShortText({ displayName: 'Product ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', description: '1 to 200 records.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = props.productId ? `/products/${encodeURIComponent(String(props.productId))}/ideas` : '/ideas'
    return ahaRequest(context.auth, appendQuery(path, { page: props.page ?? 1, per_page: perPage(props.perPage) }))
  },
})

const promoteIdeaAction = createAction({
  name: 'promote_idea',
  displayName: 'Promote Idea',
  description: 'Promote an Aha! idea to planned work.',
  requireAuth: true,
  props: {
    ideaId: Property.ShortText({ displayName: 'Idea ID', required: true }),
    fields: Property.Json({ displayName: 'Promotion Fields', description: 'Aha! promotion payload fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return ahaRequest(context.auth, `/ideas/${encodeURIComponent(String(props.ideaId))}/promote`, 'POST', parseJsonObject(props.fields, 'Promotion Fields') ?? {})
  },
})

const addCommentAction = createAction({
  name: 'add_comment',
  displayName: 'Add Comment',
  description: 'Add a comment to a feature, idea, release, requirement, initiative, or product.',
  requireAuth: true,
  props: {
    parentType: Property.StaticDropdown({
      displayName: 'Parent Type',
      required: true,
      options: { options: [
        { label: 'Feature', value: 'features' },
        { label: 'Idea', value: 'ideas' },
        { label: 'Release', value: 'releases' },
        { label: 'Requirement', value: 'requirements' },
        { label: 'Initiative', value: 'initiatives' },
        { label: 'Product', value: 'products' },
      ] },
    }),
    parentId: Property.ShortText({ displayName: 'Parent ID', required: true }),
    body: Property.LongText({ displayName: 'Comment Body', required: true }),
  },
  async run(context) {
    const { parentType, parentId, body } = context.propsValue as { parentType: string; parentId: string; body: string }
    return ahaRequest(context.auth, `/${parentType}/${encodeURIComponent(parentId)}/comments`, 'POST', { comment: { body } })
  },
})

export const aha = createPiece({
  displayName: 'Aha!',
  description: 'Manage Aha! product roadmaps, ideas, features, releases, and comments',
  logoUrl: 'https://weavz.io/integrations/aha.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Aha! API Key',
    description: 'Use an Aha! account-specific subdomain and API key.',
    required: true,
    props: {
      accountSubdomain: Property.ShortText({
        displayName: 'Account Subdomain',
        description: 'The subdomain in https://yourcompany.aha.io.',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Aha! personal API key used as a Bearer token.',
        required: true,
      }),
    },
  }),
  actions: [
    listProductsAction,
    listFeaturesAction,
    getFeatureAction,
    createFeatureAction,
    updateFeatureAction,
    listIdeasAction,
    promoteIdeaAction,
    addCommentAction,
  ],
  triggers: [],
})
