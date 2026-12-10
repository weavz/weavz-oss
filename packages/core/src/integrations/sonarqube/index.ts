import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function sonarqubeRequest(auth: { baseUrl: string; token: string }, path: string) {
  const baseUrl = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${baseUrl}${path}`, {
    headers: {
      'Authorization': `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`SonarQube API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listProjectsAction = createAction({
  name: 'list_projects',
  displayName: 'List Projects',
  description: 'Search and list projects in SonarQube',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Filter projects by name or key', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { query, pageSize, page } = context.propsValue as unknown as { query?: string; pageSize?: number; page?: number }
    const auth = context.auth as unknown as { baseUrl: string; token: string }
    const params = new URLSearchParams()
    params.set('ps', String(pageSize ?? 50))
    params.set('p', String(page ?? 1))
    if (query) params.set('q', query)
    return sonarqubeRequest(auth, `/api/projects/search?${params}`)
  },
})

const getMeasuresAction = createAction({
  name: 'get_measures',
  displayName: 'Get Measures',
  description: 'Get code measures and metrics for a project component',
  requireAuth: true,
  props: {
    component: Property.ShortText({ displayName: 'Component Key', description: 'The project key (e.g., my-project)', required: true }),
    metricKeys: Property.ShortText({
      displayName: 'Metric Keys',
      description: 'Comma-separated metric keys (e.g., ncloc,bugs,vulnerabilities,code_smells,coverage)',
      required: true,
      defaultValue: 'ncloc,bugs,vulnerabilities,code_smells,coverage,duplicated_lines_density',
    }),
  },
  async run(context) {
    const { component, metricKeys } = context.propsValue as unknown as { component: string; metricKeys: string }
    const auth = context.auth as unknown as { baseUrl: string; token: string }
    const params = new URLSearchParams()
    params.set('component', component)
    params.set('metricKeys', metricKeys)
    return sonarqubeRequest(auth, `/api/measures/component?${params}`)
  },
})

const searchIssuesAction = createAction({
  name: 'search_issues',
  displayName: 'Search Issues',
  description: 'Search for code issues in SonarQube',
  requireAuth: true,
  props: {
    componentKeys: Property.ShortText({ displayName: 'Project Key', description: 'The project key to search issues in', required: true }),
    severities: Property.StaticDropdown({
      displayName: 'Severity',
      required: false,
      options: {
        options: [
          { label: 'Blocker', value: 'BLOCKER' },
          { label: 'Critical', value: 'CRITICAL' },
          { label: 'Major', value: 'MAJOR' },
          { label: 'Minor', value: 'MINOR' },
          { label: 'Info', value: 'INFO' },
        ],
      },
    }),
    statuses: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Open', value: 'OPEN' },
          { label: 'Confirmed', value: 'CONFIRMED' },
          { label: 'Reopened', value: 'REOPENED' },
          { label: 'Resolved', value: 'RESOLVED' },
          { label: 'Closed', value: 'CLOSED' },
        ],
      },
    }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { componentKeys, severities, statuses, pageSize } = context.propsValue as unknown as {
      componentKeys: string; severities?: string; statuses?: string; pageSize?: number
    }
    const auth = context.auth as unknown as { baseUrl: string; token: string }
    const params = new URLSearchParams()
    params.set('componentKeys', componentKeys)
    params.set('ps', String(pageSize ?? 50))
    if (severities) params.set('severities', severities)
    if (statuses) params.set('statuses', statuses)
    return sonarqubeRequest(auth, `/api/issues/search?${params}`)
  },
})

const listQualityGatesAction = createAction({
  name: 'list_quality_gates',
  displayName: 'List Quality Gates',
  description: 'List all quality gates defined in SonarQube',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as { baseUrl: string; token: string }
    return sonarqubeRequest(auth, '/api/qualitygates/list')
  },
})

export const sonarqube = createPiece({
  displayName: 'SonarQube',
  description: 'Continuous code quality and security inspection platform',
  logoUrl: 'https://cdn.activepieces.com/pieces/sonarqube.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your SonarQube instance credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Your SonarQube server URL (e.g., https://sonarqube.mycompany.com)', required: true }),
      token: PieceAuth.SecretText({ displayName: 'Token', description: 'Your SonarQube user token (Bearer authentication)', required: true }),
    },
  }),
  actions: [listProjectsAction, getMeasuresAction, searchIssuesAction, listQualityGatesAction],
  triggers: [],
})
