import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type WorkatoAuth = {
  apiToken?: string
  baseUrl?: string
}

const defaultBaseUrl = 'https://www.workato.com/api'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Workato Developer API client token. Legacy x-user-token/x-user-email authentication is not supported.',
  props: {
    apiToken: PieceAuth.SecretText({ displayName: 'API Client Token', required: true }),
    baseUrl: Property.ShortText({
      displayName: 'API Base URL',
      description: 'Defaults to https://www.workato.com/api. Use your regional Workato API host if applicable.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await workatoRequest(auth, 'GET', '/users/me')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Workato credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<WorkatoAuth> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: WorkatoAuth }).props : value as WorkatoAuth | undefined
  if (!props?.apiToken) throw new Error('Workato API token is required.')
  return {
    apiToken: props.apiToken,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Workato API Base URL', defaultBaseUrl),
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function queryString(query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) value.forEach((item) => params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function workatoRequest(authValue: unknown, method: string, path: string, query?: Record<string, unknown>, body?: Record<string, unknown>) {
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.baseUrl}${path}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.apiToken}`,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Workato API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listRecipes = createAction({
  name: 'list_recipes',
  displayName: 'List Recipes',
  description: 'List recipes belonging to the authenticated Workato workspace.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false }),
    folder_id: Property.Number({ displayName: 'Folder ID', required: false }),
  },
  async run(context) {
    return workatoRequest(context.auth, 'GET', '/recipes', context.propsValue as Record<string, unknown>)
  },
})

const getRecipe = createAction({
  name: 'get_recipe',
  displayName: 'Get Recipe',
  description: 'Get Workato recipe details.',
  requireAuth: true,
  props: {
    recipeId: Property.Number({ displayName: 'Recipe ID', required: true }),
    includeTags: Property.Checkbox({ displayName: 'Include Tags', required: false }),
  },
  async run(context) {
    const { recipeId, includeTags } = context.propsValue as { recipeId: number; includeTags?: boolean }
    return workatoRequest(context.auth, 'GET', `/recipes/${recipeId}`, includeTags ? { 'includes[]': 'tags' } : undefined)
  },
})

function recipeLifecycle(name: string, displayName: string, method: string, suffix: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      recipeId: Property.Number({ displayName: 'Recipe ID', required: true }),
    },
    async run(context) {
      const { recipeId } = context.propsValue as { recipeId: number }
      return workatoRequest(context.auth, method, `/recipes/${recipeId}${suffix}`)
    },
  })
}

const createRecipe = createAction({
  name: 'create_recipe',
  displayName: 'Create Recipe',
  description: 'Create a Workato recipe from a recipe payload.',
  requireAuth: true,
  props: {
    recipe: Property.Json({ displayName: 'Recipe Payload', description: 'Object under the Workato recipe key.', required: true }),
  },
  async run(context) {
    const { recipe } = context.propsValue as { recipe: Record<string, unknown> }
    return workatoRequest(context.auth, 'POST', '/recipes', undefined, { recipe })
  },
})

const updateRecipe = createAction({
  name: 'update_recipe',
  displayName: 'Update Recipe',
  description: 'Update a stopped Workato recipe.',
  requireAuth: true,
  props: {
    recipeId: Property.Number({ displayName: 'Recipe ID', required: true }),
    recipe: Property.Json({ displayName: 'Recipe Payload', required: true }),
  },
  async run(context) {
    const { recipeId, recipe } = context.propsValue as { recipeId: number; recipe: Record<string, unknown> }
    return workatoRequest(context.auth, 'PUT', `/recipes/${recipeId}`, undefined, { recipe })
  },
})

const listJobs = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List jobs for a Workato recipe.',
  requireAuth: true,
  props: {
    recipeId: Property.Number({ displayName: 'Recipe ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false }),
    per_page: Property.Number({ displayName: 'Per Page', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    const { recipeId, ...query } = context.propsValue as { recipeId: number } & Record<string, unknown>
    return workatoRequest(context.auth, 'GET', `/recipes/${recipeId}/jobs`, query)
  },
})

const getJob = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get details for a Workato job.',
  requireAuth: true,
  props: {
    recipeId: Property.Number({ displayName: 'Recipe ID', required: true }),
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const { recipeId, jobId } = context.propsValue as { recipeId: number; jobId: string }
    return workatoRequest(context.auth, 'GET', `/recipes/${recipeId}/jobs/${encodeURIComponent(jobId)}`)
  },
})

const repeatJobs = createAction({
  name: 'repeat_jobs',
  displayName: 'Repeat Jobs',
  description: 'Repeat up to 25 retained Workato jobs by master job ID.',
  requireAuth: true,
  props: {
    recipeId: Property.Number({ displayName: 'Recipe ID', required: true }),
    jobIds: Property.Array({ displayName: 'Master Job IDs', required: true }),
  },
  async run(context) {
    const { recipeId, jobIds } = context.propsValue as { recipeId: number; jobIds: string[] }
    return workatoRequest(context.auth, 'POST', `/recipes/${recipeId}/repeat_jobs`, undefined, { job_ids: jobIds })
  },
})

export const workato = createPiece({
  displayName: 'Workato',
  description: 'Manage Workato recipes and jobs through the Developer API.',
  logoUrl: 'https://weavz.io/integrations/workato.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.DEVELOPER_TOOLS],
  auth,
  actions: [
    listRecipes,
    getRecipe,
    createRecipe,
    updateRecipe,
    recipeLifecycle('start_recipe', 'Start Recipe', 'PUT', '/start', 'Start a Workato recipe.'),
    recipeLifecycle('stop_recipe', 'Stop Recipe', 'PUT', '/stop', 'Stop a Workato recipe.'),
    recipeLifecycle('delete_recipe', 'Delete Recipe', 'DELETE', '', 'Delete a Workato recipe.'),
    recipeLifecycle('reset_recipe_trigger', 'Reset Recipe Trigger', 'POST', '/reset_trigger', 'Reset a Workato recipe trigger.'),
    recipeLifecycle('poll_recipe_now', 'Poll Recipe Now', 'POST', '/poll_now', 'Activate a polling trigger for a Workato recipe.'),
    listJobs,
    getJob,
    repeatJobs,
  ],
  triggers: [],
})
