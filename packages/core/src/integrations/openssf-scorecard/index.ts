import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.scorecard.dev'

async function scorecardRequest(path: string): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`OpenSSF Scorecard API error (${response.status}): ${text || response.statusText}`)
  return data
}

function normalizeRepo(repo: string): string {
  return repo
    .replace(/^https?:\/\/github\.com\//, 'github.com/')
    .replace(/^https?:\/\/gitlab\.com\//, 'gitlab.com/')
    .replace(/^https?:\/\/bitbucket\.org\//, 'bitbucket.org/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
}

const getProjectScorecardAction = createAction({
  name: 'get_project_scorecard',
  displayName: 'Get Project Scorecard',
  description: 'Get the latest OpenSSF Scorecard API result for a repository such as github.com/ossf/scorecard.',
  requireAuth: false,
  props: {
    repository: Property.ShortText({ displayName: 'Repository', description: 'Repository URL or host/path, for example github.com/ossf/scorecard.', required: true }),
  },
  async run(context) {
    const { repository } = context.propsValue as { repository: string }
    return scorecardRequest(`/projects/${encodeURIComponent(normalizeRepo(repository)).replace(/%2F/g, '/')}`)
  },
})

const getCheckAction = createAction({
  name: 'get_check',
  displayName: 'Get Check',
  description: 'Return one named check from the latest OpenSSF Scorecard API result.',
  requireAuth: false,
  props: {
    repository: Property.ShortText({ displayName: 'Repository', required: true }),
    checkName: Property.ShortText({ displayName: 'Check Name', description: 'Exact check name such as Vulnerabilities or Token-Permissions.', required: true }),
  },
  async run(context) {
    const { repository, checkName } = context.propsValue as { repository: string; checkName: string }
    const data = await scorecardRequest(`/projects/${encodeURIComponent(normalizeRepo(repository)).replace(/%2F/g, '/')}`) as { checks?: Array<Record<string, unknown>> }
    return {
      repository: normalizeRepo(repository),
      check: data.checks?.find((check) => check.name === checkName) ?? null,
    }
  },
})

export const openssfScorecard = createPiece({
  displayName: 'OpenSSF Scorecard',
  description: 'OpenSSF Scorecard repository security posture scores and check results.',
  logoUrl: 'https://weavz.io/integrations/openssf-scorecard.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [getProjectScorecardAction, getCheckAction],
  triggers: [],
})
