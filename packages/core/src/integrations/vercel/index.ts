import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.vercel.com'

type VercelRequestBody = Record<string, unknown> | unknown[]

const deploymentWebhookEvents = [
  'deployment.created',
  'deployment.error',
  'deployment.canceled',
  'deployment.succeeded',
  'deployment.ready',
  'deployment.promoted',
  'deployment.checks.failed',
  'deployment.checks.succeeded',
]

function vercelToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  if (auth && typeof auth === 'object') {
    const value = auth as Record<string, unknown>
    if (typeof value.secret_text === 'string') return value.secret_text
    if (typeof value.access_token === 'string') return value.access_token
  }
  throw new Error('Vercel access token is missing')
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
      }
    } else {
      params.set(key, String(value))
    }
  }
  const query = params.toString()
  if (!query) return path
  return `${path}${path.includes('?') ? '&' : '?'}${query}`
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function cleanBody(body: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function teamQuery(props: { teamId?: string; slug?: string }): Record<string, unknown> {
  return { teamId: props.teamId, slug: props.slug }
}

async function vercelRequest(
  token: string,
  path: string,
  method = 'GET',
  body?: VercelRequestBody,
  queryParams?: Record<string, unknown>,
) {
  if (!path.startsWith('/')) throw new Error('Vercel API path must start with /')
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  }
  const hasBody = body !== undefined && method !== 'GET'
  if (hasBody) headers['Content-Type'] = 'application/json'

  const response = await fetch(`${BASE_URL}${appendQuery(path, queryParams)}`, {
    method,
    headers,
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Vercel API error (${response.status}): ${text}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function arrayValue(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map((item) => String(item)).filter(Boolean)
}

function webhookEventType(body: Record<string, unknown>): string {
  return typeof body.type === 'string' ? body.type : ''
}

function webhookDedupeKey(body: Record<string, unknown>): string {
  const payload = body.payload && typeof body.payload === 'object' ? body.payload as Record<string, unknown> : {}
  const payloadId = payload.id ?? payload.uid ?? payload.deploymentId ?? payload.projectId ?? payload.name
  return String(body.id ?? `${webhookEventType(body) || 'event'}:${body.createdAt ?? payloadId ?? 'unknown'}`)
}

function withWebhookMetadata(body: Record<string, unknown>, headers?: Record<string, unknown>) {
  return {
    ...body,
    _dedupe_key: webhookDedupeKey(body),
    _signature_header_present: Boolean(headers?.['x-vercel-signature'] ?? headers?.['X-Vercel-Signature']),
  }
}

async function enableWebhookTrigger(context: any, defaultEvents: string[]) {
  const props = context.propsValue as {
    autoCreateWebhook?: boolean
    events?: string[]
    projectIds?: string[]
    teamId?: string
    slug?: string
  }
  await context.store.put('webhookUrl', context.webhookUrl)
  if (!props.autoCreateWebhook) return

  const webhook = await vercelRequest(
    vercelToken(context.auth),
    '/v1/webhooks',
    'POST',
    cleanBody({
      url: context.webhookUrl,
      events: props.events?.length ? props.events : defaultEvents,
      projectIds: props.projectIds?.length ? props.projectIds : undefined,
    }),
    teamQuery(props),
  ) as Record<string, unknown>
  await context.store.put('autoCreatedWebhook', true)
  if (typeof webhook.id === 'string') await context.store.put('webhookId', webhook.id)
  if (typeof webhook.secret === 'string') await context.store.put('webhookSecret', webhook.secret)
}

async function disableWebhookTrigger(context: any) {
  const autoCreatedWebhook = await context.store.get('autoCreatedWebhook') as boolean | null
  const webhookId = await context.store.get('webhookId') as string | null
  const props = context.propsValue as { teamId?: string; slug?: string }
  try {
    if (autoCreatedWebhook && webhookId) {
      await vercelRequest(vercelToken(context.auth), `/v1/webhooks/${encodeSegment(webhookId)}`, 'DELETE', undefined, teamQuery(props))
    }
  } finally {
    await context.store.delete('autoCreatedWebhook')
    await context.store.delete('webhookId')
    await context.store.delete('webhookSecret')
    await context.store.delete('webhookUrl')
  }
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List projects for the authenticated user or team',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', description: 'Optional team ID to scope the request', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    since: Property.Number({ displayName: 'Since', description: 'Pagination timestamp from a previous response', required: false }),
    until: Property.Number({ displayName: 'Until', description: 'Pagination timestamp from a previous response', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { teamId?: string; slug?: string; limit?: number; since?: number; until?: number }
    return vercelRequest(vercelToken(context.auth), '/v9/projects', 'GET', undefined, {
      ...teamQuery(props),
      limit: props.limit,
      since: props.since,
      until: props.until,
    })
  },
})

const getProjectAction = createAction({
  name: 'get_project',
  displayName: 'Get Project',
  description: 'Get details of a specific project by ID or name',
  requireAuth: true,
  props: {
    idOrName: Property.ShortText({ displayName: 'Project ID or Name', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { idOrName: string; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), `/v9/projects/${encodeSegment(props.idOrName)}`, 'GET', undefined, teamQuery(props))
  },
})

const listDeploymentsAction = createAction({
  name: 'list_deployments',
  displayName: 'List Deployments',
  description: 'List deployments for the authenticated user or team',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID or Name', description: 'Filter by project ID or name', required: false }),
    projectIds: Property.Array({ displayName: 'Project IDs', description: 'Optional list of project IDs to filter by', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    state: Property.ShortText({ displayName: 'State', description: 'Comma-separated states such as BUILDING,READY', required: false }),
    target: Property.StaticDropdown({
      displayName: 'Target',
      required: false,
      options: {
        options: [
          { label: 'Production', value: 'production' },
          { label: 'Preview', value: 'preview' },
        ],
      },
    }),
    branch: Property.ShortText({ displayName: 'Branch', required: false }),
    sha: Property.ShortText({ displayName: 'Commit SHA', required: false }),
    since: Property.Number({ displayName: 'Since', description: 'JavaScript timestamp', required: false }),
    until: Property.Number({ displayName: 'Until', description: 'JavaScript timestamp', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      projectId?: string
      projectIds?: string[]
      teamId?: string
      slug?: string
      limit?: number
      state?: string
      target?: string
      branch?: string
      sha?: string
      since?: number
      until?: number
    }
    return vercelRequest(vercelToken(context.auth), '/v6/deployments', 'GET', undefined, {
      projectId: props.projectId,
      projectIds: props.projectIds,
      ...teamQuery(props),
      limit: props.limit,
      state: props.state,
      target: props.target,
      branch: props.branch,
      sha: props.sha,
      since: props.since,
      until: props.until,
    })
  },
})

const createDeploymentAction = createAction({
  name: 'create_deployment',
  displayName: 'Create Deployment',
  description: 'Create a Vercel deployment from a git source, previous deployment, or request body',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Deployment Name', required: true }),
    project: Property.ShortText({ displayName: 'Project Name', description: 'Project name to associate with the deployment', required: false }),
    deploymentId: Property.ShortText({ displayName: 'Deployment ID', description: 'Optional previous deployment ID to redeploy', required: false }),
    target: Property.StaticDropdown({
      displayName: 'Target',
      required: false,
      options: {
        options: [
          { label: 'Production', value: 'production' },
          { label: 'Preview', value: 'preview' },
          { label: 'Staging', value: 'staging' },
        ],
      },
    }),
    gitSource: Property.Json({ displayName: 'Git Source', description: 'Git source object accepted by Vercel', required: false }),
    gitMetadata: Property.Json({ displayName: 'Git Metadata', required: false }),
    projectSettings: Property.Json({ displayName: 'Project Settings', required: false }),
    meta: Property.Json({ displayName: 'Meta', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      name: string
      project?: string
      deploymentId?: string
      target?: string
      gitSource?: unknown
      gitMetadata?: unknown
      projectSettings?: unknown
      meta?: unknown
      teamId?: string
      slug?: string
    }
    return vercelRequest(vercelToken(context.auth), '/v13/deployments', 'POST', cleanBody({
      name: props.name,
      project: props.project,
      deploymentId: props.deploymentId,
      target: props.target,
      gitSource: props.gitSource,
      gitMetadata: props.gitMetadata,
      projectSettings: props.projectSettings,
      meta: props.meta,
    }), teamQuery(props))
  },
})

const getDeploymentAction = createAction({
  name: 'get_deployment',
  displayName: 'Get Deployment',
  description: 'Get details of a deployment by ID or URL',
  requireAuth: true,
  props: {
    idOrUrl: Property.ShortText({ displayName: 'Deployment ID or URL', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { idOrUrl: string; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), `/v13/deployments/${encodeSegment(props.idOrUrl)}`, 'GET', undefined, teamQuery(props))
  },
})

const cancelDeploymentAction = createAction({
  name: 'cancel_deployment',
  displayName: 'Cancel Deployment',
  description: 'Cancel a deployment that is currently building',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Deployment ID', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { id: string; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), `/v12/deployments/${encodeSegment(props.id)}/cancel`, 'PATCH', {}, teamQuery(props))
  },
})

const deleteDeploymentAction = createAction({
  name: 'delete_deployment',
  displayName: 'Delete Deployment',
  description: 'Delete a deployment by deployment ID or deployment URL',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Deployment ID', description: 'Required unless URL is provided', required: false }),
    url: Property.ShortText({ displayName: 'Deployment URL', description: 'If provided, Vercel ignores the deployment ID', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { id?: string; url?: string; teamId?: string; slug?: string }
    if (!props.id && !props.url) throw new Error('Deployment ID or URL is required')
    return vercelRequest(vercelToken(context.auth), `/v13/deployments/${encodeSegment(props.id || 'by-url')}`, 'DELETE', undefined, {
      url: props.url,
      ...teamQuery(props),
    })
  },
})

const listDomainsAction = createAction({
  name: 'list_domains',
  displayName: 'List Account Domains',
  description: 'List domains registered for the authenticated user or team',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    since: Property.Number({ displayName: 'Since', description: 'JavaScript timestamp', required: false }),
    until: Property.Number({ displayName: 'Until', description: 'JavaScript timestamp', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { teamId?: string; slug?: string; limit?: number; since?: number; until?: number }
    return vercelRequest(vercelToken(context.auth), '/v5/domains', 'GET', undefined, {
      ...teamQuery(props),
      limit: props.limit,
      since: props.since,
      until: props.until,
    })
  },
})

const getDomainAction = createAction({
  name: 'get_domain',
  displayName: 'Get Account Domain',
  description: 'Get account-level domain information',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { domain: string; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), `/v5/domains/${encodeSegment(props.domain)}`, 'GET', undefined, teamQuery(props))
  },
})

const addAccountDomainAction = createAction({
  name: 'add_account_domain',
  displayName: 'Add Account Domain',
  description: 'Add an existing apex domain to a Vercel account or team',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Domain Name', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), '/v7/domains', 'POST', { name: props.name, method: 'add' }, teamQuery(props))
  },
})

const listProjectDomainsAction = createAction({
  name: 'list_project_domains',
  displayName: 'List Project Domains',
  description: 'List domains associated with a Vercel project',
  requireAuth: true,
  props: {
    idOrName: Property.ShortText({ displayName: 'Project ID or Name', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
    target: Property.StaticDropdown({
      displayName: 'Target',
      required: false,
      options: {
        options: [
          { label: 'Production', value: 'production' },
          { label: 'Preview', value: 'preview' },
        ],
      },
    }),
    verified: Property.StaticDropdown({
      displayName: 'Verified',
      required: false,
      options: { options: [{ label: 'True', value: 'true' }, { label: 'False', value: 'false' }] },
    }),
    redirects: Property.StaticDropdown({
      displayName: 'Include Redirects',
      required: false,
      options: { options: [{ label: 'True', value: 'true' }, { label: 'False', value: 'false' }] },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    since: Property.Number({ displayName: 'Since', required: false }),
    until: Property.Number({ displayName: 'Until', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      idOrName: string
      teamId?: string
      slug?: string
      target?: string
      verified?: string
      redirects?: string
      limit?: number
      since?: number
      until?: number
    }
    return vercelRequest(vercelToken(context.auth), `/v9/projects/${encodeSegment(props.idOrName)}/domains`, 'GET', undefined, {
      ...teamQuery(props),
      target: props.target,
      verified: props.verified,
      redirects: props.redirects,
      limit: props.limit,
      since: props.since,
      until: props.until,
    })
  },
})

const addProjectDomainAction = createAction({
  name: 'add_project_domain',
  displayName: 'Add Project Domain',
  description: 'Add a domain to a Vercel project and return any verification challenge',
  requireAuth: true,
  props: {
    idOrName: Property.ShortText({ displayName: 'Project ID or Name', required: true }),
    name: Property.ShortText({ displayName: 'Domain Name', required: true }),
    gitBranch: Property.ShortText({ displayName: 'Git Branch', required: false }),
    customEnvironmentId: Property.ShortText({ displayName: 'Custom Environment ID', required: false }),
    redirect: Property.ShortText({ displayName: 'Redirect Target', required: false }),
    redirectStatusCode: Property.StaticDropdown({
      displayName: 'Redirect Status Code',
      required: false,
      options: {
        options: [
          { label: '301', value: '301' },
          { label: '302', value: '302' },
          { label: '307', value: '307' },
          { label: '308', value: '308' },
        ],
      },
    }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      idOrName: string
      name: string
      gitBranch?: string
      customEnvironmentId?: string
      redirect?: string
      redirectStatusCode?: string
      teamId?: string
      slug?: string
    }
    return vercelRequest(vercelToken(context.auth), `/v10/projects/${encodeSegment(props.idOrName)}/domains`, 'POST', cleanBody({
      name: props.name,
      gitBranch: props.gitBranch,
      customEnvironmentId: props.customEnvironmentId,
      redirect: props.redirect,
      redirectStatusCode: props.redirectStatusCode ? Number(props.redirectStatusCode) : undefined,
    }), teamQuery(props))
  },
})

const verifyProjectDomainAction = createAction({
  name: 'verify_project_domain',
  displayName: 'Verify Project Domain',
  description: 'Ask Vercel to verify a project domain after DNS challenge setup',
  requireAuth: true,
  props: {
    idOrName: Property.ShortText({ displayName: 'Project ID or Name', required: true }),
    domain: Property.ShortText({ displayName: 'Domain', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { idOrName: string; domain: string; teamId?: string; slug?: string }
    return vercelRequest(
      vercelToken(context.auth),
      `/v9/projects/${encodeSegment(props.idOrName)}/domains/${encodeSegment(props.domain)}/verify`,
      'POST',
      {},
      teamQuery(props),
    )
  },
})

const listProjectEnvVarsAction = createAction({
  name: 'list_project_env_vars',
  displayName: 'List Project Environment Variables',
  description: 'Retrieve environment variables for a Vercel project',
  requireAuth: true,
  props: {
    idOrName: Property.ShortText({ displayName: 'Project ID or Name', required: true }),
    gitBranch: Property.ShortText({ displayName: 'Git Branch', required: false }),
    customEnvironmentId: Property.ShortText({ displayName: 'Custom Environment ID', required: false }),
    customEnvironmentSlug: Property.ShortText({ displayName: 'Custom Environment Slug', required: false }),
    source: Property.ShortText({ displayName: 'Source', description: 'Optional API caller source such as vercel-cli:pull', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      idOrName: string
      gitBranch?: string
      customEnvironmentId?: string
      customEnvironmentSlug?: string
      source?: string
      teamId?: string
      slug?: string
    }
    return vercelRequest(vercelToken(context.auth), `/v10/projects/${encodeSegment(props.idOrName)}/env`, 'GET', undefined, {
      gitBranch: props.gitBranch,
      customEnvironmentId: props.customEnvironmentId,
      customEnvironmentSlug: props.customEnvironmentSlug,
      source: props.source,
      ...teamQuery(props),
    })
  },
})

const createProjectEnvVarAction = createAction({
  name: 'create_project_env_var',
  displayName: 'Create Project Environment Variable',
  description: 'Create or upsert a project environment variable',
  requireAuth: true,
  props: {
    idOrName: Property.ShortText({ displayName: 'Project ID or Name', required: true }),
    key: Property.ShortText({ displayName: 'Key', required: true }),
    value: Property.LongText({ displayName: 'Value', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Type',
      required: true,
      defaultValue: 'plain',
      options: {
        options: [
          { label: 'Plain', value: 'plain' },
          { label: 'Sensitive', value: 'sensitive' },
          { label: 'Encrypted', value: 'encrypted' },
          { label: 'Secret', value: 'secret' },
          { label: 'System', value: 'system' },
        ],
      },
    }),
    target: Property.Array({ displayName: 'Targets', description: 'Environment targets: production, preview, development', required: true, defaultValue: ['preview'] }),
    gitBranch: Property.ShortText({ displayName: 'Git Branch', description: 'Allowed when target is preview', required: false }),
    comment: Property.LongText({ displayName: 'Comment', required: false }),
    customEnvironmentIds: Property.Array({ displayName: 'Custom Environment IDs', required: false }),
    upsert: Property.Checkbox({ displayName: 'Upsert', description: 'Update existing variable with the same key instead of failing', required: false, defaultValue: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      idOrName: string
      key: string
      value: string
      type: string
      target: string[]
      gitBranch?: string
      comment?: string
      customEnvironmentIds?: string[]
      upsert?: boolean
      teamId?: string
      slug?: string
    }
    return vercelRequest(vercelToken(context.auth), `/v10/projects/${encodeSegment(props.idOrName)}/env`, 'POST', cleanBody({
      key: props.key,
      value: props.value,
      type: props.type || 'plain',
      target: props.target,
      gitBranch: props.gitBranch,
      comment: props.comment,
      customEnvironmentIds: props.customEnvironmentIds,
    }), {
      upsert: props.upsert ? 'true' : undefined,
      ...teamQuery(props),
    })
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List account webhooks for the authenticated user or team',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { projectId?: string; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), '/v1/webhooks', 'GET', undefined, { projectId: props.projectId, ...teamQuery(props) })
  },
})

const getWebhookAction = createAction({
  name: 'get_webhook',
  displayName: 'Get Webhook',
  description: 'Get a Vercel account webhook by ID',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { id: string; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), `/v1/webhooks/${encodeSegment(props.id)}`, 'GET', undefined, teamQuery(props))
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Vercel account webhook for one or more events',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    events: Property.Array({ displayName: 'Events', description: 'Vercel webhook event names', required: true, defaultValue: ['deployment.ready'] }),
    projectIds: Property.Array({ displayName: 'Project IDs', description: 'Optional project scope', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { url: string; events: string[]; projectIds?: string[]; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), '/v1/webhooks', 'POST', cleanBody({
      url: props.url,
      events: props.events,
      projectIds: props.projectIds,
    }), teamQuery(props))
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Vercel account webhook by ID',
  requireAuth: true,
  props: {
    id: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { id: string; teamId?: string; slug?: string }
    return vercelRequest(vercelToken(context.auth), `/v1/webhooks/${encodeSegment(props.id)}`, 'DELETE', undefined, teamQuery(props))
  },
})

const triggerDeployHookAction = createAction({
  name: 'trigger_deploy_hook',
  displayName: 'Trigger Deploy Hook',
  description: 'POST to a Vercel Deploy Hook URL to trigger a git-backed deployment',
  requireAuth: false,
  props: {
    deployHookUrl: Property.ShortText({ displayName: 'Deploy Hook URL', required: true }),
  },
  async run(context) {
    const { deployHookUrl } = context.propsValue as unknown as { deployHookUrl: string }
    const response = await fetch(deployHookUrl, { method: 'POST' })
    const text = await response.text()
    if (!response.ok) throw new Error(`Vercel Deploy Hook error (${response.status}): ${text}`)
    if (!text) return { success: true }
    try {
      return JSON.parse(text)
    } catch {
      return { body: text }
    }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Vercel REST API call under https://api.vercel.com',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path such as /v9/projects or /v13/deployments/{id}', required: true }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, queryParams, body } = context.propsValue as unknown as {
      method: string
      path: string
      queryParams?: Record<string, unknown>
      body?: VercelRequestBody
    }
    return vercelRequest(vercelToken(context.auth), path, method, body, queryParams)
  },
})

const deploymentStatusChangedTrigger = createTrigger({
  name: 'deployment_status_changed',
  displayName: 'Deployment Status Changed',
  description: 'Polls Vercel deployments and triggers when a deployment appears or changes state after the initial baseline',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID or Name', description: 'Optional project filter', required: false }),
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
    target: Property.StaticDropdown({
      displayName: 'Target',
      required: false,
      options: {
        options: [
          { label: 'Production', value: 'production' },
          { label: 'Preview', value: 'preview' },
        ],
      },
    }),
  },
  sampleData: {
    uid: 'dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa',
    name: 'docs',
    projectId: 'prj_123',
    state: 'READY',
    previousState: 'BUILDING',
    url: 'docs-9jaeg38me.vercel.app',
    _dedupe_key: 'dpl_2euZBFqxYdDMDG1jTrHFnNZ2eUVa:READY:1609492210000',
  },
  async onEnable(context) {
    await context.store.delete('deploymentStates')
  },
  async onDisable(context) {
    await context.store.delete('deploymentStates')
  },
  async run(context) {
    const props = context.propsValue as unknown as { projectId?: string; teamId?: string; slug?: string; target?: string }
    const previous = await context.store.get('deploymentStates') as Record<string, string> | null
    const hasBaseline = Boolean(previous)
    const result = await vercelRequest(vercelToken(context.auth), '/v6/deployments', 'GET', undefined, {
      projectId: props.projectId,
      ...teamQuery(props),
      target: props.target,
      limit: 100,
    }) as { deployments?: Array<Record<string, unknown>> }
    const deployments = result.deployments ?? []
    const nextStates: Record<string, string> = {}
    const changes: Array<Record<string, unknown>> = []
    for (const deployment of deployments) {
      const id = String(deployment.uid ?? deployment.id ?? deployment.url ?? '')
      if (!id) continue
      const state = String(deployment.state ?? deployment.readyState ?? deployment.status ?? '')
      if (!state) continue
      nextStates[id] = state
      const previousState = previous?.[id]
      if (hasBaseline && previousState !== state) {
        changes.push({
          ...deployment,
          previousState: previousState ?? null,
          _dedupe_key: `${id}:${state}:${deployment.updatedAt ?? deployment.ready ?? deployment.createdAt ?? deployment.created ?? state}`,
        })
      }
    }
    await context.store.put('deploymentStates', nextStates)
    return changes
  },
})

const webhookInstructions = `## Setup Instructions

Use automatic setup when possible. If you configure the webhook in Vercel manually, set the endpoint URL to:

\`{{webhookUrl}}\`

Vercel signs webhook requests with the \`x-vercel-signature\` header. Weavz currently receives parsed trigger payloads on this webhook path, so this integration records whether the signature header was present but does not perform raw-body signature verification.
`

const webhookProps = (defaultEvents: string[]) => ({
  instructions: Property.MarkDown({ value: webhookInstructions }),
  autoCreateWebhook: Property.Checkbox({
    displayName: 'Create Vercel Webhook Automatically',
    description: 'Create the Vercel account webhook on enable and delete it on disable',
    required: false,
    defaultValue: false,
  }),
  events: Property.Array({ displayName: 'Events', description: 'Vercel webhook events to register when automatic setup is enabled', required: false, defaultValue: defaultEvents }),
  projectIds: Property.Array({ displayName: 'Project IDs', description: 'Optional project scope for automatic webhook setup', required: false }),
  teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
  slug: Property.ShortText({ displayName: 'Team Slug', required: false }),
})

const webhookEventReceivedTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receives any Vercel account webhook event',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps(['deployment.ready']),
  sampleData: {
    id: 'evt_123',
    type: 'deployment.ready',
    createdAt: 1767196800000,
    payload: { id: 'dpl_123', name: 'docs', url: 'docs.vercel.app' },
    region: 'iad1',
  },
  async onEnable(context) {
    await enableWebhookTrigger(context, ['deployment.ready'])
  },
  async onDisable(context) {
    await disableWebhookTrigger(context)
  },
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    return [withWebhookMetadata(body, context.payload.headers as Record<string, unknown> | undefined)]
  },
})

const deploymentWebhookEventReceivedTrigger = createTrigger({
  name: 'deployment_webhook_event_received',
  displayName: 'Deployment Webhook Event Received',
  description: 'Receives Vercel deployment webhook events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps(deploymentWebhookEvents),
  sampleData: {
    id: 'evt_123',
    type: 'deployment.ready',
    createdAt: 1767196800000,
    payload: { id: 'dpl_123', name: 'docs', url: 'docs.vercel.app' },
    region: 'iad1',
  },
  async onEnable(context) {
    await enableWebhookTrigger(context, deploymentWebhookEvents)
  },
  async onDisable(context) {
    await disableWebhookTrigger(context)
  },
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const type = webhookEventType(body)
    if (type.startsWith('deployment.') || type.startsWith('deployment-') || type === 'deployment') {
      return [withWebhookMetadata(body, context.payload.headers as Record<string, unknown> | undefined)]
    }
    return []
  },
})

const projectWebhookEventReceivedTrigger = createTrigger({
  name: 'project_webhook_event_received',
  displayName: 'Project Webhook Event Received',
  description: 'Receives Vercel project webhook events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps(['project.created', 'project.removed', 'project.renamed']),
  sampleData: {
    id: 'evt_456',
    type: 'project.created',
    createdAt: 1767196800000,
    payload: { id: 'prj_123', name: 'docs' },
    region: 'iad1',
  },
  async onEnable(context) {
    await enableWebhookTrigger(context, ['project.created', 'project.removed', 'project.renamed'])
  },
  async onDisable(context) {
    await disableWebhookTrigger(context)
  },
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const type = webhookEventType(body)
    if (type.startsWith('project.') || type.startsWith('project-')) {
      return [withWebhookMetadata(body, context.payload.headers as Record<string, unknown> | undefined)]
    }
    return []
  },
})

const domainWebhookEventReceivedTrigger = createTrigger({
  name: 'domain_webhook_event_received',
  displayName: 'Domain Webhook Event Received',
  description: 'Receives Vercel account and project domain webhook events',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: webhookProps(['domain.created', 'domain.dns.records.changed', 'project.domain.verified', 'project.domain.unverified']),
  sampleData: {
    id: 'evt_789',
    type: 'project.domain.verified',
    createdAt: 1767196800000,
    payload: { name: 'www.example.com', projectId: 'prj_123' },
    region: 'iad1',
  },
  async onEnable(context) {
    await enableWebhookTrigger(context, ['domain.created', 'domain.dns.records.changed', 'project.domain.verified', 'project.domain.unverified'])
  },
  async onDisable(context) {
    await disableWebhookTrigger(context)
  },
  async run(context) {
    const body = context.payload.body as Record<string, unknown>
    const type = webhookEventType(body)
    if (type.startsWith('domain.') || type.startsWith('domain-') || type.startsWith('project.domain.')) {
      return [withWebhookMetadata(body, context.payload.headers as Record<string, unknown> | undefined)]
    }
    return []
  },
})

export const vercel = createPiece({
  displayName: 'Vercel',
  description: 'Cloud platform for frontend deployment, domains, environment variables, and deployment automation',
  logoUrl: 'https://cdn.activepieces.com/pieces/vercel.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your Vercel personal access token or OAuth token',
    required: true,
  }),
  actions: [
    listProjectsAction,
    getProjectAction,
    listDeploymentsAction,
    createDeploymentAction,
    getDeploymentAction,
    cancelDeploymentAction,
    deleteDeploymentAction,
    listDomainsAction,
    getDomainAction,
    addAccountDomainAction,
    listProjectDomainsAction,
    addProjectDomainAction,
    verifyProjectDomainAction,
    listProjectEnvVarsAction,
    createProjectEnvVarAction,
    listWebhooksAction,
    getWebhookAction,
    createWebhookAction,
    deleteWebhookAction,
    triggerDeployHookAction,
    customApiCallAction,
  ],
  triggers: [
    deploymentStatusChangedTrigger,
    webhookEventReceivedTrigger,
    deploymentWebhookEventReceivedTrigger,
    projectWebhookEventReceivedTrigger,
    domainWebhookEventReceivedTrigger,
  ],
})
