import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.easybroker.com/v1'

type JsonObject = Record<string, unknown>

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function easybrokerRequest(auth: unknown, path: string, options: { method?: string; body?: JsonObject; query?: Record<string, string | number | boolean | undefined> } = {}) {
  const url = new URL(`${BASE_URL}${path}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      'X-Authorization': secretTextValue(auth, 'EasyBroker API key'),
      'Content-Type': 'application/json',
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`EasyBroker API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List EasyBroker properties from your organization.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum 50.', required: false, defaultValue: 20 }),
    propertyTypes: Property.Array({ displayName: 'Property Types', required: false }),
    statuses: Property.Array({ displayName: 'Statuses', required: false }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: {
        options: [
          { label: 'Updated At Ascending', value: 'updated_at-asc' },
          { label: 'Updated At Descending', value: 'updated_at-desc' },
        ],
      },
    }),
  },
  async run(context) {
    const { page, limit, propertyTypes, statuses, sortBy } = context.propsValue as {
      page?: number
      limit?: number
      propertyTypes?: unknown[]
      statuses?: unknown[]
      sortBy?: string
    }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 20))
    if (sortBy) params.set('search[sort_by]', sortBy)
    if (Array.isArray(propertyTypes)) {
      propertyTypes.forEach(value => {
        if (value) params.append('search[property_types][]', String(value))
      })
    }
    if (Array.isArray(statuses)) {
      statuses.forEach(value => {
        if (value) params.append('search[statuses][]', String(value))
      })
    }
    return easybrokerRequest(context.auth, `/properties?${params}`)
  },
})

const getPropertyAction = createAction({
  name: 'get_property',
  displayName: 'Get Property',
  description: 'Retrieve detailed information for one EasyBroker property.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
  },
  async run(context) {
    const { propertyId } = context.propsValue as { propertyId: string }
    return easybrokerRequest(context.auth, `/properties/${encodeURIComponent(propertyId)}`)
  },
})

const createPropertyAction = createAction({
  name: 'create_property',
  displayName: 'Create Property',
  description: 'Create an EasyBroker property listing with the official beta property payload.',
  requireAuth: true,
  props: {
    body: Property.Json({
      displayName: 'Property Body',
      description: 'EasyBroker property body including property_type, title, description, status, operations, and location.',
      required: true,
    }),
  },
  async run(context) {
    const { body } = context.propsValue as { body: JsonObject }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Property Body must be a JSON object.')
    return easybrokerRequest(context.auth, '/properties', { method: 'POST', body })
  },
})

const createContactRequestAction = createAction({
  name: 'create_contact_request',
  displayName: 'Create Contact Request',
  description: 'Create or update a lead in EasyBroker for a property or free-form inquiry.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    propertyId: Property.ShortText({ displayName: 'Property ID', required: false }),
    message: Property.LongText({ displayName: 'Message', required: false }),
    source: Property.ShortText({ displayName: 'Source', required: true }),
    extraFields: Property.Json({ displayName: 'Extra Fields', required: false }),
  },
  async run(context) {
    const { name, phone, email, propertyId, message, source, extraFields } = context.propsValue as {
      name?: string
      phone?: string
      email?: string
      propertyId?: string
      message?: string
      source: string
      extraFields?: JsonObject
    }
    return easybrokerRequest(context.auth, '/contact_requests', {
      method: 'POST',
      body: {
        ...(extraFields || {}),
        name,
        phone,
        email,
        property_id: propertyId,
        message,
        source,
      },
    })
  },
})

function simpleListAction(name: string, displayName: string, description: string, path: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {},
    async run(context) {
      return easybrokerRequest(context.auth, path)
    },
  })
}

export const easybroker = createPiece({
  displayName: 'EasyBroker',
  description: 'Manage EasyBroker real-estate listings, leads, locations, property types, and catalog metadata.',
  logoUrl: 'https://weavz.io/integrations/easybroker.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'EasyBroker API key from the API for developers settings.',
    required: true,
  }),
  actions: [
    listPropertiesAction,
    getPropertyAction,
    createPropertyAction,
    createContactRequestAction,
    simpleListAction('list_locations', 'List Locations', 'List EasyBroker locations.', '/locations'),
    simpleListAction('list_property_types', 'List Property Types', 'List EasyBroker property types.', '/property_types'),
    simpleListAction('list_features', 'List Features', 'List EasyBroker property feature values.', '/features'),
  ],
  triggers: [],
})
