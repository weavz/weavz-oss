import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://zillow-com1.p.rapidapi.com'

async function zillowRequest(apiKey: string, path: string, params?: Record<string, string>) {
  const url = new URL(`${BASE_URL}${path}`)
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value) url.searchParams.set(key, value)
    }
  }
  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'X-RapidAPI-Key': apiKey,
      'X-RapidAPI-Host': 'zillow-com1.p.rapidapi.com',
    },
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Zillow API error (${response.status}): ${error}`)
  }
  return response.json()
}

const getPropertyAction = createAction({
  name: 'get_property',
  displayName: 'Get Property',
  description: 'Get property details by Zillow Property ID (zpid) or address',
  requireAuth: true,
  props: {
    zpid: Property.ShortText({ displayName: 'Zillow Property ID (zpid)', description: 'The Zillow Property ID. Find it in the URL of a Zillow listing.', required: false }),
    address: Property.ShortText({ displayName: 'Address', description: 'Full property address (alternative to zpid)', required: false }),
  },
  async run(context) {
    const { zpid, address } = context.propsValue as unknown as { zpid?: string; address?: string }
    if (!zpid && !address) {
      throw new Error('Either zpid or address is required')
    }
    const params: Record<string, string> = {}
    if (zpid) params.zpid = zpid
    if (address) params.property_url = address
    return zillowRequest(context.auth as unknown as string, '/property', params)
  },
})

const searchPropertiesAction = createAction({
  name: 'search_properties',
  displayName: 'Search Properties',
  description: 'Search for properties by location',
  requireAuth: true,
  props: {
    location: Property.ShortText({ displayName: 'Location', description: 'City, neighborhood, zip code, or address (e.g., "Austin, TX")', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    status: Property.StaticDropdown({
      displayName: 'Status', required: false,
      options: { options: [{ label: 'For Sale', value: 'forSale' }, { label: 'For Rent', value: 'forRent' }, { label: 'Recently Sold', value: 'recentlySold' }] },
    }),
    minPrice: Property.Number({ displayName: 'Min Price', required: false }),
    maxPrice: Property.Number({ displayName: 'Max Price', required: false }),
    beds: Property.Number({ displayName: 'Min Bedrooms', required: false }),
    baths: Property.Number({ displayName: 'Min Bathrooms', required: false }),
    homeType: Property.ShortText({ displayName: 'Home Type', description: 'Comma-separated types: Houses, Townhomes, Apartments, Condos', required: false }),
  },
  async run(context) {
    const { location, page, status, minPrice, maxPrice, beds, baths, homeType } = context.propsValue as unknown as {
      location: string; page?: number; status?: string; minPrice?: number; maxPrice?: number; beds?: number; baths?: number; homeType?: string
    }
    const params: Record<string, string> = { location }
    if (page) params.page = String(page)
    if (status) params.status_type = status
    if (minPrice) params.minPrice = String(minPrice)
    if (maxPrice) params.maxPrice = String(maxPrice)
    if (beds) params.bedsMin = String(beds)
    if (baths) params.bathsMin = String(baths)
    if (homeType) params.home_type = homeType
    return zillowRequest(context.auth as unknown as string, '/propertyExtendedSearch', params)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Zillow API via RapidAPI',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const apiKey = context.auth as unknown as string
    const url = `${BASE_URL}${path}`
    const response = await fetch(url, {
      method,
      headers: {
        'X-RapidAPI-Key': apiKey,
        'X-RapidAPI-Host': 'zillow-com1.p.rapidapi.com',
        'Content-Type': 'application/json',
      },
      ...(body && { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Zillow API error (${response.status}): ${error}`)
    }
    return response.json()
  },
})

export const zillow = createPiece({
  displayName: 'Zillow',
  description: 'Real estate marketplace for property search, estimates, and listings via RapidAPI',
  logoUrl: 'https://weavz.io/integrations/zillow.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'RapidAPI Key',
    description: 'Your RapidAPI key for the Zillow API (subscribe at rapidapi.com)',
    required: true,
  }),
  actions: [getPropertyAction, searchPropertiesAction, customApiCallAction],
  triggers: [],
})
