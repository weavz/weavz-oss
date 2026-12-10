import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

const BASE_URL = 'https://api.postmarkapp.com'

type PostmarkAuth = {
  serverToken: string
  accountToken?: string
}

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
  tokenType?: 'server' | 'account'
}

function getAuth(auth: unknown): PostmarkAuth {
  return customAuthPropsWithLegacySecret<PostmarkAuth>(
    auth,
    serverToken => ({ serverToken }),
    'Postmark authentication',
  )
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

async function postmarkRequest(auth: PostmarkAuth, path: string, options: RequestOptions = {}): Promise<unknown> {
  const token = options.tokenType === 'account' ? auth.accountToken : auth.serverToken
  if (!token) throw new Error('Postmark account token is required for this action')

  const url = new URL(`${BASE_URL}${path}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    [options.tokenType === 'account' ? 'X-Postmark-Account-Token' : 'X-Postmark-Server-Token']: token,
  }
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' && data !== null
      ? ((data as Record<string, unknown>).Message ?? (data as Record<string, unknown>).message)
      : data
    throw new Error(`Postmark API error (${response.status}): ${String(detail ?? response.statusText)}`)
  }
  return data
}

function splitCommaList(value?: string): string | undefined {
  return value?.split(',').map(part => part.trim()).filter(Boolean).join(',')
}

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send a single transactional email through Postmark.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From', description: 'Verified sender email address.', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Comma-separated recipient email addresses. Postmark allows up to 50 total recipients across To, CC, and BCC.', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    htmlBody: Property.LongText({ displayName: 'HTML Body', required: false }),
    textBody: Property.LongText({ displayName: 'Text Body', required: false }),
    cc: Property.ShortText({ displayName: 'CC', description: 'Comma-separated CC recipients.', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', description: 'Comma-separated BCC recipients.', required: false }),
    replyTo: Property.ShortText({ displayName: 'Reply-To', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    messageStream: Property.ShortText({ displayName: 'Message Stream', description: 'Defaults to Postmark server default when omitted.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', description: 'Optional key/value metadata object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      from: string; to: string; subject: string; htmlBody?: string; textBody?: string
      cc?: string; bcc?: string; replyTo?: string; tag?: string; messageStream?: string
      metadata?: Record<string, unknown>
    }
    if (!props.htmlBody && !props.textBody) throw new Error('Provide either HTML Body or Text Body.')
    return postmarkRequest(getAuth(context.auth), '/email', {
      method: 'POST',
      body: {
        From: props.from,
        To: splitCommaList(props.to),
        Subject: props.subject,
        ...(props.htmlBody ? { HtmlBody: props.htmlBody } : {}),
        ...(props.textBody ? { TextBody: props.textBody } : {}),
        ...(props.cc ? { Cc: splitCommaList(props.cc) } : {}),
        ...(props.bcc ? { Bcc: splitCommaList(props.bcc) } : {}),
        ...(props.replyTo ? { ReplyTo: props.replyTo } : {}),
        ...(props.tag ? { Tag: props.tag } : {}),
        ...(props.messageStream ? { MessageStream: props.messageStream } : {}),
        ...(props.metadata ? { Metadata: props.metadata } : {}),
      },
    })
  },
})

const sendTemplateEmailAction = createAction({
  name: 'send_template_email',
  displayName: 'Send Template Email',
  description: 'Send a transactional email using a Postmark template alias or ID.',
  requireAuth: true,
  props: {
    from: Property.ShortText({ displayName: 'From', description: 'Verified sender email address.', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Recipient email address.', required: true }),
    templateAlias: Property.ShortText({ displayName: 'Template Alias', description: 'Use either Template Alias or Template ID.', required: false }),
    templateId: Property.Number({ displayName: 'Template ID', description: 'Use either Template Alias or Template ID.', required: false }),
    templateModel: Property.Json({ displayName: 'Template Model', description: 'Variables passed to the template.', required: false }),
    messageStream: Property.ShortText({ displayName: 'Message Stream', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      from: string; to: string; templateAlias?: string; templateId?: number
      templateModel?: Record<string, unknown>; messageStream?: string
    }
    if (!props.templateAlias && !props.templateId) throw new Error('Provide either Template Alias or Template ID.')
    return postmarkRequest(getAuth(context.auth), '/email/withTemplate', {
      method: 'POST',
      body: {
        From: props.from,
        To: props.to,
        ...(props.templateAlias ? { TemplateAlias: props.templateAlias } : { TemplateId: props.templateId }),
        TemplateModel: props.templateModel ?? {},
        ...(props.messageStream ? { MessageStream: props.messageStream } : {}),
      },
    })
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List Postmark templates for the connected server.',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', description: 'Maximum number of templates to return.', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { count, offset } = context.propsValue as unknown as { count?: number; offset?: number }
    return postmarkRequest(getAuth(context.auth), '/templates', {
      query: { Count: count ?? 50, Offset: offset ?? 0 },
    })
  },
})

const listMessageStreamsAction = createAction({
  name: 'list_message_streams',
  displayName: 'List Message Streams',
  description: 'List transactional, broadcast, and inbound message streams for the connected server.',
  requireAuth: true,
  props: {
    includeArchived: Property.Checkbox({ displayName: 'Include Archived', required: false, defaultValue: false }),
  },
  async run(context) {
    const { includeArchived } = context.propsValue as unknown as { includeArchived?: boolean }
    return postmarkRequest(getAuth(context.auth), '/message-streams', {
      query: { IncludeArchivedStreams: includeArchived === true },
    })
  },
})

const searchOutboundMessagesAction = createAction({
  name: 'search_outbound_messages',
  displayName: 'Search Outbound Messages',
  description: 'Search recently retained outbound messages for the connected server.',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    recipient: Property.ShortText({ displayName: 'Recipient', required: false }),
    fromEmail: Property.ShortText({ displayName: 'From Email', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    status: Property.ShortText({ displayName: 'Status', description: 'Postmark status filter, for example sent, bounced, or opened.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      count?: number; offset?: number; recipient?: string; fromEmail?: string; tag?: string; status?: string
    }
    return postmarkRequest(getAuth(context.auth), '/messages/outbound', {
      query: {
        count: props.count ?? 50,
        offset: props.offset ?? 0,
        recipient: props.recipient,
        fromemail: props.fromEmail,
        tag: props.tag,
        status: props.status,
      },
    })
  },
})

const listDomainsAction = createAction({
  name: 'list_domains',
  displayName: 'List Domains',
  description: 'List account domains and authentication status. Requires the optional account token.',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { count, offset } = context.propsValue as unknown as { count?: number; offset?: number }
    return postmarkRequest(getAuth(context.auth), '/domains', {
      tokenType: 'account',
      query: { count: count ?? 50, offset: offset ?? 0 },
    })
  },
})

export const postmark = createPiece({
  displayName: 'Postmark',
  description: 'Transactional email delivery, templates, message streams, and delivery diagnostics.',
  logoUrl: 'https://weavz.io/integrations/postmark.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Postmark Tokens',
    description: 'Use a Server API token for sending and server resources. Add an Account API token only for account-level domain actions.',
    required: true,
    props: {
      serverToken: PieceAuth.SecretText({ displayName: 'Server API Token', required: true }),
      accountToken: PieceAuth.SecretText({ displayName: 'Account API Token', required: false }),
    },
  }),
  actions: [
    sendEmailAction,
    sendTemplateEmailAction,
    listTemplatesAction,
    listMessageStreamsAction,
    searchOutboundMessagesAction,
    listDomainsAction,
  ],
  triggers: [],
})
