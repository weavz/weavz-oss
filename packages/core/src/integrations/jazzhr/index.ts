import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.resumatorapi.com/v1'

async function jazzhrRequest(apiKey: string, path: string) {
  const separator = path.includes('?') ? '&' : '?'
  const response = await fetch(`${BASE_URL}${path}${separator}apikey=${apiKey}`, {
    headers: {
      'Content-Type': 'application/json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`JazzHR API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listApplicantsAction = createAction({
  name: 'list_applicants',
  displayName: 'List Applicants',
  description: 'List all applicants in JazzHR',
  requireAuth: true,
  props: {
    page: Property.Number({
      displayName: 'Page',
      description: 'Page number (results limited to 100 per page)',
      required: false,
      defaultValue: 1,
    }),
    name: Property.ShortText({
      displayName: 'Name',
      description: 'Filter by applicant name',
      required: false,
    }),
    city: Property.ShortText({
      displayName: 'City',
      description: 'Filter by city',
      required: false,
    }),
    jobId: Property.ShortText({
      displayName: 'Job ID',
      description: 'Filter by job ID',
      required: false,
    }),
  },
  async run(context) {
    const { page, name, city, jobId } = context.propsValue as unknown as {
      page?: number; name?: string; city?: string; jobId?: string
    }
    let path = '/applicants'
    if (page && page > 1) path += `/page/${page}`

    const params = new URLSearchParams()
    if (name) params.set('name', name)
    if (city) params.set('city', city)
    if (jobId) params.set('job_id', jobId)
    const queryStr = params.toString() ? `?${params}` : ''
    return jazzhrRequest(context.auth as unknown as string, `${path}${queryStr}`)
  },
})

const getApplicantAction = createAction({
  name: 'get_applicant',
  displayName: 'Get Applicant',
  description: 'Get a specific applicant by ID',
  requireAuth: true,
  props: {
    applicantId: Property.ShortText({
      displayName: 'Applicant ID',
      description: 'The ID of the applicant to retrieve',
      required: true,
    }),
  },
  async run(context) {
    const { applicantId } = context.propsValue as unknown as { applicantId: string }
    return jazzhrRequest(context.auth as unknown as string, `/applicants/${applicantId}`)
  },
})

const listJobsAction = createAction({
  name: 'list_jobs',
  displayName: 'List Jobs',
  description: 'List all jobs in JazzHR',
  requireAuth: true,
  props: {
    page: Property.Number({
      displayName: 'Page',
      description: 'Page number (results limited to 100 per page)',
      required: false,
      defaultValue: 1,
    }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Open', value: 'open' },
          { label: 'Closed', value: 'closed' },
          { label: 'Draft', value: 'draft' },
          { label: 'On Hold', value: 'on_hold' },
        ],
      },
    }),
  },
  async run(context) {
    const { page, status } = context.propsValue as unknown as { page?: number; status?: string }
    let path = '/jobs'
    if (page && page > 1) path += `/page/${page}`

    const params = new URLSearchParams()
    if (status) params.set('status', status)
    const queryStr = params.toString() ? `?${params}` : ''
    return jazzhrRequest(context.auth as unknown as string, `${path}${queryStr}`)
  },
})

const getJobAction = createAction({
  name: 'get_job',
  displayName: 'Get Job',
  description: 'Get a specific job by ID',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({
      displayName: 'Job ID',
      description: 'The ID of the job to retrieve',
      required: true,
    }),
  },
  async run(context) {
    const { jobId } = context.propsValue as unknown as { jobId: string }
    return jazzhrRequest(context.auth as unknown as string, `/jobs/${jobId}`)
  },
})

const listActivitiesAction = createAction({
  name: 'list_activities',
  displayName: 'List Activities',
  description: 'List activities and task logs in JazzHR',
  requireAuth: true,
  props: {
    page: Property.Number({
      displayName: 'Page',
      description: 'Page number (results limited to 100 per page)',
      required: false,
      defaultValue: 1,
    }),
  },
  async run(context) {
    const { page } = context.propsValue as unknown as { page?: number }
    let path = '/activities'
    if (page && page > 1) path += `/page/${page}`
    return jazzhrRequest(context.auth as unknown as string, path)
  },
})

export const jazzhr = createPiece({
  displayName: 'JazzHR',
  description: 'Applicant tracking system for small and medium businesses',
  logoUrl: 'https://cdn.activepieces.com/pieces/jazzhr.png',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your JazzHR API key (found in Settings > Integrations > API)',
    required: true,
  }),
  actions: [listApplicantsAction, getApplicantAction, listJobsAction, getJobAction, listActivitiesAction],
  triggers: [],
})
