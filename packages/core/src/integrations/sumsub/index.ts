import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>
type SumsubAuth = { appToken: string; secretKey: string }
const BASE_URL = 'https://api.sumsub.com'

function getAuth(context: { auth: unknown }): SumsubAuth {
  const auth = customAuthProps<SumsubAuth>(context.auth, 'Sumsub authentication')
  if (!auth.appToken || !auth.secretKey) throw new Error('Sumsub app token and secret key are required.')
  return auth
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))))
}

async function sumsubRequest(auth: SumsubAuth, path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const payload = body !== undefined && method !== 'GET' ? JSON.stringify(body) : ''
  const ts = Math.floor(Date.now() / 1000).toString()
  const signature = await hmacHex(auth.secretKey, `${ts}${method.toUpperCase()}${path}${payload}`)
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-App-Token': auth.appToken,
      'X-App-Access-Ts': ts,
      'X-App-Access-Sig': signature,
      'Content-Type': 'application/json',
    },
    ...(payload ? { body: payload } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Sumsub API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function confirm(value: unknown, label: string): void {
  if (value !== true) throw new Error(`${label} must be checked.`)
}

const createApplicant = createAction({
  name: 'create_applicant',
  displayName: 'Create Applicant',
  description: 'Create an individual or company applicant profile for KYC/KYB.',
  requireAuth: true,
  props: {
    externalUserId: Property.ShortText({ displayName: 'External User ID', required: true }),
    levelName: Property.ShortText({ displayName: 'Level Name', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Applicant Type',
      required: false,
      options: { options: [{ label: 'Individual', value: 'individual' }, { label: 'Company', value: 'company' }] },
    }),
    fixedInfo: Property.Json({ displayName: 'Provided Applicant Info', description: 'Optional fixedInfo/companyInfo payload.', required: false }),
    metadata: Property.Json({ displayName: 'Metadata', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { externalUserId: string; levelName: string; type?: string; fixedInfo?: JsonObject; metadata?: unknown }
    const params = new URLSearchParams({ levelName: props.levelName })
    return sumsubRequest(getAuth(context), `/resources/applicants?${params}`, 'POST', {
      externalUserId: props.externalUserId,
      ...(props.type ? { type: props.type } : {}),
      ...(props.fixedInfo ? { fixedInfo: props.fixedInfo } : {}),
      ...(props.metadata ? { metadata: props.metadata } : {}),
    })
  },
})

const getApplicant = createAction({
  name: 'get_applicant',
  displayName: 'Get Applicant',
  description: 'Retrieve applicant profile data by Sumsub applicant ID.',
  requireAuth: true,
  props: { applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }) },
  async run(context) {
    return sumsubRequest(getAuth(context), `/resources/applicants/${encodeURIComponent((context.propsValue as { applicantId: string }).applicantId)}/one`)
  },
})

const getApplicantByExternalUserId = createAction({
  name: 'get_applicant_by_external_user_id',
  displayName: 'Get Applicant by External User ID',
  description: 'Retrieve applicant profile data by your external user ID.',
  requireAuth: true,
  props: { externalUserId: Property.ShortText({ displayName: 'External User ID', required: true }) },
  async run(context) {
    return sumsubRequest(getAuth(context), `/resources/applicants/-;externalUserId=${encodeURIComponent((context.propsValue as { externalUserId: string }).externalUserId)}/one`)
  },
})

const getApplicantStatus = createAction({
  name: 'get_applicant_status',
  displayName: 'Get Applicant Review Status',
  description: 'Get applicant review status and rejection comments where available.',
  requireAuth: true,
  props: { applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }) },
  async run(context) {
    return sumsubRequest(getAuth(context), `/resources/applicants/${encodeURIComponent((context.propsValue as { applicantId: string }).applicantId)}/status`)
  },
})

const generateAccessToken = createAction({
  name: 'generate_access_token',
  displayName: 'Generate SDK Access Token',
  description: 'Generate a WebSDK/MobileSDK access token for an applicant action.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'External User ID', required: true }),
    levelName: Property.ShortText({ displayName: 'Level Name', required: false }),
    applicantId: Property.ShortText({ displayName: 'Applicant ID', required: false }),
    ttlInSecs: Property.Number({ displayName: 'TTL Seconds', required: false, defaultValue: 600 }),
  },
  async run(context) {
    const props = context.propsValue as { userId: string; levelName?: string; applicantId?: string; ttlInSecs?: number }
    return sumsubRequest(getAuth(context), '/resources/accessTokens/sdk', 'POST', props)
  },
})

const requestApplicantCheck = createAction({
  name: 'request_applicant_check',
  displayName: 'Request Applicant Check',
  description: 'Move an applicant to pending so Sumsub can run the configured verification level checks.',
  requireAuth: true,
  props: { applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }) },
  async run(context) {
    return sumsubRequest(getAuth(context), `/resources/applicants/${encodeURIComponent((context.propsValue as { applicantId: string }).applicantId)}/status/pending`, 'POST', {})
  },
})

const simulateReviewResult = createAction({
  name: 'simulate_review_result',
  displayName: 'Simulate Review Result',
  description: 'Sandbox-only simulation of a GREEN or RED review result.',
  requireAuth: true,
  props: {
    applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }),
    reviewAnswer: Property.StaticDropdown({ displayName: 'Review Answer', required: true, options: { options: [{ label: 'GREEN', value: 'GREEN' }, { label: 'RED', value: 'RED' }] } }),
    rejectLabels: Property.Json({ displayName: 'Reject Labels', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { applicantId: string; reviewAnswer: string; rejectLabels?: unknown }
    return sumsubRequest(getAuth(context), `/resources/applicants/${encodeURIComponent(props.applicantId)}/status/testCompleted`, 'POST', {
      reviewAnswer: props.reviewAnswer,
      ...(props.rejectLabels ? { rejectLabels: props.rejectLabels } : {}),
    })
  },
})

const resetApplicant = createAction({
  name: 'reset_applicant',
  displayName: 'Reset Applicant',
  description: 'Reset an applicant profile so the user can pass verification from scratch.',
  requireAuth: true,
  props: {
    applicantId: Property.ShortText({ displayName: 'Applicant ID', required: true }),
    confirmReset: Property.Checkbox({ displayName: 'Confirm Reset', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { applicantId: string; confirmReset?: boolean }
    confirm(props.confirmReset, 'Confirm Reset')
    return sumsubRequest(getAuth(context), `/resources/applicants/${encodeURIComponent(props.applicantId)}/reset`, 'POST', {})
  },
})

const webhookEvent = createTrigger({
  name: 'webhook_event',
  displayName: 'Webhook Event',
  description: 'Receive Sumsub applicantReviewed and related webhook events configured in Sumsub.',
  type: TriggerStrategy.WEBHOOK,
  props: {},
  sampleData: { type: 'applicantReviewed', applicantId: 'sample-applicant-id' },
  async onEnable() {},
  async onDisable() {},
  async run(context) {
    return [(context.payload as { body?: unknown })?.body ?? context.payload]
  },
})

export const sumsub = createPiece({
  displayName: 'Sumsub',
  description: 'KYC, KYB, applicant lifecycle, review status, and verification webhooks.',
  logoUrl: 'https://weavz.io/integrations/sumsub.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Sumsub App Token Authentication',
    required: true,
    props: {
      appToken: PieceAuth.SecretText({ displayName: 'App Token', required: true }),
      secretKey: PieceAuth.SecretText({ displayName: 'Secret Key', required: true }),
    },
  }),
  actions: [createApplicant, getApplicant, getApplicantByExternalUserId, getApplicantStatus, generateAccessToken, requestApplicantCheck, simulateReviewResult, resetApplicant],
  triggers: [webhookEvent],
})
