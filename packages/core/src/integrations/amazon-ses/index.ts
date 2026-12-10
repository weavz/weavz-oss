import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AWSSESAuth = {
  accessKeyId: string
  secretAccessKey: string
  region: string
}

/**
 * AWS Signature V4 signing implementation using crypto.subtle (Web Crypto API).
 * Compatible with both Node.js and Cloudflare Workers runtimes.
 */

async function hmacSHA256(key: ArrayBuffer, data: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data))
}

async function sha256(data: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
  return arrayBufferToHex(hash)
}

function arrayBufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('')
}

async function getSignatureKey(secretKey: string, dateStamp: string, region: string, service: string): Promise<ArrayBuffer> {
  const kDate = await hmacSHA256(new TextEncoder().encode(`AWS4${secretKey}`).buffer as ArrayBuffer, dateStamp)
  const kRegion = await hmacSHA256(kDate, region)
  const kService = await hmacSHA256(kRegion, service)
  return hmacSHA256(kService, 'aws4_request')
}

async function signRequest(
  auth: AWSSESAuth,
  method: string,
  host: string,
  path: string,
  headers: Record<string, string>,
  payload: string,
): Promise<Record<string, string>> {
  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const service = 'ses'
  const credentialScope = `${dateStamp}/${auth.region}/${service}/aws4_request`

  headers['x-amz-date'] = amzDate

  const payloadHash = await sha256(payload)
  headers['x-amz-content-sha256'] = payloadHash

  const signedHeaderKeys = Object.keys(headers).sort().map(k => k.toLowerCase())
  const signedHeaders = signedHeaderKeys.join(';')

  const canonicalHeaders = signedHeaderKeys
    .map(key => `${key}:${headers[key]}\n`)
    .join('')

  const canonicalRequest = [
    method,
    path,
    '', // no query string
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n')

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256(canonicalRequest),
  ].join('\n')

  const signingKey = await getSignatureKey(auth.secretAccessKey, dateStamp, auth.region, service)
  const signatureBuffer = await hmacSHA256(signingKey, stringToSign)
  const signature = arrayBufferToHex(signatureBuffer)

  headers['Authorization'] = `AWS4-HMAC-SHA256 Credential=${auth.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

  return headers
}

async function sesRequest(
  auth: AWSSESAuth,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
): Promise<unknown> {
  const host = `email.${auth.region}.amazonaws.com`
  const payload = body ? JSON.stringify(body) : ''

  const headers: Record<string, string> = {
    'host': host,
    'content-type': 'application/json',
  }

  const signedHeaders = await signRequest(auth, method, host, path, headers, payload)

  const url = `https://${host}${path}`
  const options: RequestInit = {
    method,
    headers: signedHeaders,
  }
  if (payload && (method === 'POST' || method === 'PUT')) {
    options.body = payload
  }

  const response = await fetch(url, options)
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`AWS SES error (${response.status}): ${text}`)
  }
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text }
  }
}

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email using Amazon SES v2',
  requireAuth: true,
  props: {
    from: Property.ShortText({
      displayName: 'From',
      description: 'Sender email address (must be a verified identity)',
      required: true,
    }),
    to: Property.ShortText({
      displayName: 'To',
      description: 'Comma-separated recipient email addresses',
      required: true,
    }),
    cc: Property.ShortText({
      displayName: 'CC',
      description: 'Comma-separated CC email addresses',
      required: false,
    }),
    bcc: Property.ShortText({
      displayName: 'BCC',
      description: 'Comma-separated BCC email addresses',
      required: false,
    }),
    subject: Property.ShortText({
      displayName: 'Subject',
      description: 'Email subject line',
      required: true,
    }),
    bodyText: Property.LongText({
      displayName: 'Body (Text)',
      description: 'Plain text email body',
      required: false,
    }),
    bodyHtml: Property.LongText({
      displayName: 'Body (HTML)',
      description: 'HTML email body',
      required: false,
    }),
    replyTo: Property.ShortText({
      displayName: 'Reply-To',
      description: 'Comma-separated reply-to email addresses',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSESAuth
    const { from, to, cc, bcc, subject, bodyText, bodyHtml, replyTo } = context.propsValue as unknown as {
      from: string; to: string; cc?: string; bcc?: string
      subject: string; bodyText?: string; bodyHtml?: string; replyTo?: string
    }
    const toAddresses = to.split(',').map(e => e.trim()).filter(Boolean)
    const body: Record<string, unknown> = {
      FromEmailAddress: from,
      Destination: {
        ToAddresses: toAddresses,
      },
      Content: {
        Simple: {
          Subject: { Data: subject },
          Body: {} as Record<string, unknown>,
        },
      },
    }
    const simpleBody = (body.Content as Record<string, unknown>).Simple as Record<string, unknown>
    const bodyContent = simpleBody.Body as Record<string, unknown>
    if (bodyText) bodyContent.Text = { Data: bodyText }
    if (bodyHtml) bodyContent.Html = { Data: bodyHtml }
    if (!bodyText && !bodyHtml) bodyContent.Text = { Data: '' }
    if (cc) {
      (body.Destination as Record<string, unknown>).CcAddresses = cc.split(',').map(e => e.trim()).filter(Boolean)
    }
    if (bcc) {
      (body.Destination as Record<string, unknown>).BccAddresses = bcc.split(',').map(e => e.trim()).filter(Boolean)
    }
    if (replyTo) {
      body.ReplyToAddresses = replyTo.split(',').map(e => e.trim()).filter(Boolean)
    }
    return sesRequest(auth, '/v2/email/outbound-emails', 'POST', body)
  },
})

const sendRawEmailAction = createAction({
  name: 'send_raw_email',
  displayName: 'Send Raw Email',
  description: 'Send a raw MIME email using Amazon SES v2',
  requireAuth: true,
  props: {
    from: Property.ShortText({
      displayName: 'From',
      description: 'Sender email address',
      required: true,
    }),
    to: Property.ShortText({
      displayName: 'To',
      description: 'Comma-separated recipient email addresses',
      required: true,
    }),
    rawMessage: Property.LongText({
      displayName: 'Raw Message',
      description: 'The raw MIME message content (base64-encoded)',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSESAuth
    const { from, to, rawMessage } = context.propsValue as unknown as {
      from: string; to: string; rawMessage: string
    }
    const toAddresses = to.split(',').map(e => e.trim()).filter(Boolean)
    return sesRequest(auth, '/v2/email/outbound-emails', 'POST', {
      FromEmailAddress: from,
      Destination: { ToAddresses: toAddresses },
      Content: {
        Raw: { Data: rawMessage },
      },
    })
  },
})

const sendTemplatedEmailAction = createAction({
  name: 'send_templated_email',
  displayName: 'Send Templated Email',
  description: 'Send a templated email using Amazon SES v2',
  requireAuth: true,
  props: {
    from: Property.ShortText({
      displayName: 'From',
      description: 'Sender email address',
      required: true,
    }),
    to: Property.ShortText({
      displayName: 'To',
      description: 'Comma-separated recipient email addresses',
      required: true,
    }),
    templateName: Property.ShortText({
      displayName: 'Template Name',
      description: 'The name of the SES email template to use',
      required: true,
    }),
    templateData: Property.Json({
      displayName: 'Template Data',
      description: 'JSON object with template variable values',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSESAuth
    const { from, to, templateName, templateData } = context.propsValue as unknown as {
      from: string; to: string; templateName: string; templateData: Record<string, unknown>
    }
    const toAddresses = to.split(',').map(e => e.trim()).filter(Boolean)
    return sesRequest(auth, '/v2/email/outbound-emails', 'POST', {
      FromEmailAddress: from,
      Destination: { ToAddresses: toAddresses },
      Content: {
        Template: {
          TemplateName: templateName,
          TemplateData: JSON.stringify(templateData),
        },
      },
    })
  },
})

const listIdentitiesAction = createAction({
  name: 'list_identities',
  displayName: 'List Email Identities',
  description: 'List all verified email identities in your SES account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({
      displayName: 'Page Size',
      description: 'Number of results per page',
      required: false,
    }),
    nextToken: Property.ShortText({
      displayName: 'Next Token',
      description: 'Token for pagination',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSESAuth
    const { pageSize, nextToken } = context.propsValue as unknown as { pageSize?: number; nextToken?: string }
    let path = '/v2/email/identities'
    const params = new URLSearchParams()
    if (pageSize) params.set('PageSize', String(pageSize))
    if (nextToken) params.set('NextToken', nextToken)
    const qs = params.toString()
    if (qs) path += `?${qs}`
    return sesRequest(auth, path, 'GET')
  },
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get details about your Amazon SES account',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as AWSSESAuth
    return sesRequest(auth, '/v2/email/account', 'GET')
  },
})

const listTemplatesAction = createAction({
  name: 'list_templates',
  displayName: 'List Email Templates',
  description: 'List all email templates in your SES account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({
      displayName: 'Page Size',
      required: false,
    }),
    nextToken: Property.ShortText({
      displayName: 'Next Token',
      description: 'Token for pagination',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSESAuth
    const { pageSize, nextToken } = context.propsValue as unknown as { pageSize?: number; nextToken?: string }
    let path = '/v2/email/templates'
    const params = new URLSearchParams()
    if (pageSize) params.set('PageSize', String(pageSize))
    if (nextToken) params.set('NextToken', nextToken)
    const qs = params.toString()
    if (qs) path += `?${qs}`
    return sesRequest(auth, path, 'GET')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to Amazon SES v2',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({
      displayName: 'Path',
      description: 'API path (e.g., /v2/email/identities)',
      required: true,
    }),
    body: Property.Json({
      displayName: 'Body',
      description: 'Request body (JSON)',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSESAuth
    const { method, path, body } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>
    }
    return sesRequest(auth, path, method, body ?? undefined)
  },
})

export const amazonSes = createPiece({
  displayName: 'Amazon SES',
  description: 'Amazon Simple Email Service for sending transactional and marketing emails',
  logoUrl: 'https://weavz.io/integrations/amazon-ses.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your AWS credentials',
    required: true,
    props: {
      accessKeyId: Property.ShortText({ displayName: 'Access Key ID', required: true }),
      secretAccessKey: PieceAuth.SecretText({ displayName: 'Secret Access Key', required: true }),
      region: Property.ShortText({ displayName: 'Region', description: 'AWS region (e.g., us-east-1)', required: true, defaultValue: 'us-east-1' }),
    },
  }),
  actions: [
    sendEmailAction,
    sendRawEmailAction,
    sendTemplatedEmailAction,
    listIdentitiesAction,
    getAccountAction,
    listTemplatesAction,
    customApiCallAction,
  ],
  triggers: [],
})
