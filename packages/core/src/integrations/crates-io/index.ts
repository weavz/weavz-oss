import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://crates.io/api/v1'
const USER_AGENT = 'weavz-integration/1.0 (https://weavz.io)'

async function cratesIoRequest(path: string) {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`crates.io API error (${response.status}): ${error}`)
  }
  return response.json()
}

const searchCratesAction = createAction({
  name: 'search_crates',
  displayName: 'Search Crates',
  description: 'Search for Rust crates on crates.io',
  requireAuth: false,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    perPage: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 10 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    sort: Property.StaticDropdown({
      displayName: 'Sort By', required: false, defaultValue: 'relevance',
      options: { options: [
        { label: 'Relevance', value: 'relevance' },
        { label: 'Downloads', value: 'downloads' },
        { label: 'Recent Downloads', value: 'recent-downloads' },
        { label: 'Recently Updated', value: 'recent-updates' },
        { label: 'Newly Added', value: 'new' },
      ] },
    }),
  },
  async run(context) {
    const { query, perPage, page, sort } = context.propsValue as unknown as { query: string; perPage?: number; page?: number; sort?: string }
    const params = new URLSearchParams({ q: query })
    if (perPage) params.set('per_page', String(perPage))
    if (page) params.set('page', String(page))
    if (sort) params.set('sort', sort)
    return cratesIoRequest(`/crates?${params}`)
  },
})

const getCrateAction = createAction({
  name: 'get_crate',
  displayName: 'Get Crate',
  description: 'Get metadata for a specific Rust crate',
  requireAuth: false,
  props: {
    name: Property.ShortText({ displayName: 'Crate Name', required: true }),
  },
  async run(context) {
    const { name } = context.propsValue as unknown as { name: string }
    return cratesIoRequest(`/crates/${encodeURIComponent(name)}`)
  },
})

const getCrateVersionsAction = createAction({
  name: 'get_crate_versions',
  displayName: 'Get Crate Versions',
  description: 'List all published versions of a Rust crate',
  requireAuth: false,
  props: {
    name: Property.ShortText({ displayName: 'Crate Name', required: true }),
    perPage: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 10 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { name, perPage, page } = context.propsValue as unknown as { name: string; perPage?: number; page?: number }
    const params = new URLSearchParams()
    if (perPage) params.set('per_page', String(perPage))
    if (page) params.set('page', String(page))
    const qs = params.toString() ? `?${params}` : ''
    return cratesIoRequest(`/crates/${encodeURIComponent(name)}/versions${qs}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the crates.io API',
  requireAuth: false,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /crates/serde)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      },
      ...(body && { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`crates.io API error (${response.status}): ${error}`)
    }
    return response.json()
  },
})

export const cratesIo = createPiece({
  displayName: 'Crates.io',
  description: 'The Rust community package registry for discovering and sharing Rust crates',
  logoUrl: 'https://weavz.io/integrations/crates-io.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [searchCratesAction, getCrateAction, getCrateVersionsAction, customApiCallAction],
  triggers: [],
})
