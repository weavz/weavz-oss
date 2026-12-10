import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type TelesignAuth = { username: string; password: string }
const BASE_URL = 'https://rest-ww.telesign.com'

function authHeader(auth: TelesignAuth): string {
  return `Basic ${btoa(`${auth.username}:${auth.password}`)}`
}

async function telesignRequest(auth: TelesignAuth, path: string, method = 'GET', body?: URLSearchParams | unknown): Promise<unknown> {
  const isForm = body instanceof URLSearchParams
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: authHeader(auth),
      ...(isForm ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json' }),
    },
    ...(body !== undefined && method !== 'GET' ? { body: isForm ? body.toString() : JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Telesign API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function getAuth(context: { auth: unknown }): TelesignAuth {
  const auth = context.auth as TelesignAuth
  if (!auth?.username || !auth.password) throw new Error('Telesign Customer ID and API key are required.')
  return auth
}

const phoneIdStandard = createAction({
  name: 'phone_id_standard',
  displayName: 'Phone ID Standard',
  description: 'Retrieve phone number cleansing, carrier, and line-type intelligence.',
  requireAuth: true,
  props: { phoneNumber: Property.ShortText({ displayName: 'Phone Number', description: 'E.164 phone number.', required: true }) },
  async run(context) {
    return telesignRequest(getAuth(context), `/v1/phoneid/standard/${encodeURIComponent((context.propsValue as { phoneNumber: string }).phoneNumber)}`)
  },
})

const phoneIdScore = createAction({
  name: 'phone_id_score',
  displayName: 'Phone ID Score',
  description: 'Retrieve phone fraud risk score and phone intelligence.',
  requireAuth: true,
  props: {
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: true }),
    accountLifecycleEvent: Property.ShortText({ displayName: 'Account Lifecycle Event', description: 'Optional Telesign risk context.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { phoneNumber: string; accountLifecycleEvent?: string }
    const params = new URLSearchParams()
    if (props.accountLifecycleEvent) params.set('account_lifecycle_event', props.accountLifecycleEvent)
    return telesignRequest(getAuth(context), `/v1/phoneid/score/${encodeURIComponent(props.phoneNumber)}${params.size ? `?${params}` : ''}`)
  },
})

const sendSmsVerify = createAction({
  name: 'send_sms_verify',
  displayName: 'Send SMS Verify',
  description: 'Send an SMS one-time passcode for phone verification.',
  requireAuth: true,
  props: {
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: true }),
    verifyCode: Property.ShortText({ displayName: 'Verify Code', description: 'Optional caller-generated OTP.', required: false }),
    template: Property.LongText({ displayName: 'Template', description: 'Optional message template.', required: false }),
    language: Property.ShortText({ displayName: 'Language', required: false }),
    originatingIp: Property.ShortText({ displayName: 'Originating IP', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | undefined>
    const form = new URLSearchParams({ phone_number: props.phoneNumber || '' })
    if (props.verifyCode) form.set('verify_code', props.verifyCode)
    if (props.template) form.set('template', props.template)
    if (props.language) form.set('language', props.language)
    if (props.originatingIp) form.set('originating_ip', props.originatingIp)
    return telesignRequest(getAuth(context), '/v1/verify/sms', 'POST', form)
  },
})

const getSmsVerifyStatus = createAction({
  name: 'get_sms_verify_status',
  displayName: 'Get SMS Verify Status',
  description: 'Get delivery status and optionally complete SMS verification with a submitted code.',
  requireAuth: true,
  props: {
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: true }),
    verifyCode: Property.ShortText({ displayName: 'Verify Code', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { referenceId: string; verifyCode?: string }
    const params = new URLSearchParams()
    if (props.verifyCode) params.set('verify_code', props.verifyCode)
    return telesignRequest(getAuth(context), `/v1/verify/${encodeURIComponent(props.referenceId)}${params.size ? `?${params}` : ''}`)
  },
})

const sendBulkSmsVerify = createAction({
  name: 'send_bulk_sms_verify',
  displayName: 'Send Bulk SMS Verify',
  description: 'Send the same verification SMS template to multiple recipients.',
  requireAuth: true,
  props: {
    recipients: Property.LongText({ displayName: 'Recipients', description: 'JSON or comma/newline list accepted by Telesign.', required: true }),
    template: Property.LongText({ displayName: 'Template', required: true }),
    senderId: Property.ShortText({ displayName: 'Sender ID', required: false }),
    ucid: Property.ShortText({ displayName: 'Use Case ID', required: false }),
    confirmSend: Property.Checkbox({ displayName: 'Confirm Send', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | boolean | undefined>
    if (props.confirmSend !== true) throw new Error('Confirm Send must be checked.')
    const form = new URLSearchParams({ recipients: String(props.recipients || ''), template: String(props.template || '') })
    if (props.senderId) form.set('sender_id', String(props.senderId))
    if (props.ucid) form.set('ucid', String(props.ucid))
    return telesignRequest(getAuth(context), '/v1/verify/bulk_sms', 'POST', form)
  },
})

const getOmnichannelStatus = createAction({
  name: 'get_omnichannel_status',
  displayName: 'Get Omnichannel Status',
  description: 'Retrieve status for a Telesign omnichannel transaction by reference ID.',
  requireAuth: true,
  props: {
    referenceId: Property.ShortText({ displayName: 'Reference ID', required: true }),
    verifyCode: Property.ShortText({ displayName: 'Verify Code', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { referenceId: string; verifyCode?: string }
    const params = new URLSearchParams()
    if (props.verifyCode) params.set('verify_code', props.verifyCode)
    return telesignRequest(getAuth(context), `/v1/omnichannel/${encodeURIComponent(props.referenceId)}${params.size ? `?${params}` : ''}`)
  },
})

const deliveryReport = createTrigger({
  name: 'delivery_report',
  displayName: 'Delivery Report',
  description: 'Receive Telesign delivery report or Verify callback payloads.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: { reference_id: 'sample-reference-id', state: 'VERIFIED' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [(context.payload as { body?: unknown })?.body ?? context.payload]
  },
})

export const telesign = createPiece({
  displayName: 'Telesign',
  description: 'Phone intelligence, fraud scoring, and SMS verification workflows.',
  logoUrl: 'https://weavz.io/integrations/telesign.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.BasicAuth({
    displayName: 'Telesign Credentials',
    description: 'Use your Telesign Customer ID as username and API key as password.',
    required: true,
    username: { displayName: 'Customer ID', description: 'Telesign Customer ID.' },
    password: { displayName: 'API Key', description: 'Telesign API key.' },
  }),
  actions: [phoneIdStandard, phoneIdScore, sendSmsVerify, getSmsVerifyStatus, sendBulkSmsVerify, getOmnichannelStatus],
  triggers: [deliveryReport],
})
