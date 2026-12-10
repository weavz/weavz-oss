import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

async function abstractRequest(url: string) {
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Abstract API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const validateEmailAction = createAction({
  name: 'validate_email',
  displayName: 'Validate Email',
  description: 'Validate an email address for deliverability and quality',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'The email address to validate', required: true }),
  },
  async run(context) {
    const { email } = context.propsValue as unknown as { email: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams({ api_key: token, email })
    return abstractRequest(`https://emailvalidation.abstractapi.com/v1/?${params}`)
  },
})

const geolocateIpAction = createAction({
  name: 'geolocate_ip',
  displayName: 'Geolocate IP',
  description: 'Get geolocation data for an IP address',
  requireAuth: true,
  props: {
    ip_address: Property.ShortText({ displayName: 'IP Address', description: 'The IP address to geolocate', required: true }),
  },
  async run(context) {
    const { ip_address } = context.propsValue as unknown as { ip_address: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams({ api_key: token, ip_address })
    return abstractRequest(`https://ipgeolocation.abstractapi.com/v1/?${params}`)
  },
})

const checkPhoneAction = createAction({
  name: 'check_phone',
  displayName: 'Check Phone',
  description: 'Validate and get details about a phone number',
  requireAuth: true,
  props: {
    phone: Property.ShortText({ displayName: 'Phone Number', description: 'The phone number to validate', required: true }),
  },
  async run(context) {
    const { phone } = context.propsValue as unknown as { phone: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams({ api_key: token, phone })
    return abstractRequest(`https://phonevalidation.abstractapi.com/v1/?${params}`)
  },
})

const getHolidaysAction = createAction({
  name: 'get_holidays',
  displayName: 'Get Holidays',
  description: 'Get public holidays for a country and year',
  requireAuth: true,
  props: {
    country: Property.ShortText({ displayName: 'Country', description: 'ISO alpha-2 country code (e.g. US, GB)', required: true }),
    year: Property.Number({ displayName: 'Year', description: 'The year to get holidays for', required: true }),
    month: Property.Number({ displayName: 'Month', description: 'Filter by month (1-12)', required: false }),
    day: Property.Number({ displayName: 'Day', description: 'Filter by day (1-31)', required: false }),
  },
  async run(context) {
    const { country, year, month, day } = context.propsValue as unknown as {
      country: string; year: number; month?: number; day?: number
    }
    const token = context.auth as unknown as string
    const params = new URLSearchParams({ api_key: token, country, year: String(year) })
    if (month !== undefined) params.set('month', String(month))
    if (day !== undefined) params.set('day', String(day))
    return abstractRequest(`https://holidays.abstractapi.com/v1/?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Abstract API call with a full URL',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Full URL', description: 'Complete API URL (e.g. https://emailvalidation.abstractapi.com/v1/?api_key=...&email=...)', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }] },
    }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, body } = context.propsValue as unknown as { url: string; method: string; body?: Record<string, unknown> }
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`Abstract API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

export const abstractApi = createPiece({
  displayName: 'Abstract API',
  description: 'Suite of APIs for email validation, IP geolocation, phone validation, and more',
  logoUrl: 'https://weavz.io/integrations/abstract-api.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Abstract API key. Find it in your Abstract dashboard.',
    required: true,
  }),
  actions: [validateEmailAction, geolocateIpAction, checkPhoneAction, getHolidaysAction, customApiCallAction],
  triggers: [],
})
