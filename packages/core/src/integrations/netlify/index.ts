import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.netlify.com/api/v1'
const CONFIRM_CREATE_DEPLOY = 'CREATE_DEPLOY'
const CONFIRM_CANCEL_DEPLOY = 'CANCEL_DEPLOY'
const CONFIRM_DELETE_DNS_RECORD = 'DELETE_DNS_RECORD'

type JsonObject = Record<string, unknown>

function netlifyToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  if (auth && typeof auth === 'object') {
    const value = auth as JsonObject
    if (typeof value.secret_text === 'string') return value.secret_text
    if (typeof value.access_token === 'string') return value.access_token
  }
  throw new Error('Netlify access token is missing.')
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function compact(body: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => {
    if (value === undefined || value === null || value === '') return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
}

function csv(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const values = String(value).split(/[\n,]/).map(item => item.trim()).filter(Boolean)
  return values.length ? values : undefined
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
    } else {
      params.set(key, String(value))
    }
  }
  const search = params.toString()
  return search ? `${path}${path.includes('?') ? '&' : '?'}${search}` : path
}

async function netlifyRequest(token: string, path: string, method = 'GET', body?: JsonObject | JsonObject[], query?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Netlify API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List Netlify sites with optional name/filter pagination.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    filter: Property.ShortText({ displayName: 'Filter', description: 'Optional Netlify API filter.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name?: string; filter?: string; page?: number; perPage?: number }
    return netlifyRequest(netlifyToken(context.auth), '/sites', 'GET', undefined, {
      name: props.name,
      filter: props.filter,
      page: props.page ?? 1,
      per_page: props.perPage ?? 20,
    })
  },
})

const getSiteAction = createAction({
  name: 'get_site',
  displayName: 'Get Site',
  description: 'Get one Netlify site by site ID.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  async run(context) {
    const { siteId } = context.propsValue as unknown as { siteId: string }
    return netlifyRequest(netlifyToken(context.auth), `/sites/${encodeSegment(siteId)}`)
  },
})

const listSiteDeploysAction = createAction({
  name: 'list_site_deploys',
  displayName: 'List Site Deploys',
  description: 'List deploys for one Netlify site.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { siteId: string; page?: number; perPage?: number }
    return netlifyRequest(netlifyToken(context.auth), `/sites/${encodeSegment(props.siteId)}/deploys`, 'GET', undefined, {
      page: props.page ?? 1,
      per_page: props.perPage ?? 20,
    })
  },
})

const getDeployAction = createAction({
  name: 'get_deploy',
  displayName: 'Get Deploy',
  description: 'Get a Netlify deploy by deploy ID.',
  requireAuth: true,
  props: {
    deployId: Property.ShortText({ displayName: 'Deploy ID', required: true }),
  },
  async run(context) {
    const { deployId } = context.propsValue as unknown as { deployId: string }
    return netlifyRequest(netlifyToken(context.auth), `/deploys/${encodeSegment(deployId)}`)
  },
})

const createDeployAction = createAction({
  name: 'create_deploy',
  displayName: 'Create Deploy',
  description: 'Create a Netlify deploy manifest for explicit file hashes or deploy metadata. Requires exact confirmation.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: false }),
    branch: Property.ShortText({ displayName: 'Branch', required: false }),
    draft: Property.Checkbox({ displayName: 'Draft', required: false, defaultValue: false }),
    asyncDeploy: Property.Checkbox({ displayName: 'Async', required: false, defaultValue: true }),
    files: Property.Json({ displayName: 'Files JSON', description: 'Optional map of deploy file paths to SHA1 digests.', required: false }),
    environment: Property.Json({ displayName: 'Deploy Environment JSON', description: 'Optional deploy-specific environment array.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_CREATE_DEPLOY} to create the deploy.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { siteId: string; title?: string; branch?: string; draft?: boolean; asyncDeploy?: boolean; files?: JsonObject; environment?: unknown[]; confirmation: string }
    if (props.confirmation !== CONFIRM_CREATE_DEPLOY) throw new Error(`Type ${CONFIRM_CREATE_DEPLOY} to create this deploy.`)
    return netlifyRequest(netlifyToken(context.auth), `/sites/${encodeSegment(props.siteId)}/deploys`, 'POST', compact({
      branch: props.branch,
      draft: props.draft === true,
      async: props.asyncDeploy !== false,
      files: props.files,
      environment: props.environment,
    }), { title: props.title })
  },
})

const cancelDeployAction = createAction({
  name: 'cancel_deploy',
  displayName: 'Cancel Deploy',
  description: 'Cancel an in-progress Netlify deploy. Requires exact confirmation.',
  requireAuth: true,
  props: {
    deployId: Property.ShortText({ displayName: 'Deploy ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_CANCEL_DEPLOY} to cancel the deploy.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { deployId: string; confirmation: string }
    if (props.confirmation !== CONFIRM_CANCEL_DEPLOY) throw new Error(`Type ${CONFIRM_CANCEL_DEPLOY} to cancel this deploy.`)
    return netlifyRequest(netlifyToken(context.auth), `/deploys/${encodeSegment(props.deployId)}/cancel`, 'POST')
  },
})

const listEnvironmentVariablesAction = createAction({
  name: 'list_environment_variables',
  displayName: 'List Environment Variables',
  description: 'List account/site-scoped Netlify environment variables.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    siteId: Property.ShortText({ displayName: 'Site ID', required: false }),
    contextName: Property.ShortText({ displayName: 'Context Name', required: false }),
    scope: Property.ShortText({ displayName: 'Scope', description: 'Optional scope such as builds, functions, runtime, or post-processing.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { accountId: string; siteId?: string; contextName?: string; scope?: string }
    return netlifyRequest(netlifyToken(context.auth), `/accounts/${encodeSegment(props.accountId)}/env`, 'GET', undefined, {
      site_id: props.siteId,
      context_name: props.contextName,
      scope: props.scope,
    })
  },
})

const setEnvironmentVariableAction = createAction({
  name: 'set_environment_variable',
  displayName: 'Set Environment Variable',
  description: 'Create or replace one Netlify environment variable for an account and optional site.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', required: true }),
    siteId: Property.ShortText({ displayName: 'Site ID', required: false }),
    key: Property.ShortText({ displayName: 'Key', required: true }),
    value: Property.LongText({ displayName: 'Value', description: 'Environment value to set. Use enforced input partials or approvals for shared workspace tools.', required: true }),
    context: Property.StaticDropdown({
      displayName: 'Context',
      required: false,
      options: {
        options: [
          { label: 'All', value: 'all' },
          { label: 'Production', value: 'production' },
          { label: 'Deploy Preview', value: 'deploy-preview' },
          { label: 'Branch Deploy', value: 'branch-deploy' },
          { label: 'Branch', value: 'branch' },
          { label: 'Dev', value: 'dev' },
        ],
      },
    }),
    contextParameter: Property.ShortText({ displayName: 'Context Parameter', description: 'Branch name when Context is branch.', required: false }),
    scopes: Property.LongText({ displayName: 'Scopes', description: 'Comma- or newline-separated scopes such as builds,functions,runtime.', required: false }),
    isSecret: Property.Checkbox({ displayName: 'Secret', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      accountId: string
      siteId?: string
      key: string
      value: string
      context?: string
      contextParameter?: string
      scopes?: string
      isSecret?: boolean
    }
    return netlifyRequest(netlifyToken(context.auth), `/accounts/${encodeSegment(props.accountId)}/env/${encodeSegment(props.key)}`, 'PUT', compact({
      key: props.key,
      scopes: csv(props.scopes),
      is_secret: props.isSecret !== false,
      values: [compact({
        value: props.value,
        context: props.context ?? 'all',
        context_parameter: props.contextParameter,
      })],
    }), { site_id: props.siteId })
  },
})

const listBuildHooksAction = createAction({
  name: 'list_build_hooks',
  displayName: 'List Build Hooks',
  description: 'List build hooks for one Netlify site.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  async run(context) {
    const { siteId } = context.propsValue as unknown as { siteId: string }
    return netlifyRequest(netlifyToken(context.auth), `/sites/${encodeSegment(siteId)}/build_hooks`)
  },
})

const createBuildHookAction = createAction({
  name: 'create_build_hook',
  displayName: 'Create Build Hook',
  description: 'Create a Netlify build hook for a site and branch.',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    title: Property.ShortText({ displayName: 'Title', required: true }),
    branch: Property.ShortText({ displayName: 'Branch', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { siteId: string; title: string; branch: string }
    return netlifyRequest(netlifyToken(context.auth), `/sites/${encodeSegment(props.siteId)}/build_hooks`, 'POST', {
      title: props.title,
      branch: props.branch,
    })
  },
})

const listDnsZonesAction = createAction({
  name: 'list_dns_zones',
  displayName: 'List DNS Zones',
  description: 'List DNS zones available to the token.',
  requireAuth: true,
  props: {
    accountSlug: Property.ShortText({ displayName: 'Account Slug', required: false }),
  },
  async run(context) {
    const { accountSlug } = context.propsValue as unknown as { accountSlug?: string }
    return netlifyRequest(netlifyToken(context.auth), '/dns_zones', 'GET', undefined, { account_slug: accountSlug })
  },
})

const listDnsRecordsAction = createAction({
  name: 'list_dns_records',
  displayName: 'List DNS Records',
  description: 'List DNS records in one Netlify DNS zone.',
  requireAuth: true,
  props: {
    zoneId: Property.ShortText({ displayName: 'Zone ID', required: true }),
  },
  async run(context) {
    const { zoneId } = context.propsValue as unknown as { zoneId: string }
    return netlifyRequest(netlifyToken(context.auth), `/dns_zones/${encodeSegment(zoneId)}/dns_records`)
  },
})

const createDnsRecordAction = createAction({
  name: 'create_dns_record',
  displayName: 'Create DNS Record',
  description: 'Create a DNS record in a Netlify DNS zone.',
  requireAuth: true,
  props: {
    zoneId: Property.ShortText({ displayName: 'Zone ID', required: true }),
    type: Property.ShortText({ displayName: 'Type', required: true }),
    hostname: Property.ShortText({ displayName: 'Hostname', required: true }),
    value: Property.ShortText({ displayName: 'Value', required: true }),
    ttl: Property.Number({ displayName: 'TTL', required: false }),
    priority: Property.Number({ displayName: 'Priority', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { zoneId: string; type: string; hostname: string; value: string; ttl?: number; priority?: number }
    return netlifyRequest(netlifyToken(context.auth), `/dns_zones/${encodeSegment(props.zoneId)}/dns_records`, 'POST', compact({
      type: props.type,
      hostname: props.hostname,
      value: props.value,
      ttl: props.ttl,
      priority: props.priority,
    }))
  },
})

const deleteDnsRecordAction = createAction({
  name: 'delete_dns_record',
  displayName: 'Delete DNS Record',
  description: 'Delete a DNS record by exact zone and record ID. Requires exact confirmation.',
  requireAuth: true,
  props: {
    zoneId: Property.ShortText({ displayName: 'Zone ID', required: true }),
    dnsRecordId: Property.ShortText({ displayName: 'DNS Record ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_DNS_RECORD} to delete the DNS record.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { zoneId: string; dnsRecordId: string; confirmation: string }
    if (props.confirmation !== CONFIRM_DELETE_DNS_RECORD) throw new Error(`Type ${CONFIRM_DELETE_DNS_RECORD} to delete this DNS record.`)
    return netlifyRequest(netlifyToken(context.auth), `/dns_zones/${encodeSegment(props.zoneId)}/dns_records/${encodeSegment(props.dnsRecordId)}`, 'DELETE')
  },
})

const deployCompletedTrigger = createTrigger({
  name: 'deploy_completed',
  displayName: 'Deploy Completed',
  description: 'Triggers when a Netlify site deploy reaches a terminal state.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
  },
  sampleData: {
    id: 'deploy-id',
    state: 'ready',
    created_at: '2026-06-21T00:00:00.000Z',
    updated_at: '2026-06-21T00:02:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as unknown as { siteId: string }
    const lastPoll = await context.store.get('lastPoll') as string | null
    const deploys = await netlifyRequest(netlifyToken(context.auth), `/sites/${encodeSegment(props.siteId)}/deploys`, 'GET', undefined, { per_page: 50 }) as JsonObject[]
    const terminal = new Set(['ready', 'error', 'failed', 'canceled'])
    const results = deploys.filter((deploy) => {
      const state = String(deploy.state ?? '')
      const updatedAt = String(deploy.updated_at ?? deploy.created_at ?? '')
      return terminal.has(state) && (!lastPoll || (updatedAt && new Date(updatedAt) > new Date(lastPoll)))
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return results
  },
})

export const netlify = createPiece({
  displayName: 'Netlify',
  description: 'Deploy, inspect, and manage Netlify sites, deploys, environment variables, build hooks, and DNS.',
  logoUrl: 'https://weavz.io/integrations/netlify.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Netlify personal access token or OAuth bearer token.',
    required: true,
  }),
  actions: [
    listSitesAction,
    getSiteAction,
    listSiteDeploysAction,
    getDeployAction,
    createDeployAction,
    cancelDeployAction,
    listEnvironmentVariablesAction,
    setEnvironmentVariableAction,
    listBuildHooksAction,
    createBuildHookAction,
    listDnsZonesAction,
    listDnsRecordsAction,
    createDnsRecordAction,
    deleteDnsRecordAction,
  ],
  triggers: [deployCompletedTrigger],
})
