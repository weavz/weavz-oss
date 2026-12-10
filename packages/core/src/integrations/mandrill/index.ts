import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://mandrillapp.com/api/1.0'

type RequestOptions = {
  body?: Record<string, unknown>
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

async function mandrillRequest(apiKey: string, path: string, options: RequestOptions = {}): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}.json`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ key: apiKey, ...(options.body ?? {}) }),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' && data !== null
      ? ((data as Record<string, unknown>).message ?? (data as Record<string, unknown>).name)
      : data
    throw new Error(`Mailchimp Transactional API error (${response.status}): ${String(detail ?? response.statusText)}`)
  }
  return data
}

function parseJsonObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function parseJsonArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function splitEmailList(value?: string): string[] | undefined {
  const parts = value?.split(',').map(part => part.trim()).filter(Boolean)
  return parts && parts.length > 0 ? parts : undefined
}

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send a single transactional email with Mailchimp Transactional.',
  requireAuth: true,
  props: {
    fromEmail: Property.ShortText({ displayName: 'From Email', required: true }),
    fromName: Property.ShortText({ displayName: 'From Name', required: false }),
    toEmail: Property.ShortText({ displayName: 'To Email', description: 'Comma-separated recipient email addresses.', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    text: Property.LongText({ displayName: 'Text Body', required: false }),
    html: Property.LongText({ displayName: 'HTML Body', required: false }),
    replyTo: Property.ShortText({ displayName: 'Reply-To', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional array of tag strings.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', description: 'Optional metadata object.', required: false }),
    important: Property.Checkbox({ displayName: 'Important', required: false, defaultValue: false }),
    sendAsync: Property.Checkbox({ displayName: 'Send Async', description: 'Queue the message asynchronously.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      fromEmail: string; fromName?: string; toEmail: string; subject: string; text?: string; html?: string
      replyTo?: string; tags?: unknown[]; metadata?: Record<string, unknown>; important?: boolean; sendAsync?: boolean
    }
    if (!props.text && !props.html) throw new Error('Provide either Text Body or HTML Body.')
    const recipients = splitEmailList(props.toEmail)
    if (!recipients) throw new Error('At least one recipient email is required.')
    return mandrillRequest(secretTextValue(context.auth, 'Mailchimp Transactional API key'), '/messages/send', {
      body: {
        message: {
          from_email: props.fromEmail,
          from_name: props.fromName,
          to: recipients.map(email => ({ email, type: 'to' })),
          subject: props.subject,
          text: props.text,
          html: props.html,
          headers: props.replyTo ? { 'Reply-To': props.replyTo } : undefined,
          tags: parseJsonArray(props.tags, 'Tags'),
          metadata: parseJsonObject(props.metadata, 'Metadata'),
          important: props.important === true,
        },
        async: props.sendAsync === true,
      },
    })
  },
})

const sendTemplateEmailAction = createAction({
  name: 'send_template_email',
  displayName: 'Send Template Email',
  description: 'Send a transactional email using a Mailchimp Transactional template.',
  requireAuth: true,
  props: {
    templateName: Property.ShortText({ displayName: 'Template Name', required: true }),
    fromEmail: Property.ShortText({ displayName: 'From Email', required: true }),
    fromName: Property.ShortText({ displayName: 'From Name', required: false }),
    toEmail: Property.ShortText({ displayName: 'To Email', description: 'Comma-separated recipient email addresses.', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: false }),
    templateContent: Property.Json({ displayName: 'Template Content', description: 'Optional array of { name, content } merge blocks.', required: false }),
    mergeVars: Property.Json({ displayName: 'Global Merge Vars', description: 'Optional array of { name, content } merge vars.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
    sendAsync: Property.Checkbox({ displayName: 'Send Async', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      templateName: string; fromEmail: string; fromName?: string; toEmail: string; subject?: string
      templateContent?: unknown[]; mergeVars?: unknown[]; metadata?: Record<string, unknown>; sendAsync?: boolean
    }
    const recipients = splitEmailList(props.toEmail)
    if (!recipients) throw new Error('At least one recipient email is required.')
    return mandrillRequest(secretTextValue(context.auth, 'Mailchimp Transactional API key'), '/messages/send-template', {
      body: {
        template_name: props.templateName,
        template_content: parseJsonArray(props.templateContent, 'Template Content') ?? [],
        message: {
          from_email: props.fromEmail,
          from_name: props.fromName,
          to: recipients.map(email => ({ email, type: 'to' })),
          subject: props.subject,
          global_merge_vars: parseJsonArray(props.mergeVars, 'Global Merge Vars'),
          metadata: parseJsonObject(props.metadata, 'Metadata'),
        },
        async: props.sendAsync === true,
      },
    })
  },
})

const searchMessagesAction = createAction({
  name: 'search_messages',
  displayName: 'Search Messages',
  description: 'Search recently sent transactional messages by query, date range, sender, tag, or API key.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    dateFrom: Property.ShortText({ displayName: 'Date From', description: 'YYYY-MM-DD.', required: false }),
    dateTo: Property.ShortText({ displayName: 'Date To', description: 'YYYY-MM-DD.', required: false }),
    tags: Property.Json({ displayName: 'Tags', description: 'Optional array of tags.', required: false }),
    senders: Property.Json({ displayName: 'Senders', description: 'Optional array of sender emails.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      query?: string; dateFrom?: string; dateTo?: string; tags?: unknown[]; senders?: unknown[]; limit?: number
    }
    return mandrillRequest(secretTextValue(context.auth, 'Mailchimp Transactional API key'), '/messages/search', {
      body: {
        query: props.query,
        date_from: props.dateFrom,
        date_to: props.dateTo,
        tags: parseJsonArray(props.tags, 'Tags'),
        senders: parseJsonArray(props.senders, 'Senders'),
        limit: Math.min(Math.max(Number(props.limit ?? 50), 1), 1000),
      },
    })
  },
})

const getMessageInfoAction = createAction({
  name: 'get_message_info',
  displayName: 'Get Message Info',
  description: 'Get detail for one transactional message by Mailchimp Transactional message ID.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return mandrillRequest(secretTextValue(context.auth, 'Mailchimp Transactional API key'), '/messages/info', {
      body: { id: messageId },
    })
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List Mailchimp Transactional templates.',
  requireAuth: true,
  props: {
    label: Property.ShortText({ displayName: 'Label', required: false }),
  },
  async run(context) {
    const { label } = context.propsValue as unknown as { label?: string }
    return mandrillRequest(secretTextValue(context.auth, 'Mailchimp Transactional API key'), '/templates/list', {
      body: { label },
    })
  },
})

const listSendersAction = createAction({
  name: 'list_senders',
  displayName: 'List Senders',
  description: 'List sender addresses and reputation data in Mailchimp Transactional.',
  requireAuth: true,
  props: {},
  async run(context) {
    return mandrillRequest(secretTextValue(context.auth, 'Mailchimp Transactional API key'), '/senders/list')
  },
})

const newMessageEventTrigger = createTrigger({
  name: 'new_message_event',
  displayName: 'New Message Event',
  description: 'Polls recent Mailchimp Transactional message activity. Webhook delivery is not used here because signature verification requires raw signed payload handling.',
  type: TriggerStrategy.POLLING,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
  },
  sampleData: {},
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string || new Date(0).toISOString()
    const now = new Date().toISOString()
    const props = context.propsValue as unknown as { query?: string; tag?: string }
    const data = await mandrillRequest(secretTextValue(context.auth, 'Mailchimp Transactional API key'), '/messages/search', {
      body: {
        query: props.query,
        tags: props.tag ? [props.tag] : undefined,
        date_from: lastPoll.slice(0, 10),
        date_to: now.slice(0, 10),
        limit: 100,
      },
    })
    await context.store.put('lastPoll', now)
    return (Array.isArray(data) ? data : []).filter((message: any) => {
      const ts = typeof message.ts === 'number' ? message.ts * 1000 : Date.parse(message.ts || message.created_at || '')
      return Number.isFinite(ts) && ts > Date.parse(lastPoll)
    })
  },
})

export const mandrill = createPiece({
  displayName: 'Mailchimp Transactional',
  description: 'Transactional email delivery, templates, sender diagnostics, and message activity for Mandrill.',
  logoUrl: 'https://weavz.io/integrations/mandrill.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Mailchimp Transactional API key from the Mandrill settings page.',
    required: true,
  }),
  actions: [
    sendEmailAction,
    sendTemplateEmailAction,
    searchMessagesAction,
    getMessageInfoAction,
    listTemplatesAction,
    listSendersAction,
  ],
  triggers: [newMessageEventTrigger],
})
