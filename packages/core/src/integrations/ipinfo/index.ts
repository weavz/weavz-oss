import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://ipinfo.io'

async function ipinfoRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`IPinfo API error (${response.status}): ${error}`)
  }
  return response.json()
}

const lookupIpAction = createAction({
  name: 'lookup_ip',
  displayName: 'Lookup IP',
  description: 'Get geolocation and network information for an IP address',
  requireAuth: true,
  props: {
    ip: Property.ShortText({ displayName: 'IP Address', description: 'The IPv4 or IPv6 address to look up. Leave empty to look up your own IP.', required: false }),
    field: Property.ShortText({ displayName: 'Specific Field', description: 'Request a specific field only (e.g. country, city, org). Leave empty for full response.', required: false }),
  },
  async run(context) {
    const { ip, field } = context.propsValue as unknown as { ip?: string; field?: string }
    const ipSegment = ip ? `/${encodeURIComponent(ip)}` : '/me'
    const fieldSegment = field ? `/${encodeURIComponent(field)}` : '/json'
    return ipinfoRequest(context.auth as unknown as string, `${ipSegment}${fieldSegment}`)
  },
})

const getAsnAction = createAction({
  name: 'get_asn',
  displayName: 'Get ASN Details',
  description: 'Retrieve details about an Autonomous System Number (ASN)',
  requireAuth: true,
  props: {
    asn: Property.ShortText({ displayName: 'ASN', description: 'The ASN to look up (e.g. AS15169 for Google)', required: true }),
  },
  async run(context) {
    const { asn } = context.propsValue as unknown as { asn: string }
    const normalizedAsn = asn.toUpperCase().startsWith('AS') ? asn : `AS${asn}`
    return ipinfoRequest(context.auth as unknown as string, `/${encodeURIComponent(normalizedAsn)}/json`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the IPinfo API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /8.8.8.8/json)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return ipinfoRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const ipinfo = createPiece({
  displayName: 'IPinfo',
  description: 'IP geolocation, ASN, and network intelligence API',
  logoUrl: 'https://weavz.io/integrations/ipinfo.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your IPinfo access token. Find it in your IPinfo account dashboard.',
    required: true,
  }),
  actions: [lookupIpAction, getAsnAction, customApiCallAction],
  triggers: [],
})
