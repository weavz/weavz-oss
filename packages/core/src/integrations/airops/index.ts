import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.airops.com/public_api'

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function appendQuery(url: URL, query?: Record<string, unknown>) {
  if (!query) return
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text.trim()) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

async function airopsRequest(token: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`AirOps API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listAppsAction = createAction({
  name: 'list_apps',
  displayName: 'List Apps',
  description: 'List AirOps apps available to the workspace API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return airopsRequest(context.auth as unknown as string, '/airops_apps')
  },
})

const getAppAction = createAction({
  name: 'get_app',
  displayName: 'Get App',
  description: 'Retrieve details for an AirOps app by UUID.',
  requireAuth: true,
  props: {
    appUuid: Property.ShortText({ displayName: 'App UUID', required: true }),
  },
  async run(context) {
    const { appUuid } = context.propsValue as unknown as { appUuid: string }
    return airopsRequest(context.auth as unknown as string, `/airops_apps/${encodeURIComponent(appUuid)}`)
  },
})

const executeAppAction = createAction({
  name: 'execute_app',
  displayName: 'Execute App',
  description: 'Run a published AirOps app synchronously.',
  requireAuth: true,
  props: {
    appUuid: Property.ShortText({ displayName: 'App UUID', required: true }),
    inputs: Property.Json({ displayName: 'Inputs', required: true }),
    versionSlug: Property.Number({ displayName: 'Version Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appUuid: string; inputs: Record<string, unknown>; versionSlug?: number }
    return airopsRequest(context.auth as unknown as string, `/airops_apps/${encodeURIComponent(props.appUuid)}/execute`, {
      method: 'POST',
      body: { inputs: props.inputs, ...(props.versionSlug ? { version_slug: props.versionSlug } : {}) },
    })
  },
})

const asyncExecuteAppAction = createAction({
  name: 'async_execute_app',
  displayName: 'Async Execute App',
  description: 'Queue a published AirOps app execution and return the execution identifier.',
  requireAuth: true,
  props: {
    appUuid: Property.ShortText({ displayName: 'App UUID', required: true }),
    inputs: Property.Json({ displayName: 'Inputs', required: true }),
    versionSlug: Property.Number({ displayName: 'Version Slug', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appUuid: string; inputs: Record<string, unknown>; versionSlug?: number }
    return airopsRequest(context.auth as unknown as string, `/airops_apps/${encodeURIComponent(props.appUuid)}/async_execute`, {
      method: 'POST',
      body: { inputs: props.inputs, ...(props.versionSlug ? { version_slug: props.versionSlug } : {}) },
    })
  },
})

const listExecutionsAction = createAction({
  name: 'list_executions',
  displayName: 'List Executions',
  description: 'List executions for an AirOps app with cursor pagination.',
  requireAuth: true,
  props: {
    appId: Property.Number({ displayName: 'App ID', description: 'Numeric AirOps app ID used by the executions endpoint.', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    items: Property.Number({ displayName: 'Items', description: '1 to 100.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appId: number; cursor?: string; items?: number }
    return airopsRequest(context.auth as unknown as string, `/airops_apps/${props.appId}/executions`, {
      query: { cursor: props.cursor, items: Math.min(Math.max(props.items ?? 50, 1), 100) },
    })
  },
})

export const airops = createPiece({
  displayName: 'AirOps',
  description: 'Run AirOps content and AI workflows, inspect apps, and review execution history.',
  logoUrl: 'https://weavz.io/integrations/airops.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'AirOps workspace API key used as a Bearer token.',
    required: true,
  }),
  actions: [listAppsAction, getAppAction, executeAppAction, asyncExecuteAppAction, listExecutionsAction],
  triggers: [],
})
