import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type MailchimpAuthValue = string | {
  access_token?: string
  accessToken?: string
  data?: {
    access_token?: string
    accessToken?: string
  }
}

type MailchimpRequestOptions = {
  method?: string
  body?: unknown
  queryParams?: Record<string, unknown>
}

type WebhookStoreData = {
  id: string
  listId: string
  storeId?: string
  segmentId?: string
  tagName?: string
}

const API_VERSION = '3.0'

export const mailchimpAuth = PieceAuth.OAuth2({
  description: '',
  authUrl: 'https://login.mailchimp.com/oauth2/authorize',
  tokenUrl: 'https://login.mailchimp.com/oauth2/token',
  required: true,
  scope: [],
})

function getAccessToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  const value = auth as MailchimpAuthValue | undefined
  const token = value && typeof value === 'object'
    ? value.access_token || value.accessToken || value.data?.access_token || value.data?.accessToken
    : undefined
  if (!token) throw new Error('Mailchimp access token is missing from the connection')
  return token
}

class MailchimpApiError extends Error {
  status: number
  detail?: string

  constructor(status: number, message: string, detail?: string) {
    super(message)
    this.name = 'MailchimpApiError'
    this.status = status
    this.detail = detail
  }
}

async function parseResponse(response: Response): Promise<any> {
  const text = await response.text()
  if (!text.trim()) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function getMailchimpServerPrefix(accessToken: string): Promise<string> {
  const response = await fetch('https://login.mailchimp.com/oauth2/metadata', {
    method: 'GET',
    headers: { Authorization: `OAuth ${accessToken}` },
  })
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' ? data.detail || data.title || data.message : String(data)
    throw new MailchimpApiError(response.status, `Mailchimp metadata request failed (${response.status})`, detail)
  }
  if (!data?.dc) throw new Error('Mailchimp metadata response did not include a data center')
  return data.dc
}

function appendQueryParams(url: URL, queryParams?: Record<string, unknown>) {
  if (!queryParams) return
  for (const [key, value] of Object.entries(queryParams)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      if (value.length > 0) url.searchParams.set(key, value.join(','))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

async function mailchimpRequest(accessToken: string, path: string, options: MailchimpRequestOptions = {}): Promise<any> {
  const dc = await getMailchimpServerPrefix(accessToken)
  const url = new URL(`https://${dc}.api.mailchimp.com/${API_VERSION}${path}`)
  appendQueryParams(url, options.queryParams)

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  }
  const init: RequestInit = {
    method: options.method || 'GET',
    headers,
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  const response = await fetch(url, init)
  const data = await parseResponse(response)
  if (!response.ok) {
    const detail = typeof data === 'object' ? data.detail || data.title || data.message : String(data)
    throw new MailchimpApiError(response.status, detail || `Mailchimp API error (${response.status})`, detail)
  }
  return data
}

function encodePath(value: string): string {
  return encodeURIComponent(value)
}

function fieldsFromText(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.filter(Boolean).join(',')
  if (typeof value === 'string' && value.trim()) return value.trim()
  return undefined
}

function md5Hex(value: string): string {
  const bytes = new TextEncoder().encode(value)
  const paddedLength = (((bytes.length + 9) + 63) >> 6) << 6
  const padded = new Uint8Array(paddedLength)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  const bitLength = bytes.length * 8
  view.setUint32(paddedLength - 8, bitLength >>> 0, true)
  view.setUint32(paddedLength - 4, Math.floor(bitLength / 0x100000000), true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]
  const constants = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000))
  const leftRotate = (x: number, amount: number) => (x << amount) | (x >>> (32 - amount))

  for (let offset = 0; offset < paddedLength; offset += 64) {
    let a = a0
    let b = b0
    let c = c0
    let d = d0

    for (let i = 0; i < 64; i++) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const next = d
      d = c
      c = b
      b = (b + leftRotate((a + f + constants[i] + view.getUint32(offset + g * 4, true)) | 0, shifts[i])) | 0
      a = next
    }

    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }

  const out = new DataView(new ArrayBuffer(16))
  out.setUint32(0, a0, true)
  out.setUint32(4, b0, true)
  out.setUint32(8, c0, true)
  out.setUint32(12, d0, true)
  return Array.from(new Uint8Array(out.buffer), byte => byte.toString(16).padStart(2, '0')).join('')
}

function subscriberHash(emailOrHash: string): string {
  return emailOrHash.includes('@') ? md5Hex(emailOrHash.trim().toLowerCase()) : emailOrHash
}

const statusOptions = [
  { label: 'Subscribed', value: 'subscribed' },
  { label: 'Unsubscribed', value: 'unsubscribed' },
  { label: 'Cleaned', value: 'cleaned' },
  { label: 'Pending', value: 'pending' },
  { label: 'Transactional', value: 'transactional' },
]

function statusDropdown(displayName: string, required: boolean) {
  return Property.StaticDropdown({
    displayName,
    required,
    options: { options: statusOptions },
  })
}

async function listAudiences(auth: unknown): Promise<any[]> {
  const accessToken = getAccessToken(auth)
  const data = await mailchimpRequest(accessToken, '/lists', {
    queryParams: { fields: 'lists.id,lists.name,total_items', count: 1000 },
  })
  return data.lists || []
}

async function listCampaigns(auth: unknown): Promise<any[]> {
  const accessToken = getAccessToken(auth)
  const data = await mailchimpRequest(accessToken, '/campaigns', {
    queryParams: { fields: 'campaigns.id,campaigns.settings.title,campaigns.status,total_items', count: 1000 },
  })
  return data.campaigns || []
}

async function listStores(auth: unknown): Promise<any[]> {
  const accessToken = getAccessToken(auth)
  const data = await mailchimpRequest(accessToken, '/ecommerce/stores', {
    queryParams: { fields: 'stores.id,stores.name,stores.list_id,total_items', count: 1000 },
  })
  return data.stores || []
}

const audienceDropdown = Property.Dropdown({
  auth: mailchimpAuth,
  displayName: 'Audience',
  description: 'Audience you want to add the contact to',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    if (!auth) return { disabled: true, options: [], placeholder: 'Please select a connection' }
    const lists = await listAudiences(auth)
    return {
      disabled: false,
      options: lists.map((list: any) => ({ label: list.name, value: list.id })),
    }
  },
})

const campaignDropdown = Property.Dropdown({
  auth: mailchimpAuth,
  displayName: 'Campaign',
  description: 'Select the campaign to get information for',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    if (!auth) return { disabled: true, options: [], placeholder: 'Please select a connection' }
    const campaigns = await listCampaigns(auth)
    return {
      disabled: false,
      options: campaigns.map((campaign: any) => ({
        label: `${campaign.settings?.title || campaign.id} (${campaign.status || 'unknown'})`,
        value: campaign.id,
      })),
    }
  },
})

const storeDropdown = Property.Dropdown({
  auth: mailchimpAuth,
  displayName: 'Store',
  description: 'Select the e-commerce store',
  required: true,
  refreshers: [],
  async options({ auth }: any) {
    if (!auth) return { disabled: true, options: [], placeholder: 'Please select a connection' }
    const stores = await listStores(auth)
    return {
      disabled: false,
      options: stores.map((store: any) => ({ label: `${store.name || store.id} (${store.id})`, value: store.id })),
    }
  },
})

function addMemberSummary(member: any) {
  return {
    success: true,
    id: member.id,
    email_address: member.email_address,
    unique_email_id: member.unique_email_id,
    contact_id: member.contact_id,
    full_name: member.full_name,
    web_id: member.web_id,
    email_type: member.email_type,
    status: member.status,
    merge_fields: member.merge_fields,
    interests: member.interests,
    stats: member.stats,
    ip_signup: member.ip_signup,
    timestamp_signup: member.timestamp_signup,
    ip_opt: member.ip_opt,
    timestamp_opt: member.timestamp_opt,
    member_rating: member.member_rating,
    last_changed: member.last_changed,
    language: member.language,
    vip: member.vip,
    email_client: member.email_client,
    location: member.location,
    marketing_permissions: member.marketing_permissions,
    source: member.source,
    tags_count: member.tags_count,
    tags: member.tags,
    list_id: member.list_id,
    _links: member._links,
  }
}

const addMemberToList = createAction({
  auth: mailchimpAuth,
  name: 'add_member_to_list',
  displayName: 'Add or Update Subscriber',
  description: 'Add a new subscriber to an audience or update existing subscriber',
  requireAuth: true,
  props: {
    list_id: audienceDropdown,
    email_address: Property.ShortText({ displayName: 'Email Address', description: 'Email address for the subscriber', required: true }),
    status_if_new: statusDropdown('Status if New', true),
    email_type: Property.StaticDropdown({
      displayName: 'Email Type',
      description: 'Type of email this member wants to receive',
      required: false,
      options: { options: [{ label: 'HTML', value: 'html' }, { label: 'Text', value: 'text' }] },
    }),
    status: statusDropdown('Status', false),
    first_name: Property.ShortText({ displayName: 'First Name', description: 'First name of the subscriber', required: false }),
    last_name: Property.ShortText({ displayName: 'Last Name', description: 'Last name of the subscriber', required: false }),
    language: Property.ShortText({ displayName: 'Language', description: 'Subscriber language (e.g., "en", "es", "fr")', required: false }),
    vip: Property.Checkbox({ displayName: 'VIP', description: 'VIP status for subscriber', required: false, defaultValue: false }),
    skip_merge_validation: Property.Checkbox({ displayName: 'Skip Merge Validation', description: 'Accept member data without merge field values even if required', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    const body: Record<string, unknown> = {
      email_address: props.email_address,
      status_if_new: props.status_if_new,
    }
    if (props.email_type) body.email_type = props.email_type
    if (props.status) body.status = props.status
    if (props.first_name || props.last_name) {
      body.merge_fields = {
        ...(props.first_name ? { FNAME: props.first_name } : {}),
        ...(props.last_name ? { LNAME: props.last_name } : {}),
      }
    }
    if (props.language) body.language = props.language
    if (props.vip !== undefined) body.vip = props.vip

    const member = await mailchimpRequest(getAccessToken(context.auth), `/lists/${encodePath(props.list_id)}/members/${subscriberHash(props.email_address)}`, {
      method: 'PUT',
      body,
      queryParams: { skip_merge_validation: props.skip_merge_validation || undefined },
    })
    return addMemberSummary(member)
  },
})

const addNoteToSubscriber = createAction({
  auth: mailchimpAuth,
  name: 'add_note_to_subscriber',
  displayName: 'Add Note to Subscriber',
  description: 'Add a note to a subscriber in your Mailchimp audience.',
  requireAuth: true,
  props: {
    list_id: audienceDropdown,
    email: Property.ShortText({ displayName: 'Email Address', description: 'The email address of the subscriber to add a note to', required: true }),
    note: Property.LongText({ displayName: 'Note Content', description: 'The note content to add to the subscriber', required: true }),
  },
  async run(context) {
    const { list_id, email, note } = context.propsValue as any
    const result = await mailchimpRequest(getAccessToken(context.auth), `/lists/${encodePath(list_id)}/members/${subscriberHash(email)}/notes`, {
      method: 'POST',
      body: { note },
    })
    return {
      success: true,
      message: `Successfully added note to subscriber ${email}`,
      note_id: result.id,
      note_content: result.note,
      created_at: result.created_at,
      _links: result._links || [],
    }
  },
})

async function updateMemberTags(accessToken: string, listId: string, email: string, tagName: string, status: 'active' | 'inactive') {
  return mailchimpRequest(accessToken, `/lists/${encodePath(listId)}/members/${subscriberHash(email)}/tags`, {
    method: 'POST',
    body: { tags: [{ name: tagName, status }] },
  })
}

const addSubscriberToTag = createAction({
  auth: mailchimpAuth,
  name: 'add_subscriber_to_tag',
  displayName: 'Add Subscriber to Tag',
  description: 'Add a subscriber to a specific tag in your Mailchimp audience.',
  requireAuth: true,
  props: {
    list_id: audienceDropdown,
    email: Property.ShortText({ displayName: 'Email Address', description: 'The email address of the subscriber to add to the tag', required: true }),
    tag_name: Property.ShortText({ displayName: 'Tag Name', description: 'The name of the tag to add the subscriber to', required: true }),
  },
  async run(context) {
    const { list_id, email, tag_name } = context.propsValue as any
    const data = await updateMemberTags(getAccessToken(context.auth), list_id, email, tag_name, 'active')
    return { success: true, message: `Successfully added subscriber ${email} to tag ${tag_name}`, data }
  },
})

const removeSubscriberFromTag = createAction({
  auth: mailchimpAuth,
  name: 'remove_subscriber_from_tag',
  displayName: 'Remove Subscriber from Tag',
  description: 'Remove a subscriber from a specific tag in your Mailchimp audience.',
  requireAuth: true,
  props: {
    list_id: audienceDropdown,
    email: Property.ShortText({ displayName: 'Email Address', description: 'The email address of the subscriber to remove from the tag', required: true }),
    tag_name: Property.ShortText({ displayName: 'Tag Name', description: 'The name of the tag to remove the subscriber from', required: true }),
  },
  async run(context) {
    const { list_id, email, tag_name } = context.propsValue as any
    const data = await updateMemberTags(getAccessToken(context.auth), list_id, email, tag_name, 'inactive')
    return { success: true, message: `Successfully removed subscriber ${email} from tag ${tag_name}`, data, _links: data._links || [] }
  },
})

const updateSubscriberInList = createAction({
  auth: mailchimpAuth,
  name: 'update_member_in_list',
  displayName: 'Update Member in an Audience (List)',
  description: 'Update a member in an existing Mailchimp audience (list)',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', description: 'Email of the new contact', required: true }),
    list_id: audienceDropdown,
    status: statusDropdown('Status', true),
  },
  async run(context) {
    const { list_id, email, status } = context.propsValue as any
    return mailchimpRequest(getAccessToken(context.auth), `/lists/${encodePath(list_id)}/members/${subscriberHash(email)}`, {
      method: 'PATCH',
      body: { status },
    })
  },
})

const createCampaign = createAction({
  auth: mailchimpAuth,
  name: 'create_campaign',
  displayName: 'Create Campaign',
  description: 'Create a new Mailchimp campaign',
  requireAuth: true,
  props: {
    campaign_type: Property.StaticDropdown({
      displayName: 'Campaign Type',
      description: 'The type of campaign to create',
      required: true,
      options: { options: [
        { label: 'Regular', value: 'regular' },
        { label: 'Plain Text', value: 'plaintext' },
        { label: 'A/B Test', value: 'ab' },
        { label: 'RSS', value: 'rss' },
        { label: 'Variate', value: 'variate' },
      ] },
    }),
    list_id: audienceDropdown,
    subject_line: Property.ShortText({ displayName: 'Subject Line', description: 'The subject line for the campaign', required: true }),
    title: Property.ShortText({ displayName: 'Campaign Title', description: 'The title of the campaign', required: true }),
    from_name: Property.ShortText({ displayName: 'From Name', description: 'The name that will appear in the "From" field', required: true }),
    from_email: Property.ShortText({ displayName: 'From Email', description: 'The email address that will appear in the "From" field', required: true }),
    reply_to: Property.ShortText({ displayName: 'Reply To Email', description: 'The email address that will receive replies', required: true }),
    to_name: Property.ShortText({ displayName: 'To Name', description: 'The name that will appear in the "To" field (e.g., *|FNAME|*)', required: false }),
    content_type: Property.StaticDropdown({
      displayName: 'Content Type',
      description: 'How the campaign content is put together',
      required: true,
      options: { options: [
        { label: 'Template', value: 'template' },
        { label: 'HTML', value: 'html' },
        { label: 'URL', value: 'url' },
        { label: 'Multichannel', value: 'multichannel' },
      ] },
    }),
    content_url: Property.ShortText({ displayName: 'Content URL', description: 'The URL where the campaign content is hosted (required if content_type is "url")', required: false }),
    template_id: Property.ShortText({ displayName: 'Template ID', description: 'The ID of the template to use (required if content_type is "template")', required: false }),
    html_content: Property.LongText({ displayName: 'HTML Content', description: 'The HTML content for the campaign (required if content_type is "html")', required: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    const campaign = await mailchimpRequest(getAccessToken(context.auth), '/campaigns', {
      method: 'POST',
      body: {
        type: props.campaign_type,
        recipients: { list_id: props.list_id },
        settings: {
          subject_line: props.subject_line,
          title: props.title,
          from_name: props.from_name,
          from_email: props.from_email,
          reply_to: props.reply_to,
          to_name: props.to_name || '',
        },
      },
    })

    const contentData: Record<string, unknown> = {}
    if (props.content_type === 'html' && props.html_content) contentData.html = props.html_content
    if (props.content_type === 'url' && props.content_url) contentData.url = props.content_url
    if (props.content_type === 'template' && props.template_id) contentData.template = { id: Number(props.template_id) || props.template_id }
    if (Object.keys(contentData).length > 0) {
      await mailchimpRequest(getAccessToken(context.auth), `/campaigns/${encodePath(campaign.id)}/content`, {
        method: 'PUT',
        body: contentData,
      })
    }

    return {
      success: true,
      campaign_id: campaign.id,
      campaign_web_id: campaign.web_id,
      campaign_title: campaign.settings?.title,
      campaign_subject: campaign.settings?.subject_line,
      campaign_status: campaign.status,
      campaign_type: campaign.type,
      created_at: campaign.create_time,
      archive_url: campaign.archive_url,
      _links: campaign._links || [],
    }
  },
})

const getCampaignReport = createAction({
  auth: mailchimpAuth,
  name: 'get_campaign_report',
  displayName: 'Get Campaign Report',
  description: 'Get comprehensive report details for a specific sent campaign including opens, clicks, bounces, and performance metrics',
  requireAuth: true,
  props: {
    campaign_id: campaignDropdown,
    fields: Property.LongText({ displayName: 'Include Fields', description: 'Comma-separated list of fields to return (e.g., "opens.unique_opens,clicks.click_rate")', required: false }),
    exclude_fields: Property.LongText({ displayName: 'Exclude Fields', description: 'Comma-separated list of fields to exclude (e.g., "timeseries,_links")', required: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    try {
      const report = await mailchimpRequest(getAccessToken(context.auth), `/reports/${encodePath(props.campaign_id)}`, {
        queryParams: {
          fields: fieldsFromText(props.fields),
          exclude_fields: fieldsFromText(props.exclude_fields),
        },
      })
      const sent = report.emails_sent || 0
      return {
        success: true,
        report,
        summary: {
          campaign_title: report.campaign_title,
          subject_line: report.subject_line,
          emails_sent: sent,
          unique_opens: report.opens?.unique_opens || 0,
          unique_clicks: report.clicks?.unique_clicks || 0,
          open_rate: report.opens?.open_rate || 0,
          click_rate: report.clicks?.click_rate || 0,
          bounce_rate: report.bounces && sent ? ((report.bounces.hard_bounces + report.bounces.soft_bounces) / sent) * 100 : 0,
          unsub_rate: report.unsubscribed && sent ? (report.unsubscribed / sent) * 100 : 0,
          abuse_rate: report.abuse_reports && sent ? (report.abuse_reports / sent) * 100 : 0,
        },
        performance_metrics: { opens: report.opens || {}, clicks: report.clicks || {}, bounces: report.bounces || {} },
        industry_comparison: report.industry_stats || null,
        list_performance: report.list_stats || null,
        ecommerce_data: report.ecommerce || null,
        delivery_status: report.delivery_status || null,
        ab_split_data: report.ab_split || null,
        timewarp_data: report.timewarp || [],
        timeseries_data: report.timeseries || [],
        share_report: report.share_report || null,
      }
    } catch (error) {
      if (error instanceof MailchimpApiError && error.status === 404) {
        return { success: false, error: 'Campaign report not found', message: 'The requested campaign report could not be found. Make sure the campaign has been sent and the campaign ID is correct.', detail: error.detail || error.message }
      }
      throw error
    }
  },
})

const createAudience = createAction({
  auth: mailchimpAuth,
  name: 'create_audience',
  displayName: 'Create Audience',
  description: 'Create a new audience (list) in your Mailchimp account',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'List Name', description: 'The name of the list', required: true }),
    company: Property.ShortText({ displayName: 'Company', description: 'Company name for list contact information', required: true }),
    address1: Property.ShortText({ displayName: 'Address Line 1', description: 'Street address for list contact information', required: true }),
    address2: Property.ShortText({ displayName: 'Address Line 2', description: 'Additional address information (optional)', required: false }),
    city: Property.ShortText({ displayName: 'City', description: 'City for list contact information', required: true }),
    state: Property.ShortText({ displayName: 'State/Province', description: 'State or province for list contact information', required: false }),
    zip: Property.ShortText({ displayName: 'ZIP/Postal Code', description: 'ZIP or postal code for list contact information', required: false }),
    country: Property.ShortText({ displayName: 'Country', description: 'Country for list contact information', required: true }),
    phone: Property.ShortText({ displayName: 'Phone', description: 'Phone number for list contact information (optional)', required: false }),
    permission_reminder: Property.LongText({ displayName: 'Permission Reminder', description: 'The permission reminder for the list', required: true, defaultValue: 'You are receiving this email because you signed up for updates from us.' }),
    from_name: Property.ShortText({ displayName: 'Default From Name', description: 'Default from name for campaigns', required: true }),
    from_email: Property.ShortText({ displayName: 'Default From Email', description: 'Default from email address for campaigns', required: true }),
    subject: Property.ShortText({ displayName: 'Default Subject', description: 'Default subject line for campaigns', required: true }),
    language: Property.ShortText({ displayName: 'Language', description: 'Default language for campaigns (e.g., "en", "es", "fr")', required: true, defaultValue: 'en' }),
    email_type_option: Property.Checkbox({ displayName: 'Email Type Option', description: 'Whether the list supports multiple email formats (HTML/plain text)', required: false, defaultValue: true }),
    use_archive_bar: Property.Checkbox({ displayName: 'Use Archive Bar', description: 'Whether campaigns use the Archive Bar in archives by default', required: false, defaultValue: false }),
    notify_on_subscribe: Property.ShortText({ displayName: 'Notify on Subscribe', description: 'Email address to send subscribe notifications to (optional)', required: false }),
    notify_on_unsubscribe: Property.ShortText({ displayName: 'Notify on Unsubscribe', description: 'Email address to send unsubscribe notifications to (optional)', required: false }),
    double_optin: Property.Checkbox({ displayName: 'Double Opt-in', description: 'Whether to require subscriber confirmation via email', required: false, defaultValue: false }),
    marketing_permissions: Property.Checkbox({ displayName: 'Marketing Permissions', description: 'Whether the list has marketing permissions (GDPR) enabled', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    const list = await mailchimpRequest(getAccessToken(context.auth), '/lists', {
      method: 'POST',
      body: {
        name: props.name,
        contact: {
          company: props.company,
          address1: props.address1,
          address2: props.address2 || '',
          city: props.city,
          state: props.state || '',
          zip: props.zip || '',
          country: props.country,
          phone: props.phone || '',
        },
        permission_reminder: props.permission_reminder,
        campaign_defaults: {
          from_name: props.from_name,
          from_email: props.from_email,
          subject: props.subject,
          language: props.language,
        },
        email_type_option: props.email_type_option,
        use_archive_bar: props.use_archive_bar,
        notify_on_subscribe: props.notify_on_subscribe || '',
        notify_on_unsubscribe: props.notify_on_unsubscribe || '',
        double_optin: props.double_optin,
        marketing_permissions: props.marketing_permissions,
      },
    })
    return { success: true, ...list }
  },
})

const archiveSubscriber = createAction({
  auth: mailchimpAuth,
  name: 'archive_subscriber',
  displayName: 'Archive Subscriber',
  description: 'Archive an existing audience member',
  requireAuth: true,
  props: {
    list_id: audienceDropdown,
    subscriber_hash: Property.ShortText({ displayName: 'Subscriber Hash or Email', description: 'MD5 hash of the lowercase email address, email address, or contact_id', required: true }),
  },
  async run(context) {
    const props = context.propsValue as any
    const hash = subscriberHash(props.subscriber_hash)
    try {
      await mailchimpRequest(getAccessToken(context.auth), `/lists/${encodePath(props.list_id)}/members/${hash}`, { method: 'DELETE' })
      return { success: true, message: 'Subscriber archived successfully', list_id: props.list_id, subscriber_hash: hash, archived_at: new Date().toISOString() }
    } catch (error) {
      if (error instanceof MailchimpApiError && error.status === 404) {
        return { success: false, error: 'Subscriber not found', message: 'The subscriber could not be found in the specified list.', detail: error.detail || error.message }
      }
      throw error
    }
  },
})

const unsubscribeEmail = createAction({
  auth: mailchimpAuth,
  name: 'unsubscribe_email',
  displayName: 'Unsubscribe Email',
  description: 'Unsubscribe an email address from an audience',
  requireAuth: true,
  props: {
    list_id: audienceDropdown,
    email_address: Property.ShortText({ displayName: 'Email Address', description: 'Email address to unsubscribe', required: true }),
    skip_merge_validation: Property.Checkbox({ displayName: 'Skip Merge Validation', description: 'Accept member data without merge field values even if required', required: false, defaultValue: false }),
    skip_duplicate_check: Property.Checkbox({ displayName: 'Skip Duplicate Check', description: 'Ignore duplicates in the request', required: false, defaultValue: false }),
    update_existing: Property.Checkbox({ displayName: 'Update Existing', description: 'Change existing members subscription status', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as any
    const result = await mailchimpRequest(getAccessToken(context.auth), `/lists/${encodePath(props.list_id)}`, {
      method: 'POST',
      body: {
        members: [{ email_address: props.email_address, status: 'unsubscribed' }],
        update_existing: props.update_existing,
      },
      queryParams: {
        skip_merge_validation: props.skip_merge_validation || undefined,
        skip_duplicate_check: props.skip_duplicate_check || undefined,
      },
    })
    return {
      success: true,
      message: `Email ${props.email_address} has been unsubscribed`,
      new_members: result.new_members,
      updated_members: result.updated_members,
      errors: result.errors,
      total_created: result.total_created,
      total_updated: result.total_updated,
      error_count: result.error_count,
      _links: result._links,
    }
  },
})

const findCampaign = createAction({
  auth: mailchimpAuth,
  name: 'find_campaign',
  displayName: 'Find Campaign',
  description: 'Search all campaigns for the specified query terms',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Search terms to find campaigns', required: true }),
    fields: Property.LongText({ displayName: 'Fields', description: 'Comma-separated list of fields to return', required: false }),
    exclude_fields: Property.LongText({ displayName: 'Exclude Fields', description: 'Comma-separated list of fields to exclude', required: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    const result = await mailchimpRequest(getAccessToken(context.auth), '/search-campaigns', {
      queryParams: {
        query: props.query,
        fields: fieldsFromText(props.fields),
        exclude_fields: fieldsFromText(props.exclude_fields),
      },
    })
    return { success: true, query: props.query, results: result.results, total_items: result.total_items, _links: result._links }
  },
})

const findCustomer = createAction({
  auth: mailchimpAuth,
  name: 'find_customer',
  displayName: 'Find Customer',
  description: 'Find a customer by email address in a store',
  requireAuth: true,
  props: {
    store_id: storeDropdown,
    email_address: Property.ShortText({ displayName: 'Email Address', description: 'Email address to search for', required: true }),
    fields: Property.LongText({ displayName: 'Include Fields', description: 'Comma-separated list of fields to return', required: false }),
    exclude_fields: Property.LongText({ displayName: 'Exclude Fields', description: 'Comma-separated list of fields to exclude', required: false }),
    count: Property.Number({ displayName: 'Count', description: 'Number of records to return (max 1000)', required: false, defaultValue: 10 }),
    offset: Property.Number({ displayName: 'Offset', description: 'Number of records to skip for pagination', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as any
    const result = await mailchimpRequest(getAccessToken(context.auth), `/ecommerce/stores/${encodePath(props.store_id)}/customers`, {
      queryParams: {
        email_address: props.email_address,
        fields: fieldsFromText(props.fields),
        exclude_fields: fieldsFromText(props.exclude_fields),
        count: props.count || 10,
        offset: props.offset || 0,
      },
    })
    return {
      success: true,
      store_id: result.store_id,
      customers: result.customers,
      total_items: result.total_items,
      search_email: props.email_address,
      found_customers: result.customers?.length || 0,
      _links: result._links,
    }
  },
})

const findTag = createAction({
  auth: mailchimpAuth,
  name: 'find_tag',
  displayName: 'Find Tag',
  description: 'Search for tags on a list by name',
  requireAuth: true,
  props: {
    list_id: audienceDropdown,
    name: Property.ShortText({ displayName: 'Tag Name', description: 'Search query to filter tags (optional - if empty, returns all tags)', required: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    const result = await mailchimpRequest(getAccessToken(context.auth), `/lists/${encodePath(props.list_id)}/tag-search`, {
      queryParams: { name: props.name },
    })
    return {
      success: true,
      list_id: props.list_id,
      search_query: props.name || 'All tags',
      tags: result.tags,
      total_items: result.total_items,
      found_tags: result.tags?.length || 0,
    }
  },
})

function primarySubscriber(subscriber: any) {
  const fullName = subscriber.merge_fields?.FNAME && subscriber.merge_fields?.LNAME
    ? `${subscriber.merge_fields.FNAME} ${subscriber.merge_fields.LNAME}`
    : subscriber.merge_fields?.FNAME || subscriber.merge_fields?.LNAME || 'N/A'
  return {
    id: subscriber.id,
    email_address: subscriber.email_address,
    status: subscriber.status,
    list_id: subscriber.list_id,
    list_name: subscriber.list_name,
    full_name: fullName,
    company: subscriber.merge_fields?.COMPANY || 'N/A',
    phone: subscriber.merge_fields?.PHONE || 'N/A',
    member_since: subscriber.timestamp_signup ? new Date(subscriber.timestamp_signup).toLocaleDateString() : 'N/A',
    last_activity: subscriber.last_changed ? new Date(subscriber.last_changed).toLocaleDateString() : 'N/A',
    member_rating: subscriber.member_rating || 0,
    vip_status: subscriber.vip ? 'VIP' : 'Standard',
    email_type: subscriber.email_type || 'html',
    language: subscriber.language || 'en',
  }
}

const findSubscriber = createAction({
  auth: mailchimpAuth,
  name: 'find_subscriber',
  displayName: 'Find Subscriber',
  description: 'Search for subscribers across all lists or within a specific list. This action provides comprehensive subscriber information including merge fields, interests, and activity data.',
  requireAuth: true,
  props: {
    list_id: audienceDropdown,
    email: Property.ShortText({ displayName: 'Email Address', description: 'Email address of the subscriber to search for', required: true }),
    include_fields: Property.Array({ displayName: 'Include Fields', description: 'Fields to include in the response (leave empty for all fields). Use dot notation for nested fields (e.g., "merge_fields.FNAME")', required: false }),
    exclude_fields: Property.Array({ displayName: 'Exclude Fields', description: 'Fields to exclude from the response. Use dot notation for nested fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as any
    const queryParams = {
      fields: fieldsFromText(props.include_fields),
      exclude_fields: fieldsFromText(props.exclude_fields),
    }
    try {
      const subscriber = await mailchimpRequest(getAccessToken(context.auth), `/lists/${encodePath(props.list_id)}/members/${subscriberHash(props.email)}`, { queryParams })
      const normalized = addMemberSummary(subscriber)
      return {
        success: true,
        found: true,
        match_type: 'exact',
        search_query: props.email,
        search_scope: `List: ${props.list_id}`,
        total_matches: 1,
        subscribers: [normalized],
        primary_subscriber: primarySubscriber(normalized),
        search_summary: { query: props.email, scope: `Limited to list: ${props.list_id}`, exact_matches: 1, partial_matches: 0, total_results: 1 },
      }
    } catch (error) {
      if (error instanceof MailchimpApiError && error.status === 404) {
        return {
          success: true,
          found: false,
          match_type: 'none',
          search_query: props.email,
          search_scope: `List: ${props.list_id}`,
          message: `Subscriber with email "${props.email}" not found in the specified list`,
          search_summary: { query: props.email, scope: `Limited to list: ${props.list_id}`, exact_matches: 0, partial_matches: 0, total_results: 0 },
        }
      }
      throw error
    }
  },
})

async function enableWebhook(accessToken: string, listId: string, webhookUrl: string, events: Record<string, boolean>): Promise<string> {
  const response = await mailchimpRequest(accessToken, `/lists/${encodePath(listId)}/webhooks`, {
    method: 'POST',
    body: {
      url: webhookUrl,
      events,
      sources: { user: true, admin: true, api: true },
    },
  })
  return response.id
}

async function disableWebhook(accessToken: string, listId: string, webhookId: string): Promise<void> {
  await mailchimpRequest(accessToken, `/lists/${encodePath(listId)}/webhooks/${encodePath(webhookId)}`, { method: 'DELETE' })
}

async function resolveStoreWebhookListId(accessToken: string, storeId: string): Promise<string> {
  try {
    const store = await mailchimpRequest(accessToken, `/ecommerce/stores/${encodePath(storeId)}`)
    return store.list_id || store.listId || store.connected_site?.list_id || storeId
  } catch {
    return storeId
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function webhookResult(request: any, triggerType: string, eventCategory: string, extra: Record<string, unknown> = {}) {
  return {
    ...request,
    trigger_type: triggerType,
    event_category: eventCategory,
    processed_at: nowIso(),
    ...extra,
  }
}

function contactSummary(data: any = {}) {
  return {
    email: data.email || data.new_email || 'N/A',
    subscriber_id: data.id || 'N/A',
    list_id: data.list_id || 'N/A',
    email_type: data.email_type || 'html',
    member_rating: data.member_rating || 0,
    vip_status: data.vip ? 'VIP' : 'Standard',
    language: data.language || 'en',
    merge_fields_summary: data.merges || null,
  }
}

function deviceInfo(userAgent?: string) {
  if (!userAgent) return { device_type: 'Unknown', browser: 'Unknown', os: 'Unknown' }
  const isMobile = /Mobile|Android|iPhone|iPad|Windows Phone/i.test(userAgent)
  const isTablet = /iPad|Android(?=.*\bMobile\b)(?=.*\bSafari\b)/i.test(userAgent)
  return { device_type: isTablet ? 'Tablet' : isMobile ? 'Mobile' : 'Desktop', user_agent: userAgent, is_mobile: isMobile, is_tablet: isTablet, is_desktop: !isMobile && !isTablet }
}

function locationData(data: any = {}) {
  return {
    ip_address: data.ip || data.ip_opt || data.ip_signup || 'N/A',
    country: data.country || 'N/A',
    region: data.region || 'N/A',
    city: data.city || 'N/A',
    timezone: data.timezone || 'N/A',
    latitude: data.latitude || 'N/A',
    longitude: data.longitude || 'N/A',
  }
}

type MailchimpWebhookTriggerOptions = {
  name: string
  displayName: string
  description: string
  storeKey: string
  props: Record<string, any>
  events: Record<string, boolean>
  acceptedTypes: string[]
  sampleData: Record<string, unknown>
  getListId?: (context: any, accessToken: string) => Promise<string> | string
  transform: (request: any, context: any) => any | Promise<any>
}

function createMailchimpWebhookTrigger(options: MailchimpWebhookTriggerOptions) {
  return createTrigger({
    auth: mailchimpAuth,
    name: options.name,
    displayName: options.displayName,
    description: options.description,
    type: TriggerStrategy.WEBHOOK,
    props: options.props,
    sampleData: options.sampleData,
    async onEnable(context) {
      const accessToken = getAccessToken(context.auth)
      const listId = await (options.getListId ? options.getListId(context, accessToken) : context.propsValue.list_id)
      const webhookId = await enableWebhook(accessToken, listId, context.webhookUrl, options.events)
      await context.store?.put(options.storeKey, {
        id: webhookId,
        listId,
        storeId: context.propsValue.store_id,
        segmentId: context.propsValue.segment_id,
        tagName: context.propsValue.tag_name,
      } satisfies WebhookStoreData)
    },
    async onDisable(context) {
      try {
        const webhookData = await context.store?.get(options.storeKey) as WebhookStoreData | null | undefined
        if (!webhookData) return
        await disableWebhook(getAccessToken(context.auth), webhookData.listId, webhookData.id)
      } catch (error: any) {
        console.error(`Failed to disable Mailchimp ${options.name} webhook: ${error.message || JSON.stringify(error)}`)
      }
    },
    async run(context) {
      const request = context.payload.body as any
      if (!request || !options.acceptedTypes.includes(request.type)) return []
      const result = await options.transform(request, context)
      return result ? [result] : []
    },
  })
}

const sampleSubscriber = {}

const mailChimpSubscribeTrigger = createMailchimpWebhookTrigger({
  name: 'subscribe',
  displayName: 'Member Subscribed to Audience',
  description: 'Fires when a new subscriber joins your Mailchimp audience. This trigger captures new subscriptions, opt-ins, and audience growth events with comprehensive subscriber information.',
  storeKey: 'mail_chimp_subscribe_webhook_data',
  props: { list_id: audienceDropdown },
  events: { subscribe: true },
  acceptedTypes: ['subscribe'],
  sampleData: sampleSubscriber,
  transform: request => webhookResult(request, 'member_subscribed', 'New Subscription', {
    subscription_summary: contactSummary(request.data),
    business_context: { audience_growth: true, new_lead: true, marketing_opportunity: true, engagement_potential: 'high' },
  }),
})

const mailChimpUnsubscriberTrigger = createMailchimpWebhookTrigger({
  name: 'unsubscribe',
  displayName: 'Member Unsubscribed from Audience',
  description: 'Fires when a subscriber unsubscribes from your Mailchimp audience. This trigger captures unsubscribe events, opt-outs, and audience churn with comprehensive subscriber information for retention analysis.',
  storeKey: 'mail_chimp_unsubscribe_webhook_data',
  props: { list_id: audienceDropdown },
  events: { unsubscribe: true, profile: true },
  acceptedTypes: ['unsubscribe'],
  sampleData: { ...sampleSubscriber, type: 'unsubscribe' },
  transform: request => webhookResult(request, 'member_unsubscribed', 'Unsubscribe Event', {
    unsubscribe_summary: contactSummary(request.data),
    business_context: { audience_churn: true, retention_concern: true, feedback_opportunity: true, re_engagement_potential: 'medium' },
  }),
})

const mailChimpNewCampaignTrigger = createMailchimpWebhookTrigger({
  name: 'new_campaign',
  displayName: 'New Campaign',
  description: 'Fires when a new campaign is created or sent',
  storeKey: 'mail_chimp_campaign_webhook_data',
  props: { list_id: audienceDropdown },
  events: { campaign: true },
  acceptedTypes: ['campaign'],
  sampleData: { type: 'campaign', fired_at: '2024-01-15T10:30:00Z', data: { list_id: 'a6b5da1054', campaign_id: 'campaign_123', campaign_title: 'Welcome Campaign', campaign_status: 'sent' } },
  transform: request => webhookResult(request, 'campaign_event', 'Campaign Activity', {
    campaign_summary: {
      campaign_id: request.data?.campaign_id,
      campaign_title: request.data?.campaign_title,
      campaign_subject: request.data?.campaign_subject,
      campaign_send_time: request.data?.campaign_send_time,
      campaign_status: request.data?.campaign_status,
      list_id: request.data?.list_id,
      event_timestamp: request.fired_at,
    },
  }),
})

const mailChimpLinkClickedTrigger = createMailchimpWebhookTrigger({
  name: 'link_clicked',
  displayName: 'Link Clicked',
  description: 'Fires when a recipient clicks a specified link in a campaign',
  storeKey: 'mail_chimp_link_clicked_webhook_data',
  props: { list_id: audienceDropdown },
  events: { click: true },
  acceptedTypes: ['click'],
  sampleData: { type: 'click', fired_at: '2024-01-15T10:30:00Z', data: { list_id: 'a6b5da1054', campaign_id: 'campaign_123', email: 'user@example.com', url: 'https://example.com/product-page' } },
  transform: request => webhookResult(request, 'link_clicked', 'Link Engagement', {
    click_summary: { email: request.data?.email || 'N/A', campaign_id: request.data?.campaign_id || 'N/A', url: request.data?.url || 'N/A', location_data: locationData(request.data), device_info: deviceInfo(request.data?.user_agent) },
    business_context: { link_engagement: true, conversion_tracking: true, subscriber_behavior: true, automation_trigger: true },
  }),
})

const mailChimpEmailOpenedTrigger = createMailchimpWebhookTrigger({
  name: 'email_opened',
  displayName: 'Email Opened',
  description: 'Fires when a recipient opens a an email in a specific campaign',
  storeKey: 'mail_chimp_email_opened_webhook_data',
  props: { list_id: audienceDropdown },
  events: { open: true },
  acceptedTypes: ['open'],
  sampleData: { type: 'open', fired_at: '2024-01-15T10:30:00Z', data: { list_id: 'a6b5da1054', campaign_id: 'campaign_123', email: 'user@example.com' } },
  transform: request => webhookResult(request, 'email_opened', 'Email Engagement', {
    open_summary: { email: request.data?.email || 'N/A', campaign_id: request.data?.campaign_id || 'N/A', location_data: locationData(request.data), device_info: deviceInfo(request.data?.user_agent) },
    business_context: { email_engagement: true, performance_tracking: true, subscriber_behavior: true, automation_trigger: true },
  }),
})

const mailChimpSubscriberUpdatedTrigger = createMailchimpWebhookTrigger({
  name: 'subscriber_updated',
  displayName: 'Subscriber Updated',
  description: 'Fires when a subscriber profile is updated, including changes to merge fields, interests, or contact information. This trigger captures profile updates, new subscriptions, and subscriber modifications.',
  storeKey: 'mail_chimp_subscriber_updated_webhook_data',
  props: { list_id: audienceDropdown },
  events: { profile: true, subscribe: true, upemail: true, cleaned: true },
  acceptedTypes: ['profile', 'subscribe', 'upemail', 'cleaned'],
  sampleData: { ...sampleSubscriber, type: 'profile' },
  transform: request => webhookResult(request, 'subscriber_updated', request.type === 'profile' ? 'Profile Update' : 'Subscriber Update', {
    subscriber_summary: contactSummary(request.data),
  }),
})

const mailChimpNewCustomerTrigger = createMailchimpWebhookTrigger({
  name: 'new_customer',
  displayName: 'New Customer',
  description: 'Fires when a new customer is added to a connected store',
  storeKey: 'mail_chimp_new_customer_webhook_data',
  props: { list_id: audienceDropdown },
  events: { customer: true },
  acceptedTypes: ['customer'],
  sampleData: {},
  transform: request => webhookResult(request, 'new_customer', 'Customer Registration', {
    customer_summary: {
      customer_id: request.data?.customer_id || request.data?.id || 'N/A',
      store_id: request.data?.store_id || 'N/A',
      email: request.data?.email || 'N/A',
      first_name: request.data?.first_name || 'N/A',
      last_name: request.data?.last_name || 'N/A',
      created_at: request.data?.created_at || request.fired_at || 'N/A',
    },
    business_context: { customer_acquisition: true, ecommerce_tracking: true, onboarding_automation: true, customer_segmentation: true },
  }),
})

const mailChimpNewOrderTrigger = createMailchimpWebhookTrigger({
  name: 'new_order',
  displayName: 'New Order',
  description: 'Fires when a new order is created in the connected store',
  storeKey: 'mail_chimp_new_order_webhook_data',
  props: { store_id: storeDropdown },
  events: { order: true, customer: true },
  acceptedTypes: ['order'],
  sampleData: { type: 'order', fired_at: '2024-01-15T10:30:00Z', data: { id: 'order_123', store_id: 'store_456', customer_email: 'customer@example.com', order_total: 299.99, currency: 'USD' } },
  getListId: async (context, accessToken) => resolveStoreWebhookListId(accessToken, context.propsValue.store_id),
  transform: request => webhookResult(request, 'new_order', 'Order Creation', {
    order_summary: {
      order_id: request.data?.order_id || request.data?.id || 'N/A',
      store_id: request.data?.store_id || 'N/A',
      customer_id: request.data?.customer_id || 'N/A',
      customer_email: request.data?.customer_email || 'N/A',
      order_total: request.data?.order_total || 0,
      currency: request.data?.currency || 'USD',
      order_status: request.data?.order_status || 'pending',
      created_at: request.data?.created_at || request.fired_at || 'N/A',
    },
    business_context: { order_management: true, ecommerce_tracking: true, revenue_tracking: true, customer_engagement: true },
  }),
})

const mailChimpNewSegmentTagSubscriberTrigger = createMailchimpWebhookTrigger({
  name: 'new_segment_tag_subscriber',
  displayName: 'New Segment Tag Subscriber',
  description: 'Fires when a subscriber joins a specific segment or tag',
  storeKey: 'mail_chimp_segment_tag_subscriber_webhook_data',
  props: {
    list_id: audienceDropdown,
    segment_id: Property.ShortText({ displayName: 'Segment ID (Optional)', description: 'The specific segment ID to monitor. Leave empty to monitor all segments.', required: false }),
    tag_name: Property.ShortText({ displayName: 'Tag Name (Optional)', description: 'The specific tag name to monitor. Leave empty to monitor all tags.', required: false }),
  },
  events: { profile: true },
  acceptedTypes: ['segment', 'tag', 'profile', 'subscribe'],
  sampleData: { type: 'segment_tag', fired_at: '2024-01-15T10:30:00Z', data: { id: '8a25ff1d98', list_id: 'a6b5da1054', email: 'subscriber@example.com', segment_id: 'segment_123', tag_name: 'premium' } },
  async transform(request, context) {
    const webhookData = await context.store?.get('mail_chimp_segment_tag_subscriber_webhook_data') as WebhookStoreData | null | undefined
    if (webhookData?.segmentId && request.data?.segment_id !== webhookData.segmentId) return null
    if (webhookData?.tagName && request.data?.tag_name !== webhookData.tagName) return null
    return webhookResult(request, 'segment_tag_subscriber', request.type === 'tag' ? 'Tag Application' : 'Segment Membership', {
      segment_tag_summary: {
        subscriber_id: request.data?.id || 'N/A',
        list_id: request.data?.list_id || 'N/A',
        email: request.data?.email || 'N/A',
        segment_id: request.data?.segment_id || 'N/A',
        tag_name: request.data?.tag_name || 'N/A',
        timestamp: request.data?.timestamp || request.fired_at || 'N/A',
      },
      business_context: { audience_segmentation: true, targeted_marketing: true, automation_trigger: true, customer_insights: true },
    })
  },
})

export const mailchimp = createPiece({
  displayName: 'Mailchimp',
  description: 'All-in-One integrated marketing platform for managing audiences, sending campaigns, tracking engagement, and automating lifecycle communications.',
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/mailchimp.png',
  authors: ['abdullahranginwala', 'TaskMagicKyle', 'kishanprmr', 'AbdulTheActivePiecer', 'khaledmashaly', 'abuaboud', 'sparkybug', 'onyedikachi-david'],
  categories: [PieceCategory.MARKETING],
  auth: mailchimpAuth,
  actions: [
    addMemberToList,
    addNoteToSubscriber,
    addSubscriberToTag,
    removeSubscriberFromTag,
    updateSubscriberInList,
    createCampaign,
    getCampaignReport,
    createAudience,
    archiveSubscriber,
    unsubscribeEmail,
    findCampaign,
    findCustomer,
    findTag,
    findSubscriber,
  ],
  triggers: [
    mailChimpSubscribeTrigger,
    mailChimpUnsubscriberTrigger,
    mailChimpNewCampaignTrigger,
    mailChimpLinkClickedTrigger,
    mailChimpEmailOpenedTrigger,
    mailChimpSubscriberUpdatedTrigger,
    mailChimpNewCustomerTrigger,
    mailChimpNewOrderTrigger,
    mailChimpNewSegmentTagSubscriberTrigger,
  ],
})
