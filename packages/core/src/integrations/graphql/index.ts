import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const GRAPHQL_METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'] as const

function valueToQueryParam(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function buildGraphqlUrl(rawUrl: unknown, queryParams?: JsonObject): URL {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error('URL is required')
  }

  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error('URL must be a valid URL')
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('URL must use http or https')
  }

  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) {
        const serialized = valueToQueryParam(item)
        if (serialized !== undefined) url.searchParams.append(key, serialized)
      }
      continue
    }
    const serialized = valueToQueryParam(value)
    if (serialized !== undefined) url.searchParams.set(key, serialized)
  }
  return url
}

function normalizeHeaders(value?: JsonObject): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (entry === undefined || entry === null) continue
    headers[key] = typeof entry === 'object' ? JSON.stringify(entry) : String(entry)
  }
  const lowerNames = new Set(Object.keys(headers).map(key => key.toLowerCase()))
  if (!lowerNames.has('content-type')) headers['content-type'] = 'application/json'
  if (!lowerNames.has('accept')) headers.accept = 'application/json'
  return headers
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

function httpErrorPayload(status: number, responseBody: unknown, requestBody: string) {
  return {
    response: {
      status,
      body: responseBody,
    },
    request: {
      body: requestBody,
    },
  }
}

const query = createAction({
  name: 'send_request',
  displayName: 'Send Request',
  description: 'Makes a GraphQL request.',
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'POST',
      options: {
        options: GRAPHQL_METHODS.map(method => ({ label: method, value: method })),
      },
    }),
    url: Property.ShortText({
      displayName: 'URL',
      required: true,
    }),
    queryParams: Property.Object({
      displayName: 'Query params',
      required: true,
    }),
    headers: Property.Object({
      displayName: 'Headers',
      required: true,
    }),
    query: Property.LongText({
      displayName: 'Query',
      required: true,
    }),
    variables: Property.Json({
      displayName: 'Variables',
      required: false,
    }),
    use_proxy: Property.Checkbox({
      displayName: 'Use Proxy',
      defaultValue: false,
      description: 'Use a proxy for this request',
      required: false,
    }),
    proxy_settings: Property.DynamicProperties({
      displayName: 'Proxy Settings',
      auth: PieceAuth.None(),
      refreshers: ['use_proxy'],
      required: false,
      props: async ({ use_proxy }) => {
        const fields: Record<string, any> = {}
        if (!use_proxy) return fields
        fields.proxy_host = Property.ShortText({
          displayName: 'Proxy Host',
          required: true,
        })
        fields.proxy_port = Property.Number({
          displayName: 'Proxy Port',
          required: true,
        })
        fields.proxy_username = Property.ShortText({
          displayName: 'Proxy Username',
          required: false,
        })
        fields.proxy_password = Property.ShortText({
          displayName: 'Proxy Password',
          required: false,
        })
        return fields
      },
    }),
    timeout: Property.Number({
      displayName: 'Timeout(in seconds)',
      required: false,
    }),
    failsafe: Property.Checkbox({
      displayName: 'No Error on Failure',
      required: false,
    }),
  },
  errorHandlingOptions: {
    continueOnFailure: { hide: true },
    retryOnFailure: { defaultValue: true },
  },
  async run(context) {
    const propsValue = context.propsValue as {
      method: string
      url: string
      queryParams?: JsonObject
      headers?: JsonObject
      query: string
      variables?: unknown
      use_proxy?: boolean
      timeout?: number
      failsafe?: boolean
    }

    const body = JSON.stringify({ query: propsValue.query, variables: propsValue.variables })
    if (propsValue.use_proxy) {
      const message = 'GraphQL proxy mode requires the native executor runtime.'
      if (propsValue.failsafe) return message
      throw new Error(message)
    }

    const method = String(propsValue.method || 'POST').toUpperCase()
    if (!GRAPHQL_METHODS.includes(method as typeof GRAPHQL_METHODS[number])) {
      throw new Error(`Unsupported GraphQL HTTP method: ${method}`)
    }
    if (typeof propsValue.query !== 'string' || propsValue.query.trim().length === 0) {
      throw new Error('Query is required')
    }

    const url = buildGraphqlUrl(propsValue.url, propsValue.queryParams)
    const headers = normalizeHeaders(propsValue.headers)
    let requestBody: BodyInit | undefined = body
    if (method === 'GET' || method === 'HEAD') {
      url.searchParams.set('query', propsValue.query)
      if (propsValue.variables !== undefined) url.searchParams.set('variables', JSON.stringify(propsValue.variables))
      requestBody = undefined
    }

    const controller = propsValue.timeout && propsValue.timeout > 0 ? new AbortController() : undefined
    const timeout = controller ? setTimeout(() => controller.abort(), Number(propsValue.timeout) * 1000) : undefined
    let response: Response
    try {
      response = await fetch(url.toString(), {
        method,
        headers,
        body: requestBody,
        signal: controller?.signal,
        redirect: 'manual',
      })
    } catch (error) {
      if (propsValue.failsafe) {
        return error instanceof Error ? error.message : String(error)
      }
      throw error
    } finally {
      if (timeout) clearTimeout(timeout)
    }

    const responseHeaders = Object.fromEntries(response.headers.entries())
    const responseBody = await parseResponse(response)
    if (response.status >= 400) {
      const payload = httpErrorPayload(response.status, responseBody, body)
      if (propsValue.failsafe) return payload
      throw new Error(JSON.stringify(payload))
    }
    return { status: response.status, headers: responseHeaders, body: responseBody }
  },
})

export const graphql = createPiece({
  displayName: 'GraphQL',
  auth: PieceAuth.None(),
  minimumSupportedRelease: '0.73.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/graphql.svg',
  categories: [PieceCategory.CORE],
  authors: ['mahmuthamet'],
  actions: [query],
  triggers: [],
})
