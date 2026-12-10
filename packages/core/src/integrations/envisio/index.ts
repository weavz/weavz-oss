import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type EnvisioAuth = { subdomain: string; apiKey: string }
type JsonObject = Record<string, unknown>
const BASE_URL = 'https://api.app.envisio.com'

async function envisioRequest(auth: EnvisioAuth, path: string, options: { method?: string; query?: JsonObject; body?: JsonObject } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: { subdomain: auth.subdomain, 'api-key': auth.apiKey, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Envisio API error (${response.status}): ${text || response.statusText}`)
  return data
}

function planPath(planId: string, suffix = '') {
  return `/v1/plans/${encodeURIComponent(planId)}${suffix}`
}

const listPlansAction = createAction({
  name: 'list_plans',
  displayName: 'List Plans',
  description: 'List Envisio plans.',
  requireAuth: true,
  props: {},
  async run(context) { return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), '/v1/plans') },
})

const getPlanAction = createAction({
  name: 'get_plan',
  displayName: 'Get Plan',
  description: 'Get one Envisio plan by ID.',
  requireAuth: true,
  props: { planId: Property.ShortText({ displayName: 'Plan ID', required: true }) },
  async run(context) {
    const { planId } = context.propsValue as { planId: string }
    return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), planPath(planId))
  },
})

const listGoalsAction = createAction({
  name: 'list_goals',
  displayName: 'List Goals',
  description: 'List goals for an Envisio plan.',
  requireAuth: true,
  props: { planId: Property.ShortText({ displayName: 'Plan ID', required: true }) },
  async run(context) {
    const { planId } = context.propsValue as { planId: string }
    return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), planPath(planId, '/goals'))
  },
})

const listStrategiesAction = createAction({
  name: 'list_strategies',
  displayName: 'List Strategies',
  description: 'List strategies under an Envisio plan goal.',
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: true }),
    goalId: Property.ShortText({ displayName: 'Goal ID', required: true }),
  },
  async run(context) {
    const { planId, goalId } = context.propsValue as { planId: string; goalId: string }
    return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), planPath(planId, `/goals/${encodeURIComponent(goalId)}/strategies`))
  },
})

const listActivitiesAction = createAction({
  name: 'list_activities',
  displayName: 'List Activities',
  description: 'List activities under an Envisio strategy.',
  requireAuth: true,
  props: {
    planId: Property.ShortText({ displayName: 'Plan ID', required: true }),
    goalId: Property.ShortText({ displayName: 'Goal ID', required: true }),
    strategyId: Property.ShortText({ displayName: 'Strategy ID', required: true }),
  },
  async run(context) {
    const { planId, goalId, strategyId } = context.propsValue as { planId: string; goalId: string; strategyId: string }
    return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), planPath(planId, `/goals/${encodeURIComponent(goalId)}/strategies/${encodeURIComponent(strategyId)}/activities`))
  },
})

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'List Envisio PMR projects.',
  requireAuth: true,
  props: {},
  async run(context) { return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), '/v1/pmr/projects') },
})

const updateProjectAction = createAction({
  name: 'update_project',
  displayName: 'Update Project',
  description: 'Update an Envisio PMR project by ID.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    project: Property.Json({ displayName: 'Project Fields', required: true }),
  },
  async run(context) {
    const { projectId, project } = context.propsValue as { projectId: string; project: JsonObject }
    return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), `/v1/pmr/projects/${encodeURIComponent(projectId)}`, { method: 'PUT', body: project })
  },
})

const listDataSourcesAction = createAction({
  name: 'list_data_sources',
  displayName: 'List Data Sources',
  description: 'List Envisio Analytics data sources.',
  requireAuth: true,
  props: {},
  async run(context) { return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), '/v1/analytics/data_sources') },
})

const updateDataSourceRowsAction = createAction({
  name: 'update_data_source_rows',
  displayName: 'Update Data Source Rows',
  description: 'Replace or append rows to an Envisio Analytics data source. Use async mode for large updates.',
  requireAuth: true,
  props: {
    dataSourceId: Property.ShortText({ displayName: 'Data Source ID', required: true }),
    mode: Property.StaticDropdown({ displayName: 'Mode', required: true, options: { options: [{ label: 'Replace', value: 'replace' }, { label: 'Append', value: 'append' }] } }),
    async: Property.Checkbox({ displayName: 'Async', required: false, defaultValue: false }),
    rows: Property.Json({ displayName: 'Rows', description: 'Array of row objects accepted by the Envisio data source.', required: true }),
  },
  async run(context) {
    const { dataSourceId, mode, async: asyncUpdate, rows } = context.propsValue as { dataSourceId: string; mode: string; async?: boolean; rows: unknown }
    return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), asyncUpdate ? '/v1/analytics/data_sources/async_data' : '/v1/analytics/data_sources/data', {
      method: 'POST',
      body: { data_source_id: dataSourceId, mode, data: rows },
    })
  },
})

const trackAsyncDataAction = createAction({
  name: 'track_async_data',
  displayName: 'Track Async Data',
  description: 'Track an Envisio async data integration status.',
  requireAuth: true,
  props: { trackingId: Property.ShortText({ displayName: 'Tracking ID', required: true }) },
  async run(context) {
    const { trackingId } = context.propsValue as { trackingId: string }
    return envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), '/v1/analytics/data_sources/async_data_tracking', { query: { tracking_id: trackingId } })
  },
})

const projectUpdatedTrigger = createTrigger({
  name: 'project_updated',
  displayName: 'Project Updated',
  description: 'Poll Envisio PMR projects and emit projects updated since the last run when updated_at is present.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { id: 1, name: 'Downtown revitalization', updated_at: '2026-06-22T00:00:00Z' },
  async onEnable(context) { await context.store.put('envisio:project:lastPoll', new Date().toISOString()) },
  async onDisable(context) { await context.store.delete('envisio:project:lastPoll') },
  async run(context) {
    const lastPoll = await context.store.get<string>('envisio:project:lastPoll')
    const nextPoll = new Date().toISOString()
    if (!lastPoll) {
      await context.store.put('envisio:project:lastPoll', nextPoll)
      return []
    }
    const rows = await envisioRequest(customAuthProps<EnvisioAuth>(context.auth, 'Envisio authentication'), '/v1/pmr/projects')
    await context.store.put('envisio:project:lastPoll', nextPoll)
    return Array.isArray(rows) ? rows.filter((row) => {
      const value = row && typeof row === 'object' ? (row as JsonObject).updated_at : undefined
      return typeof value === 'string' && new Date(value).getTime() >= new Date(lastPoll).getTime()
    }) : []
  },
})

export const envisio = createPiece({
  displayName: 'Envisio',
  description: 'Connect Envisio plans, projects, employees, and analytics data sources.',
  logoUrl: 'https://weavz.io/integrations/envisio.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Envisio API Key',
    description: 'Envisio open API credentials: subdomain plus API key.',
    required: true,
    props: {
      subdomain: Property.ShortText({ displayName: 'Subdomain', required: true }),
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
    },
  }),
  actions: [listPlansAction, getPlanAction, listGoalsAction, listStrategiesAction, listActivitiesAction, listProjectsAction, updateProjectAction, listDataSourcesAction, updateDataSourceRowsAction, trackAsyncDataAction],
  triggers: [projectUpdatedTrigger],
})
