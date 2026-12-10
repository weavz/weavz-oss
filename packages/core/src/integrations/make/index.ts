import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type MakeAuth = {
  apiToken?: string
  zoneUrl?: string
}

const defaultZoneUrl = 'https://eu1.make.com/api/v2'

const auth = PieceAuth.CustomAuth({
  required: true,
  description: 'Use a Make API token and your zone API URL, such as https://eu1.make.com/api/v2 or https://us1.make.com/api/v2.',
  props: {
    apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    zoneUrl: Property.ShortText({
      displayName: 'Zone API URL',
      description: 'Make API v2 base URL for your region. Defaults to https://eu1.make.com/api/v2.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await makeRequest(auth, 'GET', '/teams')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Failed to validate Make credentials.' }
    }
  },
})

function getAuth(value: unknown): Required<MakeAuth> {
  const props = value && typeof value === 'object' && 'props' in value ? (value as { props?: MakeAuth }).props : value as MakeAuth | undefined
  if (!props?.apiToken) throw new Error('Make API token is required.')
  return {
    apiToken: props.apiToken,
    zoneUrl: normalizePublicHttpsServiceUrl(props.zoneUrl, 'Make Zone API URL', defaultZoneUrl),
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

async function makeRequest(authValue: unknown, method: string, path: string, query?: Record<string, unknown>, body?: Record<string, unknown>) {
  const auth = getAuth(authValue)
  const response = await fetch(`${auth.zoneUrl}${path}${queryString(query)}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Token ${auth.apiToken}`,
      ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Make API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listTeams = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List Make teams visible to the API token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return makeRequest(context.auth, 'GET', '/teams')
  },
})

const listScenarios = createAction({
  name: 'list_scenarios',
  displayName: 'List Scenarios',
  description: 'List Make scenarios in a team.',
  requireAuth: true,
  props: {
    teamId: Property.Number({ displayName: 'Team ID', required: true }),
    organizationId: Property.Number({ displayName: 'Organization ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    return makeRequest(context.auth, 'GET', '/scenarios', context.propsValue as Record<string, unknown>)
  },
})

const getScenario = createAction({
  name: 'get_scenario',
  displayName: 'Get Scenario',
  description: 'Get details for a Make scenario.',
  requireAuth: true,
  props: {
    scenarioId: Property.Number({ displayName: 'Scenario ID', required: true }),
  },
  async run(context) {
    const { scenarioId } = context.propsValue as { scenarioId: number }
    return makeRequest(context.auth, 'GET', `/scenarios/${scenarioId}`)
  },
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function scenarioPostAction(name: string, displayName: string, suffix: string, description: string, props: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      scenarioId: Property.Number({ displayName: 'Scenario ID', required: true }),
      ...props,
    },
    async run(context) {
      const { scenarioId, ...rest } = context.propsValue as { scenarioId: number } & Record<string, unknown>
      return makeRequest(context.auth, 'POST', `/scenarios/${scenarioId}/${suffix}`, undefined, rest)
    },
  })
}

const updateScenario = createAction({
  name: 'update_scenario',
  displayName: 'Update Scenario',
  description: 'Update a Make scenario with a scenario body accepted by the API.',
  requireAuth: true,
  props: {
    scenarioId: Property.Number({ displayName: 'Scenario ID', required: true }),
    scenario: Property.Json({ displayName: 'Scenario Body', required: true }),
  },
  async run(context) {
    const { scenarioId, scenario } = context.propsValue as { scenarioId: number; scenario: Record<string, unknown> }
    return makeRequest(context.auth, 'PATCH', `/scenarios/${scenarioId}`, undefined, scenario)
  },
})

const deleteScenario = createAction({
  name: 'delete_scenario',
  displayName: 'Delete Scenario',
  description: 'Delete a Make scenario.',
  requireAuth: true,
  props: {
    scenarioId: Property.Number({ displayName: 'Scenario ID', required: true }),
  },
  async run(context) {
    const { scenarioId } = context.propsValue as { scenarioId: number }
    return makeRequest(context.auth, 'DELETE', `/scenarios/${scenarioId}`)
  },
})

export const make = createPiece({
  displayName: 'Make',
  description: 'Manage and run Make scenarios through the Make API.',
  logoUrl: 'https://weavz.io/integrations/make.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.DEVELOPER_TOOLS],
  auth,
  actions: [
    listTeams,
    listScenarios,
    getScenario,
    updateScenario,
    scenarioPostAction('start_scenario', 'Start Scenario', 'start', 'Start or enable a Make scenario.'),
    scenarioPostAction('stop_scenario', 'Stop Scenario', 'stop', 'Stop or disable a Make scenario.'),
    scenarioPostAction('run_scenario', 'Run Scenario', 'run', 'Run a Make scenario on demand.', {
      data: Property.Json({ displayName: 'Input Data', required: false }),
      responsive: Property.Checkbox({ displayName: 'Wait For Response', required: false }),
    }),
    scenarioPostAction('replay_scenario_execution', 'Replay Scenario Execution', 'replay', 'Replay a Make scenario execution.', {
      executionIds: Property.Array({ displayName: 'Execution IDs', required: true }),
    }),
    deleteScenario,
  ],
  triggers: [],
})
