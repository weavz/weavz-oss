import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.agentmail.to/v0'

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function addQuery(url: URL, query?: Record<string, unknown>) {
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

async function agentMailRequest(token: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${BASE_URL}${path}`)
  addQuery(url, options.query)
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
  if (!response.ok) throw new Error(`AgentMail API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function splitRecipients(value?: string | string[]): string[] | undefined {
  if (Array.isArray(value)) return value.map(String).filter(Boolean)
  return value?.split(',').map(item => item.trim()).filter(Boolean)
}

const createInboxAction = createAction({
  name: 'create_inbox',
  displayName: 'Create Inbox',
  description: 'Create an AgentMail inbox for an agent identity.',
  requireAuth: true,
  props: {
    username: Property.ShortText({ displayName: 'Username', required: false }),
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: false }),
    clientId: Property.ShortText({ displayName: 'Idempotency Key', description: 'Optional client_id value for safe retries when creating an inbox.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { username?: string; domain?: string; displayName?: string; clientId?: string; metadata?: Record<string, unknown> }
    return agentMailRequest(context.auth as unknown as string, '/inboxes', {
      method: 'POST',
      body: {
        ...(props.username ? { username: props.username } : {}),
        ...(props.domain ? { domain: props.domain } : {}),
        ...(props.displayName ? { display_name: props.displayName } : {}),
        ...(props.clientId ? { client_id: props.clientId } : {}),
        ...(props.metadata ? { metadata: props.metadata } : {}),
      },
    })
  },
})

const listInboxesAction = createAction({
  name: 'list_inboxes',
  displayName: 'List Inboxes',
  description: 'List AgentMail inboxes in the organization.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { limit?: number; pageToken?: string }
    return agentMailRequest(context.auth as unknown as string, '/inboxes', { query: { limit: props.limit ?? 50, page_token: props.pageToken } })
  },
})

const getInboxAction = createAction({
  name: 'get_inbox',
  displayName: 'Get Inbox',
  description: 'Get an AgentMail inbox by inbox ID.',
  requireAuth: true,
  props: {
    inboxId: Property.ShortText({ displayName: 'Inbox ID', required: true }),
  },
  async run(context) {
    const { inboxId } = context.propsValue as unknown as { inboxId: string }
    return agentMailRequest(context.auth as unknown as string, `/inboxes/${encodeURIComponent(inboxId)}`)
  },
})

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send an email from an AgentMail inbox.',
  requireAuth: true,
  props: {
    inboxId: Property.ShortText({ displayName: 'Inbox ID', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Comma-separated recipients. AgentMail supports up to 50 total recipients across To, CC, and BCC.', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    text: Property.LongText({ displayName: 'Text Body', required: false }),
    html: Property.LongText({ displayName: 'HTML Body', required: false }),
    cc: Property.ShortText({ displayName: 'CC', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', required: false }),
    labels: Property.Array({ displayName: 'Labels', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { inboxId: string; to: string; subject: string; text?: string; html?: string; cc?: string; bcc?: string; labels?: string[] }
    if (!props.text && !props.html) throw new Error('Provide either Text Body or HTML Body.')
    return agentMailRequest(context.auth as unknown as string, `/inboxes/${encodeURIComponent(props.inboxId)}/messages/send`, {
      method: 'POST',
      body: {
        to: splitRecipients(props.to),
        subject: props.subject,
        ...(props.text ? { text: props.text } : {}),
        ...(props.html ? { html: props.html } : {}),
        ...(props.cc ? { cc: splitRecipients(props.cc) } : {}),
        ...(props.bcc ? { bcc: splitRecipients(props.bcc) } : {}),
        ...(props.labels?.length ? { labels: props.labels } : {}),
      },
    })
  },
})

const replyToMessageAction = createAction({
  name: 'reply_to_message',
  displayName: 'Reply To Message',
  description: 'Reply to an existing AgentMail message from an inbox.',
  requireAuth: true,
  props: {
    inboxId: Property.ShortText({ displayName: 'Inbox ID', required: true }),
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    text: Property.LongText({ displayName: 'Text Body', required: false }),
    html: Property.LongText({ displayName: 'HTML Body', required: false }),
    cc: Property.ShortText({ displayName: 'CC', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { inboxId: string; messageId: string; text?: string; html?: string; cc?: string; bcc?: string }
    if (!props.text && !props.html) throw new Error('Provide either Text Body or HTML Body.')
    return agentMailRequest(context.auth as unknown as string, `/inboxes/${encodeURIComponent(props.inboxId)}/messages/${encodeURIComponent(props.messageId)}/reply`, {
      method: 'POST',
      body: {
        ...(props.text ? { text: props.text } : {}),
        ...(props.html ? { html: props.html } : {}),
        ...(props.cc ? { cc: splitRecipients(props.cc) } : {}),
        ...(props.bcc ? { bcc: splitRecipients(props.bcc) } : {}),
      },
    })
  },
})

const searchMessagesAction = createAction({
  name: 'search_messages',
  displayName: 'Search Messages',
  description: 'Search messages in an AgentMail inbox.',
  requireAuth: true,
  props: {
    inboxId: Property.ShortText({ displayName: 'Inbox ID', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', description: 'AgentMail search limit cannot exceed 100.', required: false, defaultValue: 25 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { inboxId: string; query: string; limit?: number; pageToken?: string }
    return agentMailRequest(context.auth as unknown as string, `/inboxes/${encodeURIComponent(props.inboxId)}/messages/search`, {
      query: { q: props.query, limit: Math.min(props.limit ?? 25, 100), page_token: props.pageToken },
    })
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Retrieve a full AgentMail message, including complete body data when available.',
  requireAuth: true,
  props: {
    inboxId: Property.ShortText({ displayName: 'Inbox ID', required: true }),
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { inboxId: string; messageId: string }
    return agentMailRequest(context.auth as unknown as string, `/inboxes/${encodeURIComponent(props.inboxId)}/messages/${encodeURIComponent(props.messageId)}`)
  },
})

export const agentmail = createPiece({
  displayName: 'AgentMail',
  description: 'Agent-owned email inboxes for sending, receiving, replying, and searching messages.',
  logoUrl: 'https://weavz.io/integrations/agentmail.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'AgentMail API key used as a Bearer token.',
    required: true,
  }),
  actions: [createInboxAction, listInboxesAction, getInboxAction, sendMessageAction, replyToMessageAction, searchMessagesAction, getMessageAction],
  triggers: [],
})
