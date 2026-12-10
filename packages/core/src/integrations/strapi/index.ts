import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type StrapiAuth = { baseUrl: string; apiToken: string }

function strapiBaseUrl(auth: StrapiAuth) {
  return `${auth.baseUrl.replace(/\/+$/, '')}/api`
}

function appendJsonParams(params: URLSearchParams, prefix: string, value: unknown) {
  if (value == null || value === '') return
  const parsed = parseJson(value, prefix)
  if (Array.isArray(parsed)) {
    parsed.forEach((item, index) => appendJsonParams(params, `${prefix}[${index}]`, item))
    return
  }
  if (typeof parsed === 'object' && parsed !== null) {
    for (const [key, nested] of Object.entries(parsed as Record<string, unknown>)) {
      appendJsonParams(params, `${prefix}[${key}]`, nested)
    }
    return
  }
  params.set(prefix, String(parsed))
}

function parseJson(value: unknown, label: string): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return undefined
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    throw new Error(`Invalid JSON in ${label}`)
  }
}

function parseCsv(value: unknown): string[] {
  if (value == null || value === '') return []
  if (Array.isArray(value)) return value.map(item => String(item)).filter(Boolean)
  return String(value).split(',').map(item => item.trim()).filter(Boolean)
}

async function strapiRequest(auth: StrapiAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${strapiBaseUrl(auth)}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiToken}`,
      'Content-Type': 'application/json',
    },
    ...(body != null ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Strapi API error (${response.status}): ${error}`)
  }
  if (response.status === 204) return { success: true }
  return response.json()
}

function buildEntryQuery(props: {
  page?: number
  pageSize?: number
  sort?: unknown
  filters?: unknown
  populate?: string
  fields?: string
  locale?: string
  status?: string
}) {
  const params = new URLSearchParams()
  params.set('pagination[page]', String(Math.max(Number(props.page ?? 1), 1)))
  params.set('pagination[pageSize]', String(Math.min(Math.max(Number(props.pageSize ?? 25), 1), 100)))
  appendJsonParams(params, 'sort', props.sort)
  appendJsonParams(params, 'filters', props.filters)
  for (const field of parseCsv(props.fields)) params.append('fields', field)
  if (props.populate) params.set('populate', props.populate)
  if (props.locale) params.set('locale', props.locale)
  if (props.status && props.status !== 'default') params.set('status', props.status)
  const query = params.toString()
  return query ? `?${query}` : ''
}

const commonQueryProps = {
  populate: Property.ShortText({ displayName: 'Populate', description: 'Optional Strapi populate parameter, for example * or category,author.', required: false }),
  fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated top-level fields to return.', required: false }),
  locale: Property.ShortText({ displayName: 'Locale', description: 'Optional locale code when i18n is enabled.', required: false }),
  status: Property.StaticDropdown({
    displayName: 'Document Status',
    description: 'Use Published or Draft for Strapi 5 draft/publish content types.',
    required: false,
    defaultValue: 'default',
    options: {
      options: [
        { label: 'Default', value: 'default' },
        { label: 'Published', value: 'published' },
        { label: 'Draft', value: 'draft' },
      ],
    },
  }),
}

const listEntriesAction = createAction({
  name: 'list_entries',
  displayName: 'List Entries',
  description: 'List Strapi entries for a collection type with pagination, filters, sort, and populate options.',
  requireAuth: true,
  props: {
    contentType: Property.ShortText({ displayName: 'Content Type', description: 'Plural API ID, for example articles or products.', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    sort: Property.Json({ displayName: 'Sort', description: 'Optional Strapi sort value, for example ["publishedAt:desc"].', required: false }),
    filters: Property.Json({ displayName: 'Filters', description: 'Optional Strapi filters object, for example {"title":{"$containsi":"launch"}}.', required: false }),
    ...commonQueryProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      contentType: string
      pageSize?: number
      page?: number
      sort?: unknown
      filters?: unknown
      populate?: string
      fields?: string
      locale?: string
      status?: string
    }
    const auth = customAuthProps<StrapiAuth>(context.auth, 'Strapi authentication')
    return strapiRequest(auth, `/${props.contentType}${buildEntryQuery(props)}`)
  },
})

const searchEntriesAction = createAction({
  name: 'search_entries',
  displayName: 'Search Entries',
  description: 'Search a text field in a Strapi collection using a contains-insensitive filter.',
  requireAuth: true,
  props: {
    contentType: Property.ShortText({ displayName: 'Content Type', description: 'Plural API ID, for example articles.', required: true }),
    field: Property.ShortText({ displayName: 'Field', description: 'Field to search, for example title.', required: true }),
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 25 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    ...commonQueryProps,
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      contentType: string
      field: string
      query: string
      pageSize?: number
      page?: number
      populate?: string
      fields?: string
      locale?: string
      status?: string
    }
    const filters = { [props.field]: { $containsi: props.query } }
    const auth = customAuthProps<StrapiAuth>(context.auth, 'Strapi authentication')
    return strapiRequest(auth, `/${props.contentType}${buildEntryQuery({ ...props, filters })}`)
  },
})

const getEntryAction = createAction({
  name: 'get_entry',
  displayName: 'Get Entry',
  description: 'Get a Strapi entry by document ID or numeric ID.',
  requireAuth: true,
  props: {
    contentType: Property.ShortText({ displayName: 'Content Type', description: 'Plural API ID, for example articles.', required: true }),
    entryId: Property.ShortText({ displayName: 'Entry ID', description: 'Document ID or numeric ID accepted by your Strapi API.', required: true }),
    ...commonQueryProps,
  },
  async run(context) {
    const { contentType, entryId, populate, fields, locale, status } = context.propsValue as unknown as {
      contentType: string
      entryId: string
      populate?: string
      fields?: string
      locale?: string
      status?: string
    }
    const auth = customAuthProps<StrapiAuth>(context.auth, 'Strapi authentication')
    const query = buildEntryQuery({ page: 1, pageSize: 1, populate, fields, locale, status })
    const cleanQuery = query.replace(/^\?pagination%5Bpage%5D=1&pagination%5BpageSize%5D=1&?/, '?').replace(/^\?$/, '')
    return strapiRequest(auth, `/${contentType}/${entryId}${cleanQuery}`)
  },
})

const createEntryAction = createAction({
  name: 'create_entry',
  displayName: 'Create Entry',
  description: 'Create a Strapi entry. Draft/publish behavior follows the content type and token permissions.',
  requireAuth: true,
  props: {
    contentType: Property.ShortText({ displayName: 'Content Type', description: 'Plural API ID, for example articles.', required: true }),
    data: Property.Json({ displayName: 'Data', description: 'Entry fields as a JSON object.', required: true }),
    locale: Property.ShortText({ displayName: 'Locale', description: 'Optional locale code when i18n is enabled.', required: false }),
  },
  async run(context) {
    const { contentType, data, locale } = context.propsValue as unknown as { contentType: string; data: Record<string, unknown>; locale?: string }
    const auth = customAuthProps<StrapiAuth>(context.auth, 'Strapi authentication')
    const query = locale ? `?${new URLSearchParams({ locale })}` : ''
    return strapiRequest(auth, `/${contentType}${query}`, 'POST', { data })
  },
})

const updateEntryAction = createAction({
  name: 'update_entry',
  displayName: 'Update Entry',
  description: 'Update fields on an existing Strapi entry.',
  requireAuth: true,
  props: {
    contentType: Property.ShortText({ displayName: 'Content Type', description: 'Plural API ID, for example articles.', required: true }),
    entryId: Property.ShortText({ displayName: 'Entry ID', description: 'Document ID or numeric ID accepted by your Strapi API.', required: true }),
    data: Property.Json({ displayName: 'Data', description: 'Fields to update as a JSON object.', required: true }),
    locale: Property.ShortText({ displayName: 'Locale', description: 'Optional locale code when i18n is enabled.', required: false }),
  },
  async run(context) {
    const { contentType, entryId, data, locale } = context.propsValue as unknown as {
      contentType: string
      entryId: string
      data: Record<string, unknown>
      locale?: string
    }
    const auth = customAuthProps<StrapiAuth>(context.auth, 'Strapi authentication')
    const query = locale ? `?${new URLSearchParams({ locale })}` : ''
    return strapiRequest(auth, `/${contentType}/${entryId}${query}`, 'PUT', { data })
  },
})

export const strapi = createPiece({
  displayName: 'Strapi',
  description: 'Open-source headless CMS for building content APIs',
  logoUrl: 'https://weavz.io/integrations/strapi.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Strapi instance URL and Content API token.',
    required: true,
    props: {
      baseUrl: Property.ShortText({ displayName: 'Base URL', description: 'Your Strapi instance URL, for example https://myapp.strapi.io.', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', description: 'Strapi Content API token with permissions for the selected content types.', required: true }),
    },
  }),
  actions: [listEntriesAction, searchEntriesAction, getEntryAction, createEntryAction, updateEntryAction],
  triggers: [],
})
