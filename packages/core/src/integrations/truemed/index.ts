import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type QueryValue = string | number | boolean | undefined | null
type TruemedAuth = {
  apiKey: string
  baseUrl?: string
}

const DEFAULT_BASE_URL = 'https://dev-api.truemed.com'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getAuth(auth: unknown): TruemedAuth {
  const value = customAuthProps<TruemedAuth>(auth, 'Truemed authentication')
  if (!value.apiKey?.trim()) throw new Error('Truemed API key is required.')
  return value
}

function baseUrl(auth: TruemedAuth): string {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'Truemed API base URL', DEFAULT_BASE_URL)
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function appendQuery(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

async function truemedRequest(
  authInput: unknown,
  path: string,
  options: { method?: string; query?: Record<string, QueryValue>; body?: JsonObject } = {},
) {
  const auth = getAuth(authInput)
  const method = options.method ?? 'GET'
  const response = await fetch(`${baseUrl(auth)}${appendQuery(path, options.query)}`, {
    method,
    headers: {
      'x-truemed-api-key': auth.apiKey.trim(),
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Truemed API error (${response.status}): ${text || response.statusText}`)
  return data
}

const createPaymentSessionAction = createAction({
  name: 'create_payment_session',
  displayName: 'Create Payment Session',
  description: 'Create a Truemed HSA/FSA payment session for a precise order and customer.',
  requireAuth: true,
  props: {
    customerEmail: Property.ShortText({ displayName: 'Customer Email', required: true }),
    customerName: Property.ShortText({ displayName: 'Customer Name', required: true }),
    totalAmount: Property.Number({ displayName: 'Total Amount Cents', required: true }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: true }),
    failureUrl: Property.ShortText({ displayName: 'Failure URL', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    orderItems: Property.Json({ displayName: 'Order Items JSON Array', required: true }),
    amountDetails: Property.Json({ displayName: 'Amount Details', required: true }),
    kind: Property.StaticDropdown({
      displayName: 'Kind',
      required: false,
      defaultValue: 'one_time_payment',
      options: { options: [{ label: 'One Time Payment', value: 'one_time_payment' }, { label: 'Authorization', value: 'authorization' }] },
    }),
    paymentToken: Property.ShortText({ displayName: 'Payment Token', required: false }),
    tokenize: Property.Checkbox({ displayName: 'Tokenize Payment Method', required: false, defaultValue: false }),
    customerState: Property.ShortText({ displayName: 'Customer State', description: 'Two-letter US state code.', required: false }),
    metadata: Property.LongText({ displayName: 'Metadata', description: 'String echoed by Truemed. Do not include sensitive information.', required: false }),
    extraBody: Property.Json({ displayName: 'Extra Request Body', description: 'Optional official CreatePaymentSessionRequest fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      customerEmail: string
      customerName: string
      totalAmount: number
      successUrl: string
      failureUrl: string
      idempotencyKey: string
      orderItems: unknown
      amountDetails: unknown
      kind?: string
      paymentToken?: string
      tokenize?: boolean
      customerState?: string
      metadata?: string
      extraBody?: unknown
    }
    return truemedRequest(context.auth, '/payments/v1/create_payment_session', {
      method: 'POST',
      body: {
        customer_email: props.customerEmail,
        customer_name: props.customerName,
        total_amount: props.totalAmount,
        success_url: props.successUrl,
        failure_url: props.failureUrl,
        idempotency_key: props.idempotencyKey,
        order_items: jsonArray(props.orderItems, 'Order Items JSON Array'),
        amount_details: jsonObject(props.amountDetails, 'Amount Details'),
        kind: props.kind,
        payment_token: props.paymentToken,
        tokenize: props.tokenize || undefined,
        customer_state: props.customerState,
        metadata: props.metadata,
        ...jsonObject(props.extraBody, 'Extra Request Body'),
      },
    })
  },
})

const getPaymentStatusAction = createAction({
  name: 'get_payment_status',
  displayName: 'Get Payment Status',
  description: 'Get Truemed payment session status by payment session ID.',
  requireAuth: true,
  props: {
    paymentSessionId: Property.ShortText({ displayName: 'Payment Session ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentSessionId: string }
    return truemedRequest(context.auth, `/payments/v1/payment_session/${encodeURIComponent(props.paymentSessionId)}`)
  },
})

const listPaymentSessionsAction = createAction({
  name: 'list_payment_sessions',
  displayName: 'List Payment Sessions',
  description: 'List Truemed payment sessions with bounded pagination and optional status filters.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    search: Property.ShortText({ displayName: 'Search', description: 'Search by payment session ID, user business ID, email, or name.', required: false }),
    paymentToken: Property.ShortText({ displayName: 'Payment Token', required: false }),
    includeOrderItems: Property.Checkbox({ displayName: 'Include Order Items', required: false, defaultValue: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { status?: string; search?: string; paymentToken?: string; includeOrderItems?: boolean; page?: number; pageSize?: number }
    return truemedRequest(context.auth, '/payments/v1/payment_sessions', {
      query: {
        status: props.status,
        search: props.search,
        payment_token: props.paymentToken,
        include_order_items: props.includeOrderItems,
        page: Math.max(1, Number(props.page ?? 1)),
        page_size: Math.max(1, Math.min(100, Number(props.pageSize ?? 30))),
      },
    })
  },
})

const captureSessionAction = createAction({
  name: 'capture_session',
  displayName: 'Capture Session',
  description: 'Capture an authorized Truemed payment session.',
  requireAuth: true,
  props: {
    paymentSessionId: Property.ShortText({ displayName: 'Payment Session ID', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    totalAmount: Property.Number({ displayName: 'Total Amount Cents', required: true }),
    itemDetails: Property.Json({ displayName: 'Item Details JSON Array', required: true }),
    final: Property.Checkbox({ displayName: 'Final Capture', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentSessionId: string; idempotencyKey: string; totalAmount: number; itemDetails: unknown; final?: boolean }
    return truemedRequest(context.auth, `/payments/v1/payment_session/${encodeURIComponent(props.paymentSessionId)}/capture`, {
      method: 'POST',
      body: {
        idempotency_key: props.idempotencyKey,
        total_amount: props.totalAmount,
        item_details: jsonArray(props.itemDetails, 'Item Details JSON Array'),
        final: props.final ?? true,
      },
    })
  },
})

const cancelSessionAction = createAction({
  name: 'cancel_payment_session',
  displayName: 'Cancel Payment Session',
  description: 'Cancel a pending Truemed payment session by exact ID.',
  requireAuth: true,
  props: {
    paymentSessionId: Property.ShortText({ displayName: 'Payment Session ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentSessionId: string }
    return truemedRequest(context.auth, `/payments/v1/payment_session/${encodeURIComponent(props.paymentSessionId)}/cancel`, { method: 'POST' })
  },
})

const voidSessionAction = createAction({
  name: 'void_session',
  displayName: 'Void Session',
  description: 'Void an authorized Truemed payment session by exact ID.',
  requireAuth: true,
  props: {
    paymentSessionId: Property.ShortText({ displayName: 'Payment Session ID', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentSessionId: string; idempotencyKey: string }
    return truemedRequest(context.auth, `/payments/v1/payment_session/${encodeURIComponent(props.paymentSessionId)}/void`, {
      method: 'POST',
      body: { idempotency_key: props.idempotencyKey },
    })
  },
})

const createRefundAction = createAction({
  name: 'create_refund',
  displayName: 'Create Refund',
  description: 'Create a Truemed refund for a payment session by exact ID.',
  requireAuth: true,
  props: {
    paymentId: Property.ShortText({ displayName: 'Payment ID', description: 'Payment identifier from the payment session detail.', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    amount: Property.Number({ displayName: 'Amount Cents', required: true }),
    reason: Property.ShortText({ displayName: 'Reason', required: true }),
    itemDetails: Property.Json({ displayName: 'Item Details JSON Array', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      paymentId: string
      idempotencyKey: string
      amount: number
      reason: string
      itemDetails: unknown
    }
    return truemedRequest(context.auth, '/payments/v1/refund', {
      method: 'POST',
      body: {
        payment_id: props.paymentId,
        idempotency_key: props.idempotencyKey,
        amount: props.amount,
        reason: props.reason,
        item_details: jsonArray(props.itemDetails, 'Item Details JSON Array'),
      },
    })
  },
})

const createPaymentTokenAction = createAction({
  name: 'create_payment_token',
  displayName: 'Create Payment Token',
  description: 'Create a Truemed payment token provisioning request.',
  requireAuth: true,
  props: {
    customerEmail: Property.ShortText({ displayName: 'Customer Email', required: true }),
    customerName: Property.ShortText({ displayName: 'Customer Name', required: true }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: true }),
    failureUrl: Property.ShortText({ displayName: 'Failure URL', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    orderItems: Property.Json({ displayName: 'Order Items JSON Array', required: true }),
    extraBody: Property.Json({ displayName: 'Extra Request Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      customerEmail: string
      customerName: string
      successUrl: string
      failureUrl: string
      idempotencyKey: string
      orderItems: unknown
      extraBody?: unknown
    }
    return truemedRequest(context.auth, '/api/v1/payment_tokens/create', {
      method: 'POST',
      body: {
        customer_email: props.customerEmail,
        customer_name: props.customerName,
        success_url: props.successUrl,
        failure_url: props.failureUrl,
        idempotency_key: props.idempotencyKey,
        order_items: jsonArray(props.orderItems, 'Order Items JSON Array'),
        ...jsonObject(props.extraBody, 'Extra Request Body'),
      },
    })
  },
})

const retrievePaymentTokenAction = createAction({
  name: 'retrieve_payment_token',
  displayName: 'Retrieve Payment Token',
  description: 'Retrieve one Truemed payment token by token ID.',
  requireAuth: true,
  props: {
    paymentToken: Property.ShortText({ displayName: 'Payment Token', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentToken: string }
    return truemedRequest(context.auth, `/api/v1/payment_tokens/${encodeURIComponent(props.paymentToken)}`)
  },
})

const listPaymentTokensAction = createAction({
  name: 'list_payment_tokens',
  displayName: 'List Payment Tokens',
  description: 'List Truemed payment tokens with bounded pagination.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { email?: string; name?: string; page?: number; pageSize?: number }
    return truemedRequest(context.auth, '/api/v1/payment_tokens', {
      query: {
        email: props.email,
        name: props.name,
        page: Math.max(1, Number(props.page ?? 1)),
        page_size: Math.max(1, Math.min(100, Number(props.pageSize ?? 30))),
      },
    })
  },
})

const updatePaymentTokenAction = createAction({
  name: 'update_payment_token',
  displayName: 'Update Payment Token',
  description: 'Create a Truemed update flow for an existing payment token.',
  requireAuth: true,
  props: {
    paymentToken: Property.ShortText({ displayName: 'Payment Token', required: true }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: true }),
    failureUrl: Property.ShortText({ displayName: 'Failure URL', required: true }),
    extraBody: Property.Json({ displayName: 'Extra Request Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentToken: string; successUrl: string; failureUrl: string; extraBody?: unknown }
    return truemedRequest(context.auth, `/api/v1/payment_tokens/${encodeURIComponent(props.paymentToken)}/update`, {
      method: 'POST',
      body: {
        success_url: props.successUrl,
        failure_url: props.failureUrl,
        ...jsonObject(props.extraBody, 'Extra Request Body'),
      },
    })
  },
})

const deletePaymentTokenAction = createAction({
  name: 'delete_payment_token',
  displayName: 'Delete Payment Token',
  description: 'Delete one Truemed payment token by exact token ID.',
  requireAuth: true,
  props: {
    paymentToken: Property.ShortText({ displayName: 'Payment Token', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { paymentToken: string }
    return truemedRequest(context.auth, `/api/v1/payment_tokens/${encodeURIComponent(props.paymentToken)}/delete`, {
      method: 'POST',
    })
  },
})

const listQualificationSessionsAction = createAction({
  name: 'list_qualification_sessions',
  displayName: 'List Qualification Sessions',
  description: 'List Truemed qualification sessions with bounded pagination.',
  requireAuth: true,
  props: {
    status: Property.ShortText({ displayName: 'Status', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { status?: string; search?: string; page?: number; pageSize?: number }
    return truemedRequest(context.auth, '/api/v1/qualification_sessions', {
      query: {
        status: props.status,
        search: props.search,
        page: Math.max(1, Number(props.page ?? 1)),
        page_size: Math.max(1, Math.min(100, Number(props.pageSize ?? 30))),
      },
    })
  },
})

const getQualificationSessionAction = createAction({
  name: 'get_qualification_session',
  displayName: 'Get Qualification Session',
  description: 'Get one Truemed qualification session by exact ID.',
  requireAuth: true,
  props: {
    qualificationSessionId: Property.ShortText({ displayName: 'Qualification Session ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { qualificationSessionId: string }
    return truemedRequest(context.auth, `/api/v1/qualification_session/${encodeURIComponent(props.qualificationSessionId)}`)
  },
})

const updateQualificationSessionAction = createAction({
  name: 'update_qualification_session',
  displayName: 'Update Qualification Session',
  description: 'Create a Truemed update flow for an existing qualification session.',
  requireAuth: true,
  props: {
    qualificationSessionId: Property.ShortText({ displayName: 'Qualification Session ID', required: true }),
    idempotencyKey: Property.ShortText({ displayName: 'Idempotency Key', required: true }),
    successUrl: Property.ShortText({ displayName: 'Success URL', required: false }),
    failureUrl: Property.ShortText({ displayName: 'Failure URL', required: false }),
    extraBody: Property.Json({ displayName: 'Extra Request Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { qualificationSessionId: string; idempotencyKey: string; successUrl?: string; failureUrl?: string; extraBody?: unknown }
    return truemedRequest(context.auth, `/api/v1/qualification_session/${encodeURIComponent(props.qualificationSessionId)}/update`, {
      method: 'POST',
      body: compact({
        idempotency_key: props.idempotencyKey,
        success_url: props.successUrl,
        failure_url: props.failureUrl,
        ...jsonObject(props.extraBody, 'Extra Request Body'),
      }),
    })
  },
})

const listCatalogItemsAction = createAction({
  name: 'list_catalog_items',
  displayName: 'List Catalog Items',
  description: 'List Truemed catalog items and eligibility metadata with bounded pagination.',
  requireAuth: true,
  props: {
    eligibility: Property.ShortText({ displayName: 'Eligibility', required: false }),
    updatedAfter: Property.ShortText({ displayName: 'Updated After', description: 'ISO date/time filter.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { eligibility?: string; updatedAfter?: string; page?: number; pageSize?: number }
    return truemedRequest(context.auth, '/api/v1/product_catalog/items/list', {
      query: {
        eligibility: props.eligibility,
        updated_after: props.updatedAfter,
        page: Math.max(1, Number(props.page ?? 1)),
        page_size: Math.max(1, Math.min(100, Number(props.pageSize ?? 30))),
      },
    })
  },
})

const getCatalogItemDetailAction = createAction({
  name: 'get_catalog_item_detail',
  displayName: 'Get Catalog Item Detail',
  description: 'Get one Truemed catalog item by SKU.',
  requireAuth: true,
  props: {
    sku: Property.ShortText({ displayName: 'SKU', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { sku: string }
    return truemedRequest(context.auth, '/api/v1/product_catalog/items/detail', {
      method: 'POST',
      body: { sku: props.sku },
    })
  },
})

function catalogItemWriteAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      sku: Property.ShortText({ displayName: 'SKU', required: true }),
      name: Property.ShortText({ displayName: 'Name', required: true }),
      description: Property.LongText({ displayName: 'Description', required: true }),
      url: Property.ShortText({ displayName: 'URL', required: true }),
      imageUrls: Property.Json({ displayName: 'Image URLs JSON Array', required: true }),
      gtin: Property.ShortText({ displayName: 'GTIN', required: false }),
      productId: Property.ShortText({ displayName: 'Product ID', required: false }),
      metadata: Property.Json({ displayName: 'Metadata', required: false }),
    },
    async run(context) {
      const props = context.propsValue as unknown as {
        sku: string
        name: string
        description: string
        url: string
        imageUrls: unknown
        gtin?: string
        productId?: string
        metadata?: unknown
      }
      return truemedRequest(context.auth, path, {
        method: 'POST',
        body: compact({
          sku: props.sku,
          name: props.name,
          description: props.description,
          url: props.url,
          image_urls: jsonArray(props.imageUrls, 'Image URLs JSON Array'),
          gtin: props.gtin,
          product_id: props.productId,
          metadata: hasValue(props.metadata) ? jsonObject(props.metadata, 'Metadata') : undefined,
        }),
      })
    },
  })
}

const createCatalogItemAction = catalogItemWriteAction('create_catalog_item', 'Create Catalog Item', '/api/v1/product_catalog/items/create', 'Create a Truemed catalog item.')
const updateCatalogItemAction = catalogItemWriteAction('update_catalog_item', 'Update Catalog Item', '/api/v1/product_catalog/items/update', 'Update a Truemed catalog item by SKU.')

const checkTruemedCheckoutMethodAction = createAction({
  name: 'check_truemed_checkout_method',
  displayName: 'Check Truemed Checkout Method',
  description: 'Check Truemed checkout eligibility for a bounded list of catalog items.',
  requireAuth: true,
  props: {
    items: Property.Json({ displayName: 'Items JSON Array', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { items: unknown }
    return truemedRequest(context.auth, '/api/v1/product_catalog/truemed_checkout_method', {
      method: 'POST',
      body: { items: jsonArray(props.items, 'Items JSON Array') },
    })
  },
})

function headerValue(headers: Record<string, unknown> | undefined, name: string): string {
  const key = Object.keys(headers ?? {}).find((entry) => entry.toLowerCase() === name.toLowerCase())
  const value = key ? headers?.[key] : undefined
  return typeof value === 'string' ? value : Array.isArray(value) ? String(value[0] ?? '') : ''
}

const truemedWebhookTrigger = createTrigger({
  name: 'webhook_event_received',
  displayName: 'Webhook Event Received',
  description: 'Receive manually configured Truemed payment, token, qualification, or catalog webhooks. The x-truemed-api-key header is checked when available.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: true,
  props: {
    eventType: Property.StaticDropdown({
      displayName: 'Event Type',
      required: false,
      options: {
        options: [
          { label: 'Any', value: 'any' },
          { label: 'Payment Session Complete', value: 'payment_session_complete' },
          { label: 'Payment Token Updated', value: 'payment_token_updated' },
          { label: 'Qualification Session Complete', value: 'qualification_session_complete' },
          { label: 'Item Eligibility Updated', value: 'item_eligibility_updated' },
        ],
      },
    }),
  },
  sampleData: {
    payment_session_id: 'd290f1ee-6c54-4b01-90e6-d701748f0851',
    status: 'approved',
  },
  async onEnable(context) {
    await context.store.put('webhookUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('webhookUrl')
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const headers = context.payload.headers as Record<string, unknown> | undefined
    const provided = headerValue(headers, 'x-truemed-api-key')
    if (provided && provided !== auth.apiKey.trim()) return []
    const body = context.payload.body as JsonObject
    const props = context.propsValue as unknown as { eventType?: string }
    const requested = props.eventType || 'any'
    const inferred =
      body.payment_token ? 'payment_token_updated'
        : body.qualification_session_id ? 'qualification_session_complete'
          : body.catalog_item_id || body.sku ? 'item_eligibility_updated'
            : 'payment_session_complete'
    if (requested !== 'any' && requested !== inferred) return []
    return [{ ...body, _truemed_event_type: inferred, _truemed_api_key_header_checked: Boolean(provided) }]
  },
})

export const truemed = createPiece({
  displayName: 'Truemed',
  description: 'HSA/FSA payments, qualification sessions, payment tokens, catalog eligibility, refunds, voids, captures, and webhooks.',
  logoUrl: 'https://weavz.io/integrations/truemed.svg',
  authors: [],
  categories: [PieceCategory.COMMERCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Truemed API Key',
    description: 'Truemed sales channel API key. The default base URL follows the public developer sandbox docs.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.ShortText({ displayName: 'API Base URL', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  actions: [
    createPaymentSessionAction,
    getPaymentStatusAction,
    listPaymentSessionsAction,
    captureSessionAction,
    cancelSessionAction,
    voidSessionAction,
    createRefundAction,
    createPaymentTokenAction,
    retrievePaymentTokenAction,
    listPaymentTokensAction,
    updatePaymentTokenAction,
    deletePaymentTokenAction,
    listQualificationSessionsAction,
    getQualificationSessionAction,
    updateQualificationSessionAction,
    listCatalogItemsAction,
    getCatalogItemDetailAction,
    createCatalogItemAction,
    updateCatalogItemAction,
    checkTruemedCheckoutMethodAction,
  ],
  triggers: [truemedWebhookTrigger],
})
