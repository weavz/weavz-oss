import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function gainsightRequest(
  auth: { domain: string; accessKey: string },
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const domain = auth.domain.replace(/\/$/, '').replace(/^https?:\/\//, '')
  const baseUrl = `https://${domain}`
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'accessKey': auth.accessKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Gainsight API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listCompaniesAction = createAction({
  name: 'list_companies',
  displayName: 'List Companies',
  description: 'Query companies from the Gainsight Company object',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated field names to return (e.g., Name,Arr,Status)', required: false }),
  },
  async run(context) {
    const { limit, offset, fields } = context.propsValue as unknown as { limit?: number; offset?: number; fields?: string }
    const auth = context.auth as unknown as { domain: string; accessKey: string }
    const body: Record<string, unknown> = {
      select: fields ? fields.split(',').map(f => f.trim()) : ['Name', 'Guid'],
      limit: { count: limit ?? 50, offset: offset ?? 0 },
    }
    return gainsightRequest(auth, '/v1/data/objects/query/Company', 'POST', body)
  },
})

const getCompanyAction = createAction({
  name: 'get_company',
  displayName: 'Get Company',
  description: 'Get a specific company by its GSID (Gainsight ID)',
  requireAuth: true,
  props: {
    companyId: Property.ShortText({ displayName: 'Company GSID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated field names to return', required: false }),
  },
  async run(context) {
    const { companyId, fields } = context.propsValue as unknown as { companyId: string; fields?: string }
    const auth = context.auth as unknown as { domain: string; accessKey: string }
    const body: Record<string, unknown> = {
      select: fields ? fields.split(',').map(f => f.trim()) : ['Name', 'Guid', 'Arr', 'Status', 'Industry'],
      where: { conditions: [{ name: 'Guid', alias: 'A', value: [companyId], operator: 'EQ' }], expression: 'A' },
      limit: { count: 1, offset: 0 },
    }
    return gainsightRequest(auth, '/v1/data/objects/query/Company', 'POST', body)
  },
})

const listRelationshipsAction = createAction({
  name: 'list_relationships',
  displayName: 'List Relationships',
  description: 'Query relationships from the Gainsight Relationship object',
  requireAuth: true,
  props: {
    relationshipType: Property.ShortText({ displayName: 'Relationship Type Name', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { relationshipType, limit, offset } = context.propsValue as unknown as { relationshipType: string; limit?: number; offset?: number }
    const auth = context.auth as unknown as { domain: string; accessKey: string }
    const body: Record<string, unknown> = {
      select: ['Name', 'Guid', 'CompanyId', 'TypeId'],
      limit: { count: limit ?? 50, offset: offset ?? 0 },
    }
    return gainsightRequest(auth, `/v1/data/objects/query/Relationship_${relationshipType}`, 'POST', body)
  },
})

const listCtasAction = createAction({
  name: 'list_ctas',
  displayName: 'List CTAs',
  description: 'Fetch Call to Action (CTA) records from Gainsight Cockpit',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Open', value: 'OPEN' },
          { label: 'Closed Won', value: 'CLOSED_WON' },
          { label: 'Closed Lost', value: 'CLOSED_LOST' },
          { label: 'Snoozed', value: 'SNOOZED' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { status, limit, pageNumber } = context.propsValue as unknown as { status?: string; limit?: number; pageNumber?: number }
    const auth = context.auth as unknown as { domain: string; accessKey: string }
    const params = new URLSearchParams()
    params.set('pageSize', String(limit ?? 50))
    params.set('pageNumber', String(pageNumber ?? 0))
    if (status) params.set('status', status)
    return gainsightRequest(auth, `/v1/ctas?${params}`)
  },
})

const listPeopleAction = createAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'Query people (contacts) from the Gainsight Person object',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated field names to return', required: false }),
  },
  async run(context) {
    const { limit, offset, fields } = context.propsValue as unknown as { limit?: number; offset?: number; fields?: string }
    const auth = context.auth as unknown as { domain: string; accessKey: string }
    const body: Record<string, unknown> = {
      select: fields ? fields.split(',').map(f => f.trim()) : ['Name', 'Email', 'Guid', 'CompanyId'],
      limit: { count: limit ?? 50, offset: offset ?? 0 },
    }
    return gainsightRequest(auth, '/v1/data/objects/query/Person', 'POST', body)
  },
})

export const gainsight = createPiece({
  displayName: 'Gainsight',
  description: 'Customer success management platform for engagement, retention, and growth',
  logoUrl: 'https://cdn.activepieces.com/pieces/gainsight.png',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Gainsight API credentials',
    required: true,
    props: {
      domain: Property.ShortText({
        displayName: 'Domain',
        description: 'Your Gainsight domain (e.g., yourcompany.gainsightcloud.com)',
        required: true,
      }),
      accessKey: PieceAuth.SecretText({
        displayName: 'Access Key',
        description: 'Your Gainsight API access key',
        required: true,
      }),
    },
  }),
  actions: [listCompaniesAction, getCompanyAction, listRelationshipsAction, listCtasAction, listPeopleAction],
  triggers: [],
})
