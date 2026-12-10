import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://site-api.datocms.com'

async function datocmsRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'X-Api-Version': '3',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`DatoCMS API error (${response.status}): ${error}`)
  }
  if (method === 'DELETE') return { success: true }
  return response.json()
}

const listItemTypesAction = createAction({
  name: 'list_item_types',
  displayName: 'List Item Types (Models)',
  description: 'List all content models (item types) in the DatoCMS project',
  requireAuth: true,
  props: {},
  async run(context) {
    return datocmsRequest(context.auth as unknown as string, '/item-types')
  },
})

const listItemsAction = createAction({
  name: 'list_items',
  displayName: 'List Items (Records)',
  description: 'List records of a specific content model',
  requireAuth: true,
  props: {
    itemTypeId: Property.ShortText({
      displayName: 'Item Type ID',
      description: 'The ID of the content model (item type) to query records for',
      required: true,
    }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 20 }),
    orderBy: Property.ShortText({
      displayName: 'Order By',
      description: 'Field to order by (e.g., created_at_DESC, updated_at_ASC)',
      required: false,
    }),
    filterByField: Property.ShortText({
      displayName: 'Filter Field',
      description: 'Field name to filter by (optional)',
      required: false,
    }),
    filterByValue: Property.ShortText({
      displayName: 'Filter Value',
      description: 'Value to filter by (optional)',
      required: false,
    }),
  },
  async run(context) {
    const { itemTypeId, page, perPage, orderBy, filterByField, filterByValue } = context.propsValue as unknown as {
      itemTypeId: string
      page?: number
      perPage?: number
      orderBy?: string
      filterByField?: string
      filterByValue?: string
    }
    const params = new URLSearchParams()
    params.set('filter[type]', itemTypeId)
    params.set('page[number]', String(page ?? 1))
    params.set('page[limit]', String(perPage ?? 20))
    if (orderBy) params.set('order_by', orderBy)
    if (filterByField && filterByValue) {
      params.set(`filter[fields][${filterByField}][eq]`, filterByValue)
    }
    return datocmsRequest(context.auth as unknown as string, `/items?${params}`)
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item (Record)',
  description: 'Get a specific record by its ID',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
  },
  async run(context) {
    const { itemId } = context.propsValue as unknown as { itemId: string }
    return datocmsRequest(context.auth as unknown as string, `/items/${itemId}`)
  },
})

const createItemAction = createAction({
  name: 'create_item',
  displayName: 'Create Item (Record)',
  description: 'Create a new record for a specific content model',
  requireAuth: true,
  props: {
    itemTypeId: Property.ShortText({
      displayName: 'Item Type ID',
      description: 'The ID of the content model to create the record in',
      required: true,
    }),
    attributes: Property.Json({
      displayName: 'Attributes',
      description: 'Record field values as a JSON object (e.g., {"title": "Hello", "body": "World"})',
      required: true,
    }),
  },
  async run(context) {
    const { itemTypeId, attributes } = context.propsValue as unknown as {
      itemTypeId: string
      attributes: Record<string, unknown>
    }
    return datocmsRequest(context.auth as unknown as string, '/items', 'POST', {
      data: {
        type: 'item',
        attributes,
        relationships: {
          item_type: {
            data: { id: itemTypeId, type: 'item_type' },
          },
        },
      },
    })
  },
})

const updateItemAction = createAction({
  name: 'update_item',
  displayName: 'Update Item (Record)',
  description: 'Update an existing record by its ID',
  requireAuth: true,
  props: {
    itemId: Property.ShortText({ displayName: 'Item ID', required: true }),
    attributes: Property.Json({
      displayName: 'Attributes',
      description: 'Fields to update as a JSON object (e.g., {"title": "Updated Title"})',
      required: true,
    }),
  },
  async run(context) {
    const { itemId, attributes } = context.propsValue as unknown as {
      itemId: string
      attributes: Record<string, unknown>
    }
    return datocmsRequest(context.auth as unknown as string, `/items/${itemId}`, 'PUT', {
      data: {
        type: 'item',
        id: itemId,
        attributes,
      },
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the DatoCMS Content Management API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return datocmsRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const datocms = createPiece({
  displayName: 'DatoCMS',
  description: 'Headless CMS for structured content management with a powerful API',
  logoUrl: 'https://weavz.io/integrations/datocms.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your DatoCMS API token with read/write permissions. Find it under Settings > API Tokens.',
    required: true,
  }),
  actions: [
    listItemTypesAction,
    listItemsAction,
    getItemAction,
    createItemAction,
    updateItemAction,
    customApiCallAction,
  ],
  triggers: [],
})
