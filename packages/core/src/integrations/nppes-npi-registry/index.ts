import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://npiregistry.cms.hhs.gov/api/'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(query: Record<string, QueryValue>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (hasValue(value)) params.set(key, String(value))
  }
  return params.toString()
}

function limit(value: unknown): number {
  const numeric = Number(value ?? 10)
  if (!Number.isFinite(numeric)) return 10
  return Math.max(1, Math.min(200, Math.trunc(numeric)))
}

async function nppesGet(query: Record<string, QueryValue>) {
  const response = await fetch(`${BASE_URL}?${appendQuery({ version: '2.1', ...query })}`, {
    headers: { Accept: 'application/json' },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`NPPES NPI Registry API error (${response.status}): ${text || response.statusText}`)
  return text ? JSON.parse(text) : {}
}

const searchProvidersAction = createAction({
  name: 'search_providers',
  displayName: 'Search Providers',
  description: 'Search public NPPES NPI Registry provider records by precise identity, taxonomy, or location filters.',
  requireAuth: false,
  props: {
    number: Property.ShortText({ displayName: 'NPI Number', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    organizationName: Property.ShortText({ displayName: 'Organization Name', required: false }),
    taxonomyDescription: Property.ShortText({ displayName: 'Taxonomy Description', required: false }),
    city: Property.ShortText({ displayName: 'City', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    postalCode: Property.ShortText({ displayName: 'Postal Code', required: false }),
    enumerationType: Property.StaticDropdown({
      displayName: 'Enumeration Type',
      required: false,
      options: { options: [{ label: 'Individual', value: 'NPI-1' }, { label: 'Organization', value: 'NPI-2' }] },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      number?: string
      firstName?: string
      lastName?: string
      organizationName?: string
      taxonomyDescription?: string
      city?: string
      state?: string
      postalCode?: string
      enumerationType?: string
      limit?: number
      skip?: number
    }
    if (!props.number && !props.firstName && !props.lastName && !props.organizationName && !props.taxonomyDescription && !props.city && !props.state && !props.postalCode) {
      throw new Error('Provide at least one NPI Registry search filter.')
    }
    return nppesGet({
      number: props.number,
      first_name: props.firstName,
      last_name: props.lastName,
      organization_name: props.organizationName,
      taxonomy_description: props.taxonomyDescription,
      city: props.city,
      state: props.state,
      postal_code: props.postalCode,
      enumeration_type: props.enumerationType,
      limit: limit(props.limit),
      skip: Math.max(0, Number(props.skip ?? 0)),
    })
  },
})

const getProviderByNpiAction = createAction({
  name: 'get_provider_by_npi',
  displayName: 'Get Provider By NPI',
  description: 'Get one public NPPES provider record by 10-digit NPI.',
  requireAuth: false,
  props: {
    npi: Property.ShortText({ displayName: 'NPI', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { npi: string }
    return nppesGet({ number: props.npi, limit: 1 })
  },
})

export const nppesNpiRegistry = createPiece({
  displayName: 'NPPES NPI Registry',
  description: 'CMS public National Provider Identifier provider search and lookup.',
  logoUrl: 'https://weavz.io/integrations/nppes-npi-registry.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchProvidersAction, getProviderByNpiAction],
  triggers: [],
})
