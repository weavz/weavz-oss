import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type MailgunAuth = {
  apiKey: string
  region?: 'us' | 'eu'
}

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
  form?: Record<string, unknown>
}

function baseUrl(auth: MailgunAuth): string {
  return auth.region === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net'
}

function getAuth(auth: unknown): MailgunAuth {
  return customAuthPropsWithLegacySecret<MailgunAuth>(
    auth,
    apiKey => ({ apiKey, region: 'us' }),
    'Mailgun authentication',
  )
}

function basicAuth(username: string, password: string): string {
  return btoa(`${username}:${password}`)
}

function appendQuery(url: URL, query?: Record<string, unknown>) {
  if (!query) return
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
}

function appendForm(form: URLSearchParams, values?: Record<string, unknown>) {
  if (!values) return
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') form.append(key, String(item))
      }
      continue
    }
    if (typeof value === 'object') {
      form.set(key, JSON.stringify(value))
      continue
    }
    form.set(key, String(value))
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

async function mailgunRequest(auth: MailgunAuth, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${baseUrl(auth)}${path}`)
  appendQuery(url, options.query)

  const headers: Record<string, string> = {
    Authorization: `Basic ${basicAuth('api', auth.apiKey)}`,
    Accept: 'application/json',
  }
  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
  }
  if (options.form) {
    const form = new URLSearchParams()
    appendForm(form, options.form)
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    init.body = form.toString()
  } else if (options.body) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(url, init)
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' && data !== null
      ? ((data as Record<string, unknown>).message ?? (data as Record<string, unknown>).error)
      : data
    throw new Error(`Mailgun API error (${response.status}): ${String(detail ?? response.statusText)}`)
  }
  return data
}

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email through a Mailgun sending domain.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Mailgun sending domain, for example mg.example.com.', required: true }),
    from: Property.ShortText({ displayName: 'From', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Comma-separated recipient email addresses.', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    text: Property.LongText({ displayName: 'Text Body', required: false }),
    html: Property.LongText({ displayName: 'HTML Body', required: false }),
    cc: Property.ShortText({ displayName: 'CC', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', required: false }),
    tag: Property.ShortText({ displayName: 'Tag', required: false }),
    template: Property.ShortText({ displayName: 'Template', description: 'Optional Mailgun template name.', required: false }),
    templateVariables: Property.Json({ displayName: 'Template Variables', description: 'Variables passed as h:X-Mailgun-Variables.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      domain: string; from: string; to: string; subject: string; text?: string; html?: string
      cc?: string; bcc?: string; tag?: string; template?: string; templateVariables?: Record<string, unknown>
    }
    if (!props.text && !props.html && !props.template) throw new Error('Provide Text Body, HTML Body, or Template.')
    return mailgunRequest(getAuth(context.auth), `/v3/${encodeURIComponent(props.domain)}/messages`, {
      method: 'POST',
      form: {
        from: props.from,
        to: props.to,
        subject: props.subject,
        text: props.text,
        html: props.html,
        cc: props.cc,
        bcc: props.bcc,
        'o:tag': props.tag,
        template: props.template,
        'h:X-Mailgun-Variables': props.templateVariables,
      },
    })
  },
})

const listDomainsAction = createAction({
  name: 'list_domains',
  displayName: 'List Domains',
  description: 'List Mailgun domains in the account.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    skip: Property.Number({ displayName: 'Skip', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, skip } = context.propsValue as unknown as { limit?: number; skip?: number }
    return mailgunRequest(getAuth(context.auth), '/v4/domains', {
      query: { limit: limit ?? 50, skip: skip ?? 0 },
    })
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List message events for a Mailgun sending domain.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    begin: Property.ShortText({ displayName: 'Begin', description: 'Optional start time accepted by Mailgun, for example RFC 2822 date or epoch seconds.', required: false }),
    end: Property.ShortText({ displayName: 'End', description: 'Optional end time accepted by Mailgun.', required: false }),
    event: Property.ShortText({ displayName: 'Event', description: 'Filter such as accepted, delivered, failed, opened, clicked, unsubscribed, or complained.', required: false }),
    recipient: Property.ShortText({ displayName: 'Recipient', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      domain: string; limit?: number; begin?: string; end?: string; event?: string; recipient?: string
    }
    return mailgunRequest(getAuth(context.auth), `/v3/${encodeURIComponent(props.domain)}/events`, {
      query: {
        limit: props.limit ?? 50,
        begin: props.begin,
        end: props.end,
        event: props.event,
        recipient: props.recipient,
      },
    })
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List templates for a Mailgun sending domain.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    page: Property.ShortText({ displayName: 'Page', description: 'Optional Mailgun page token or page URL value.', required: false }),
  },
  async run(context) {
    const { domain, limit, page } = context.propsValue as unknown as { domain: string; limit?: number; page?: string }
    return mailgunRequest(getAuth(context.auth), `/v3/${encodeURIComponent(domain)}/templates`, {
      query: { limit: limit ?? 50, page },
    })
  },
})

const getDomainAction = createAction({
  name: 'get_domain',
  displayName: 'Get Domain',
  description: 'Get Mailgun domain configuration and verification details.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: true }),
  },
  async run(context) {
    const { domain } = context.propsValue as unknown as { domain: string }
    return mailgunRequest(getAuth(context.auth), `/v4/domains/${encodeURIComponent(domain)}`)
  },
})

export const mailgun = createPiece({
  displayName: 'Mailgun',
  description: 'Transactional email delivery, sending domains, templates, and message events.',
  logoUrl: 'https://weavz.io/integrations/mailgun.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Mailgun API Key',
    description: 'Use a Mailgun private API key. Choose EU only if your Mailgun domain is in the EU region.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'Private API Key', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'us',
        options: {
          options: [
            { label: 'US', value: 'us' },
            { label: 'EU', value: 'eu' },
          ],
        },
      }),
    },
  }),
  actions: [sendEmailAction, listDomainsAction, getDomainAction, listTemplatesAction, listEventsAction],
  triggers: [],
})
