import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type SendGridAuth = {
  apiKey: string
  region?: 'global' | 'eu'
}

type RequestOptions = {
  method?: string
  body?: Record<string, unknown>
  query?: Record<string, unknown>
}

function baseUrl(auth: SendGridAuth): string {
  return auth.region === 'eu' ? 'https://api.eu.sendgrid.com' : 'https://api.sendgrid.com'
}

function getAuth(auth: unknown): SendGridAuth {
  return customAuthPropsWithLegacySecret<SendGridAuth>(
    auth,
    apiKey => ({ apiKey, region: 'global' }),
    'SendGrid authentication',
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
  if (!text.trim()) return { success: true, status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

async function sendgridRequest(auth: SendGridAuth, path: string, options: RequestOptions = {}): Promise<unknown> {
  const url = new URL(`${baseUrl(auth)}${path}`)
  appendQuery(url, options.query)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.apiKey}`,
    Accept: 'application/json',
  }
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      ...headers,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' && data !== null
      ? ((data as Record<string, unknown>).errors ?? (data as Record<string, unknown>).message)
      : data
    throw new Error(`SendGrid API error (${response.status}): ${JSON.stringify(detail ?? response.statusText)}`)
  }
  return data
}

function emailAddress(email: string, name?: string): Record<string, string> {
  return { email, ...(name ? { name } : {}) }
}

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email through SendGrid Mail Send v3.',
  requireAuth: true,
  props: {
    fromEmail: Property.ShortText({ displayName: 'From Email', required: true }),
    fromName: Property.ShortText({ displayName: 'From Name', required: false }),
    toEmail: Property.ShortText({ displayName: 'To Email', required: true }),
    toName: Property.ShortText({ displayName: 'To Name', required: false }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    text: Property.LongText({ displayName: 'Text Body', required: false }),
    html: Property.LongText({ displayName: 'HTML Body', required: false }),
    replyToEmail: Property.ShortText({ displayName: 'Reply-To Email', required: false }),
    categories: Property.Json({ displayName: 'Categories', description: 'Optional array of category strings.', required: false }),
    customArgs: Property.Json({ displayName: 'Custom Args', description: 'Optional custom_args object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      fromEmail: string; fromName?: string; toEmail: string; toName?: string; subject: string
      text?: string; html?: string; replyToEmail?: string; categories?: string[]; customArgs?: Record<string, unknown>
    }
    if (!props.text && !props.html) throw new Error('Provide either Text Body or HTML Body.')
    return sendgridRequest(getAuth(context.auth), '/v3/mail/send', {
      method: 'POST',
      body: {
        personalizations: [{
          to: [emailAddress(props.toEmail, props.toName)],
          ...(props.customArgs ? { custom_args: props.customArgs } : {}),
        }],
        from: emailAddress(props.fromEmail, props.fromName),
        subject: props.subject,
        content: [
          ...(props.text ? [{ type: 'text/plain', value: props.text }] : []),
          ...(props.html ? [{ type: 'text/html', value: props.html }] : []),
        ],
        ...(props.replyToEmail ? { reply_to: { email: props.replyToEmail } } : {}),
        ...(Array.isArray(props.categories) && props.categories.length > 0 ? { categories: props.categories } : {}),
      },
    })
  },
})

const sendDynamicTemplateAction = createAction({
  name: 'send_dynamic_template',
  displayName: 'Send Dynamic Template Email',
  description: 'Send a SendGrid dynamic template email.',
  requireAuth: true,
  props: {
    fromEmail: Property.ShortText({ displayName: 'From Email', required: true }),
    fromName: Property.ShortText({ displayName: 'From Name', required: false }),
    toEmail: Property.ShortText({ displayName: 'To Email', required: true }),
    toName: Property.ShortText({ displayName: 'To Name', required: false }),
    templateId: Property.ShortText({ displayName: 'Template ID', description: 'Dynamic template ID, usually starting with d-.', required: true }),
    dynamicTemplateData: Property.Json({ displayName: 'Dynamic Template Data', required: false }),
    customArgs: Property.Json({ displayName: 'Custom Args', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      fromEmail: string; fromName?: string; toEmail: string; toName?: string
      templateId: string; dynamicTemplateData?: Record<string, unknown>; customArgs?: Record<string, unknown>
    }
    return sendgridRequest(getAuth(context.auth), '/v3/mail/send', {
      method: 'POST',
      body: {
        personalizations: [{
          to: [emailAddress(props.toEmail, props.toName)],
          ...(props.dynamicTemplateData ? { dynamic_template_data: props.dynamicTemplateData } : {}),
          ...(props.customArgs ? { custom_args: props.customArgs } : {}),
        }],
        from: emailAddress(props.fromEmail, props.fromName),
        template_id: props.templateId,
      },
    })
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Templates',
  description: 'List SendGrid dynamic templates.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { pageSize, pageToken } = context.propsValue as unknown as { pageSize?: number; pageToken?: string }
    return sendgridRequest(getAuth(context.auth), '/v3/templates', {
      query: { generations: 'dynamic', page_size: pageSize ?? 50, page_token: pageToken },
    })
  },
})

const listVerifiedSendersAction = createAction({
  name: 'list_verified_senders',
  displayName: 'List Verified Senders',
  description: 'List verified sender identities available to SendGrid.',
  requireAuth: true,
  props: {},
  async run(context) {
    return sendgridRequest(getAuth(context.auth), '/v3/verified_senders')
  },
})

const listSuppressionsAction = createAction({
  name: 'list_global_suppressions',
  displayName: 'List Global Suppressions',
  description: 'List email addresses in the global suppression group.',
  requireAuth: true,
  props: {
    startTime: Property.Number({ displayName: 'Start Time', description: 'Unix timestamp filter.', required: false }),
    endTime: Property.Number({ displayName: 'End Time', description: 'Unix timestamp filter.', required: false }),
  },
  async run(context) {
    const { startTime, endTime } = context.propsValue as unknown as { startTime?: number; endTime?: number }
    return sendgridRequest(getAuth(context.auth), '/v3/asm/suppressions/global', {
      query: { start_time: startTime, end_time: endTime },
    })
  },
})

const addOrUpdateContactAction = createAction({
  name: 'add_or_update_contact',
  displayName: 'Add or Update Contact',
  description: 'Add or update one SendGrid Marketing Campaigns contact. This uses the async contacts upsert endpoint.',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    listIds: Property.Json({ displayName: 'List IDs', description: 'Optional array of SendGrid marketing list IDs.', required: false }),
    customFields: Property.Json({ displayName: 'Custom Fields', description: 'Optional custom field ID/value object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      email: string; firstName?: string; lastName?: string; listIds?: string[]; customFields?: Record<string, unknown>
    }
    if (props.listIds !== undefined && !Array.isArray(props.listIds)) throw new Error('List IDs must be a JSON array.')
    return sendgridRequest(getAuth(context.auth), '/v3/marketing/contacts', {
      method: 'PUT',
      body: {
        list_ids: props.listIds,
        contacts: [{
          email: props.email,
          first_name: props.firstName,
          last_name: props.lastName,
          custom_fields: props.customFields,
        }],
      },
    })
  },
})

const searchContactsByEmailAction = createAction({
  name: 'search_contacts_by_email',
  displayName: 'Search Contacts by Email',
  description: 'Find SendGrid Marketing Campaigns contacts by one or more email addresses.',
  requireAuth: true,
  props: {
    emails: Property.LongText({ displayName: 'Emails', description: 'Comma-separated email addresses.', required: true }),
  },
  async run(context) {
    const { emails } = context.propsValue as unknown as { emails: string }
    const emailList = emails.split(',').map(email => email.trim()).filter(Boolean)
    if (emailList.length === 0) throw new Error('At least one email is required.')
    if (emailList.length > 100) throw new Error('SendGrid accepts up to 100 email addresses per lookup.')
    return sendgridRequest(getAuth(context.auth), '/v3/marketing/contacts/search/emails', {
      method: 'POST',
      body: { emails: emailList },
    })
  },
})

const listMarketingListsAction = createAction({
  name: 'list_marketing_lists',
  displayName: 'List Marketing Lists',
  description: 'List SendGrid Marketing Campaigns contact lists.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { pageSize, pageToken } = context.propsValue as unknown as { pageSize?: number; pageToken?: string }
    return sendgridRequest(getAuth(context.auth), '/v3/marketing/lists', {
      query: { page_size: Math.min(Math.max(Number(pageSize ?? 50), 1), 100), page_token: pageToken },
    })
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete a SendGrid Marketing Campaigns contact by precise contact ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { contactId, confirmDelete } = context.propsValue as unknown as { contactId: string; confirmDelete?: boolean }
    if (confirmDelete !== true) throw new Error('Confirm Delete must be checked to delete a contact.')
    return sendgridRequest(getAuth(context.auth), '/v3/marketing/contacts', {
      method: 'DELETE',
      query: { ids: contactId },
    })
  },
})

const getEmailActivityAction = createAction({
  name: 'get_email_activity',
  displayName: 'Get Email Activity',
  description: 'Search SendGrid Email Activity events using a SendGrid query string.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'SendGrid Email Activity query, for example to_email="person@example.com".', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { query, limit } = context.propsValue as unknown as { query: string; limit?: number }
    return sendgridRequest(getAuth(context.auth), '/v3/messages', {
      query: { query, limit: Math.min(Math.max(Number(limit ?? 50), 1), 1000) },
    })
  },
})

export const sendgrid = createPiece({
  displayName: 'SendGrid',
  description: 'Transactional email delivery, dynamic templates, sender identities, marketing contacts, and suppressions.',
  logoUrl: 'https://weavz.io/integrations/sendgrid.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    displayName: 'SendGrid API Key',
    description: 'Use a SendGrid API key with the minimum permissions needed for selected actions.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      region: Property.StaticDropdown({
        displayName: 'Region',
        required: false,
        defaultValue: 'global',
        options: {
          options: [
            { label: 'Global', value: 'global' },
            { label: 'EU', value: 'eu' },
          ],
        },
      }),
    },
  }),
  actions: [
    sendEmailAction,
    sendDynamicTemplateAction,
    listTemplatesAction,
    listVerifiedSendersAction,
    listSuppressionsAction,
    addOrUpdateContactAction,
    searchContactsByEmailAction,
    listMarketingListsAction,
    deleteContactAction,
    getEmailActivityAction,
  ],
  triggers: [],
})
