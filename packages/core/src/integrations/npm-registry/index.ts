import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const REGISTRY_URL = 'https://registry.npmjs.org'
const DOWNLOADS_URL = 'https://api.npmjs.org'

async function npmRequest(url: string) {
  const response = await fetch(url, {
    headers: {
      'Accept': 'application/json',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`npm Registry API error (${response.status}): ${error}`)
  }
  return response.json()
}

const searchPackagesAction = createAction({
  name: 'search_packages',
  displayName: 'Search Packages',
  description: 'Search for npm packages by text query',
  requireAuth: false,
  props: {
    text: Property.ShortText({ displayName: 'Search Text', description: 'Text to search for (supports keywords like author:name, scope:name)', required: true }),
    size: Property.Number({ displayName: 'Results Per Page', required: false, defaultValue: 20 }),
    from: Property.Number({ displayName: 'Offset', description: 'Offset for pagination', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { text, size, from } = context.propsValue as unknown as { text: string; size?: number; from?: number }
    const params = new URLSearchParams({ text })
    if (size) params.set('size', String(size))
    if (from) params.set('from', String(from))
    return npmRequest(`${REGISTRY_URL}/-/v1/search?${params}`)
  },
})

const getPackageAction = createAction({
  name: 'get_package',
  displayName: 'Get Package',
  description: 'Get metadata for a specific npm package (packument)',
  requireAuth: false,
  props: {
    name: Property.ShortText({ displayName: 'Package Name', description: 'Full package name (e.g., express or @scope/name)', required: true }),
  },
  async run(context) {
    const { name } = context.propsValue as unknown as { name: string }
    return npmRequest(`${REGISTRY_URL}/${encodeURIComponent(name)}`)
  },
})

const getDownloadsAction = createAction({
  name: 'get_downloads',
  displayName: 'Get Downloads',
  description: 'Get download counts for a package over a specified period',
  requireAuth: false,
  props: {
    name: Property.ShortText({ displayName: 'Package Name', required: true }),
    period: Property.StaticDropdown({
      displayName: 'Period', required: false, defaultValue: 'last-week',
      options: { options: [
        { label: 'Last Day', value: 'last-day' },
        { label: 'Last Week', value: 'last-week' },
        { label: 'Last Month', value: 'last-month' },
        { label: 'Last Year', value: 'last-year' },
      ] },
    }),
  },
  async run(context) {
    const { name, period } = context.propsValue as unknown as { name: string; period?: string }
    const p = period ?? 'last-week'
    return npmRequest(`${DOWNLOADS_URL}/downloads/point/${p}/${encodeURIComponent(name)}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the npm registry',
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
    baseUrl: Property.StaticDropdown({
      displayName: 'Base URL', required: true, defaultValue: REGISTRY_URL,
      options: { options: [
        { label: 'Registry (registry.npmjs.org)', value: REGISTRY_URL },
        { label: 'Downloads API (api.npmjs.org)', value: DOWNLOADS_URL },
      ] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /-/v1/search?text=express)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, baseUrl, path, body } = context.propsValue as unknown as { method: string; baseUrl: string; path: string; body?: Record<string, unknown> }
    const url = `${baseUrl}${path}`
    const response = await fetch(url, {
      method,
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`npm API error (${response.status}): ${error}`)
    }
    return response.json()
  },
})

export const npmRegistry = createPiece({
  displayName: 'npm Registry',
  description: 'Public package registry for JavaScript and Node.js packages',
  logoUrl: 'https://weavz.io/integrations/npm-registry.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [searchPackagesAction, getPackageAction, getDownloadsAction, customApiCallAction],
  triggers: [],
})
