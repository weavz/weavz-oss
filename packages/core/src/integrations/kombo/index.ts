import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type KomboAuth = {
  apiKey?: string
  integrationId?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://api.kombo.dev/v1'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Kombo environment API key. Set a default integration ID for integration-specific ATS, HRIS, and LMS endpoints.',
  props: {
    apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    integrationId: Property.ShortText({ displayName: 'Default Integration ID', required: false }),
    baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: defaultBaseUrl }),
  },
  validate: async ({ auth }) => {
    try {
      await komboRequest(auth, 'GET', '/check-api-key')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Kombo credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<Pick<KomboAuth, 'apiKey' | 'baseUrl'>> & Pick<KomboAuth, 'integrationId'> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: KomboAuth }).props : value as KomboAuth | undefined
  if (!props?.apiKey) throw new Error('Kombo API key is required.')
  return {
    apiKey: props.apiKey,
    integrationId: props.integrationId,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Kombo API Base URL', defaultBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function cleanObject(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    throw new Error(`${label} must be a JSON object.`)
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function queryString(query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) value.forEach((item) => hasValue(item) && params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function komboRequest(authValue: unknown, method: string, path: string, query?: JsonObject, body?: JsonObject, integrationIdOverride?: string) {
  if (/^https?:\/\//i.test(path)) throw new Error('Kombo API path must be relative.')
  const auth = getAuth(authValue)
  const integrationId = integrationIdOverride || auth.integrationId
  const response = await fetch(`${auth.baseUrl}${path.startsWith('/') ? path : `/${path}`}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiKey}`,
      ...(integrationId ? { 'X-Integration-Id': integrationId } : {}),
      ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`Kombo API error (${response.status}): ${JSON.stringify(payload)}`)
  return payload
}

const checkApiKey = createAction({
  name: 'check_api_key',
  displayName: 'Check API Key',
  description: 'Verify the Kombo API key and return environment information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return komboRequest(context.auth, 'GET', '/check-api-key')
  },
})

const listIntegrations = createAction({
  name: 'list_integrations',
  displayName: 'List Integrations',
  description: 'List Kombo integrations configured in the environment.',
  requireAuth: true,
  props: {
    page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
  },
  async run(context) {
    return komboRequest(context.auth, 'GET', '/integrations', cleanObject(context.propsValue as JsonObject))
  },
})

const getIntegration = createAction({
  name: 'get_integration',
  displayName: 'Get Integration',
  description: 'Get details for a Kombo integration instance.',
  requireAuth: true,
  props: {
    integrationId: Property.ShortText({ displayName: 'Integration ID', required: true }),
  },
  async run(context) {
    const { integrationId } = context.propsValue as { integrationId: string }
    return komboRequest(context.auth, 'GET', `/integrations/${encodeURIComponent(integrationId)}`)
  },
})

function listEndpointAction(name: string, displayName: string, path: string, description: string, extraProps: Record<string, unknown> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      integrationId: Property.ShortText({ displayName: 'Integration ID Override', required: false }),
      page_size: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
      cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
      updated_after: Property.ShortText({ displayName: 'Updated After', required: false }),
      ...extraProps,
    },
    async run(context) {
      const { integrationId, ...query } = context.propsValue as { integrationId?: string } & JsonObject
      return komboRequest(context.auth, 'GET', path, cleanObject(query), undefined, integrationId)
    },
  })
}

function getEndpointAction(name: string, displayName: string, path: string, idLabel: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      integrationId: Property.ShortText({ displayName: 'Integration ID Override', required: false }),
      id: Property.ShortText({ displayName: idLabel, required: true }),
    },
    async run(context) {
      const { integrationId, id } = context.propsValue as { integrationId?: string; id: string }
      return komboRequest(context.auth, 'GET', `${path}/${encodeURIComponent(id)}`, undefined, undefined, integrationId)
    },
  })
}

const createAtsCandidate = createAction({
  name: 'create_ats_candidate',
  displayName: 'Create ATS Candidate',
  description: 'Create a candidate in the connected ATS when the integration supports writes.',
  requireAuth: true,
  props: {
    integrationId: Property.ShortText({ displayName: 'Integration ID Override', required: false }),
    body: Property.Json({ displayName: 'Candidate Payload', required: true }),
  },
  async run(context) {
    const { integrationId, body } = context.propsValue as { integrationId?: string; body: unknown }
    return komboRequest(context.auth, 'POST', '/ats/candidates', undefined, jsonObject(body, 'Candidate Payload'), integrationId)
  },
})

const updateAtsCandidate = createAction({
  name: 'update_ats_candidate',
  displayName: 'Update ATS Candidate',
  description: 'Update a candidate in the connected ATS when the integration supports writes.',
  requireAuth: true,
  props: {
    integrationId: Property.ShortText({ displayName: 'Integration ID Override', required: false }),
    candidateId: Property.ShortText({ displayName: 'Candidate ID', required: true }),
    body: Property.Json({ displayName: 'Candidate Payload', required: true }),
  },
  async run(context) {
    const { integrationId, candidateId, body } = context.propsValue as { integrationId?: string; candidateId: string; body: unknown }
    return komboRequest(context.auth, 'PATCH', `/ats/candidates/${encodeURIComponent(candidateId)}`, undefined, jsonObject(body, 'Candidate Payload'), integrationId)
  },
})

export const kombo = createPiece({
  displayName: 'Kombo',
  description: 'Use Kombo unified ATS, HRIS, and LMS APIs for connected business systems.',
  logoUrl: 'https://weavz.io/integrations/kombo.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.PRODUCTIVITY],
  auth,
  actions: [
    checkApiKey,
    listIntegrations,
    getIntegration,
    listEndpointAction('list_ats_jobs', 'List ATS Jobs', '/ats/jobs', 'List jobs from a Kombo ATS integration.'),
    getEndpointAction('get_ats_job', 'Get ATS Job', '/ats/jobs', 'Job ID', 'Get one ATS job from Kombo.'),
    listEndpointAction('list_ats_candidates', 'List ATS Candidates', '/ats/candidates', 'List candidates from a Kombo ATS integration.'),
    getEndpointAction('get_ats_candidate', 'Get ATS Candidate', '/ats/candidates', 'Candidate ID', 'Get one ATS candidate from Kombo.'),
    createAtsCandidate,
    updateAtsCandidate,
    listEndpointAction('list_hris_employees', 'List HRIS Employees', '/hris/employees', 'List employees from a Kombo HRIS integration.'),
    getEndpointAction('get_hris_employee', 'Get HRIS Employee', '/hris/employees', 'Employee ID', 'Get one HRIS employee from Kombo.'),
    listEndpointAction('list_lms_users', 'List LMS Users', '/lms/users', 'List LMS users from a Kombo LMS integration.'),
    getEndpointAction('get_lms_user', 'Get LMS User', '/lms/users', 'User ID', 'Get one LMS user from Kombo.'),
  ],
  triggers: [],
})
