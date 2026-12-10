import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.doppler.com/v3'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function appendQuery(path: string, query: JsonObject = {}): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) params.append(key, String(item))
      }
      continue
    }
    params.set(key, String(value))
  }
  const suffix = params.toString()
  if (!suffix) return path
  return `${path}${path.includes('?') ? '&' : '?'}${suffix}`
}

function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  if (typeof value !== 'string') return []
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  throw new Error(`${label} must be a JSON object.`)
}

function secretNamesFromResponse(response: unknown): string[] {
  if (Array.isArray(response)) return response.map((item) => String(item ?? '')).filter(Boolean)
  if (!response || typeof response !== 'object') return []
  const value = response as JsonObject
  if (Array.isArray(value.names)) return value.names.map((item) => String(item ?? '')).filter(Boolean)
  if (Array.isArray(value.secrets)) return value.secrets.map((item) => String((item as JsonObject)?.name ?? item ?? '')).filter(Boolean)
  if (value.secrets && typeof value.secrets === 'object') return Object.keys(value.secrets)
  return []
}

async function dopplerRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Doppler API token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Doppler API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Doppler projects visible to the token.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { page, perPage } = context.propsValue as { page?: number; perPage?: number }
    return dopplerRequest(context.auth, appendQuery('/projects', { page: page ?? 1, per_page: perPage ?? 20 }))
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Retrieve a Doppler project by slug or ID.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', description: 'Project slug or ID.', required: true }),
  },
  async run(context) {
    const { project } = context.propsValue as { project: string }
    return dopplerRequest(context.auth, appendQuery('/projects/project', { project }))
  },
})

const listConfigsAction = createAction({
  name: 'list_configs',
  displayName: 'List Configs',
  description: 'List configs in a Doppler project.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    environment: Property.ShortText({ displayName: 'Environment', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as { project: string; environment?: string; page?: number; perPage?: number }
    return dopplerRequest(context.auth, appendQuery('/configs', {
      project: props.project,
      environment: props.environment,
      page: props.page ?? 1,
      per_page: props.perPage ?? 20,
    }))
  },
})

const listSecretNamesAction = createAction({
  name: 'list_secret_names',
  displayName: 'List Secret Names',
  description: 'List secret names for a project config without returning secret values.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    config: Property.ShortText({ displayName: 'Config', required: true }),
    includeDynamicSecrets: Property.Checkbox({ displayName: 'Include Dynamic Secrets', required: false, defaultValue: false }),
    includeManagedSecrets: Property.Checkbox({ displayName: 'Include Managed Secrets', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { project: string; config: string; includeDynamicSecrets?: boolean; includeManagedSecrets?: boolean }
    return dopplerRequest(context.auth, appendQuery('/configs/config/secrets/names', {
      project: props.project,
      config: props.config,
      include_dynamic_secrets: props.includeDynamicSecrets === true,
      include_managed_secrets: props.includeManagedSecrets === true,
    }))
  },
})

const getSecretAction = createAction({
  name: 'get_secret',
  displayName: 'Get Secret',
  description: 'Retrieve one Doppler secret value by exact name. Requires confirmation because the response can contain sensitive data.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    config: Property.ShortText({ displayName: 'Config', required: true }),
    name: Property.ShortText({ displayName: 'Secret Name', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type ACCESS_SECRET to retrieve the secret value.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { project: string; config: string; name: string; confirmation: string }
    if (props.confirmation !== 'ACCESS_SECRET') throw new Error('Type ACCESS_SECRET to retrieve a Doppler secret value.')
    return dopplerRequest(context.auth, appendQuery('/configs/config/secret', {
      project: props.project,
      config: props.config,
      name: props.name,
    }))
  },
})

const getSecretsAction = createAction({
  name: 'get_secrets',
  displayName: 'Get Secret Values',
  description: 'Retrieve selected Doppler secret values. Broad reads require explicit all-secrets opt-in and confirmation.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', description: 'Not required when using a config-scoped service token.', required: false }),
    config: Property.ShortText({ displayName: 'Config', description: 'Not required when using a config-scoped service token.', required: false }),
    secretNames: Property.LongText({ displayName: 'Secret Names', description: 'Comma-separated names to return. Leave empty only when Include All Secrets is enabled.', required: false }),
    includeAllSecrets: Property.Checkbox({ displayName: 'Include All Secrets', required: false, defaultValue: false }),
    includeDynamicSecrets: Property.Checkbox({ displayName: 'Include Dynamic Secrets', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type ACCESS_SECRETS to retrieve values.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as {
      project?: string
      config?: string
      secretNames?: string
      includeAllSecrets?: boolean
      includeDynamicSecrets?: boolean
      confirmation: string
    }
    if (props.confirmation !== 'ACCESS_SECRETS') throw new Error('Type ACCESS_SECRETS to retrieve Doppler secret values.')
    const names = toStringList(props.secretNames)
    if (names.length === 0 && props.includeAllSecrets !== true) {
      throw new Error('Provide Secret Names or enable Include All Secrets before retrieving secret values.')
    }
    return dopplerRequest(context.auth, appendQuery('/configs/config/secrets', compact({
      project: props.project,
      config: props.config,
      secrets: names.length > 0 ? names.join(',') : undefined,
      include_dynamic_secrets: props.includeDynamicSecrets === true,
    })))
  },
})

const updateSecretsAction = createAction({
  name: 'update_secrets',
  displayName: 'Update Secrets',
  description: 'Create or update secrets in a Doppler config. Requires exact confirmation.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    config: Property.ShortText({ displayName: 'Config', required: true }),
    secrets: Property.Json({ displayName: 'Secrets', description: 'JSON object of secret names to values.', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type WRITE_SECRETS to update secrets.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { project: string; config: string; secrets: unknown; confirmation: string }
    if (props.confirmation !== 'WRITE_SECRETS') throw new Error('Type WRITE_SECRETS to update Doppler secrets.')
    return dopplerRequest(context.auth, '/configs/config/secrets', 'POST', {
      project: props.project,
      config: props.config,
      secrets: parseJsonObject(props.secrets, 'Secrets'),
    })
  },
})

const deleteSecretAction = createAction({
  name: 'delete_secret',
  displayName: 'Delete Secret',
  description: 'Delete one Doppler secret by exact project, config, and name.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    config: Property.ShortText({ displayName: 'Config', required: true }),
    name: Property.ShortText({ displayName: 'Secret Name', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE_SECRET to delete this secret.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { project: string; config: string; name: string; confirmation: string }
    if (props.confirmation !== 'DELETE_SECRET') throw new Error('Type DELETE_SECRET to delete a Doppler secret.')
    return dopplerRequest(context.auth, appendQuery('/configs/config/secret', {
      project: props.project,
      config: props.config,
      name: props.name,
    }), 'DELETE')
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Doppler webhooks for a project.',
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
  },
  async run(context) {
    const { project } = context.propsValue as { project: string }
    return dopplerRequest(context.auth, appendQuery('/webhooks', { project }))
  },
})

async function fetchSecretNameSet(context: { auth: unknown; propsValue: unknown }): Promise<string[]> {
  const props = context.propsValue as { project: string; config: string; includeManagedSecrets?: boolean }
  const response = await dopplerRequest(context.auth, appendQuery('/configs/config/secrets/names', {
    project: props.project,
    config: props.config,
    include_dynamic_secrets: false,
    include_managed_secrets: props.includeManagedSecrets === true,
  }))
  return secretNamesFromResponse(response).sort()
}

const secretNamesChangedTrigger = createTrigger({
  name: 'secret_names_changed',
  displayName: 'Secret Names Changed',
  description: 'Triggers when secret names are added or removed in a Doppler config. Secret values are never fetched.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    project: Property.ShortText({ displayName: 'Project', required: true }),
    config: Property.ShortText({ displayName: 'Config', required: true }),
    includeManagedSecrets: Property.Checkbox({ displayName: 'Include Managed Secrets', required: false, defaultValue: false }),
  },
  sampleData: {
    project: 'api',
    config: 'prd',
    name: 'DATABASE_URL',
    change: 'added',
  },
  async onEnable(context) {
    await context.store.put('secretNames', JSON.stringify(await fetchSecretNameSet(context)))
  },
  async onDisable(context) {
    await context.store.delete('secretNames')
  },
  async run(context) {
    const props = context.propsValue as { project: string; config: string }
    const previous = new Set(JSON.parse(((await context.store.get('secretNames')) as string | null) ?? '[]') as string[])
    const current = await fetchSecretNameSet(context)
    const currentSet = new Set(current)
    await context.store.put('secretNames', JSON.stringify(current))
    const events: JsonObject[] = []
    for (const name of current) {
      if (!previous.has(name)) events.push({ project: props.project, config: props.config, name, change: 'added' })
    }
    for (const name of previous) {
      if (!currentSet.has(name)) events.push({ project: props.project, config: props.config, name, change: 'removed' })
    }
    return events
  },
})

export const doppler = createPiece({
  displayName: 'Doppler',
  description: 'SecretOps platform for projects, configs, secrets, and delivery webhooks',
  logoUrl: 'https://www.doppler.com/brand',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Doppler API Token',
    description: 'A Doppler bearer token. Use the least-privileged token type that fits the action.',
    required: true,
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    listConfigsAction,
    listSecretNamesAction,
    getSecretAction,
    getSecretsAction,
    updateSecretsAction,
    deleteSecretAction,
    listWebhooksAction,
  ],
  triggers: [secretNamesChangedTrigger],
})
