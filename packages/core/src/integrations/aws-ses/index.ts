import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AwsSesAuth = { accessKeyId: string; secretAccessKey: string; region: string }

/**
 * Minimal AWS Signature V4 signing using Web Crypto API (crypto.subtle).
 * This is a simplified implementation for SES v2 JSON API calls.
 */

async function hmacSha256(key: ArrayBuffer, message: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  return crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message))
}

async function sha256(message: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message))
  return Array.from(new Uint8Array(hash as ArrayBuffer)).map(b => b.toString(16).padStart(2, '0')).join('')
}

async function getSignatureKey(key: string, dateStamp: string, region: string, service: string): Promise<ArrayBuffer> {
  const kDate = await hmacSha256(new TextEncoder().encode(`AWS4${key}`).buffer as ArrayBuffer, dateStamp)
  const kRegion = await hmacSha256(kDate, region)
  const kService = await hmacSha256(kRegion, service)
  return hmacSha256(kService, 'aws4_request')
}

async function awsSesRequest(auth: AwsSesAuth, path: string, method: string, body: string) {
  const service = 'ses'
  const host = `email.${auth.region}.amazonaws.com`
  const endpoint = `https://${host}`
  const now = new Date()
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const dateStamp = amzDate.slice(0, 8)

  const payloadHash = await sha256(body)
  const canonicalHeaders = `content-type:application/json\nhost:${host}\nx-amz-date:${amzDate}\n`
  const signedHeaders = 'content-type;host;x-amz-date'
  const canonicalRequest = `${method}\n${path}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`
  const credentialScope = `${dateStamp}/${auth.region}/${service}/aws4_request`
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${credentialScope}\n${await sha256(canonicalRequest)}`
  const signingKey = await getSignatureKey(auth.secretAccessKey, dateStamp, auth.region, service)
  const signatureBuffer = await hmacSha256(signingKey, stringToSign)
  const signature = Array.from(new Uint8Array(signatureBuffer as ArrayBuffer)).map(b => b.toString(16).padStart(2, '0')).join('')
  const authorizationHeader = `AWS4-HMAC-SHA256 Credential=${auth.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

  const response = await fetch(`${endpoint}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Amz-Date': amzDate,
      'Authorization': authorizationHeader,
    },
    body,
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`AWS SES API error (${response.status}): ${error}`)
  }
  return response.json()
}

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email using Amazon SES v2',
  requireAuth: true,
  props: {
    from: Property.ShortText({
      displayName: 'From Email',
      description: 'Sender email address (must be verified in SES)',
      required: true,
    }),
    to: Property.Array({
      displayName: 'To',
      description: 'Recipient email addresses',
      required: true,
    }),
    cc: Property.Array({
      displayName: 'CC',
      description: 'CC email addresses',
      required: false,
    }),
    bcc: Property.Array({
      displayName: 'BCC',
      description: 'BCC email addresses',
      required: false,
    }),
    subject: Property.ShortText({
      displayName: 'Subject',
      description: 'Email subject line',
      required: true,
    }),
    htmlBody: Property.LongText({
      displayName: 'HTML Body',
      description: 'Email body in HTML format',
      required: false,
    }),
    textBody: Property.LongText({
      displayName: 'Text Body',
      description: 'Email body in plain text format',
      required: false,
    }),
    replyTo: Property.Array({
      displayName: 'Reply-To',
      description: 'Reply-to email addresses',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AwsSesAuth
    const { from, to, cc, bcc, subject, htmlBody, textBody, replyTo } = context.propsValue as unknown as {
      from: string; to: string[]; cc?: string[]; bcc?: string[]; subject: string
      htmlBody?: string; textBody?: string; replyTo?: string[]
    }
    if (!htmlBody && !textBody) {
      throw new Error('Either HTML body or text body must be provided')
    }
    const destination: Record<string, string[]> = { ToAddresses: to }
    if (cc && cc.length > 0) destination.CcAddresses = cc
    if (bcc && bcc.length > 0) destination.BccAddresses = bcc

    const bodyContent: Record<string, { Data: string; Charset: string }> = {}
    if (htmlBody) bodyContent.Html = { Data: htmlBody, Charset: 'UTF-8' }
    if (textBody) bodyContent.Text = { Data: textBody, Charset: 'UTF-8' }

    const payload: Record<string, unknown> = {
      FromEmailAddress: from,
      Destination: destination,
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: 'UTF-8' },
          Body: bodyContent,
        },
      },
    }
    if (replyTo && replyTo.length > 0) payload.ReplyToAddresses = replyTo

    return awsSesRequest(auth, '/v2/email/outbound-emails', 'POST', JSON.stringify(payload))
  },
})

const listIdentitiesAction = createAction({
  name: 'list_identities',
  displayName: 'List Email Identities',
  description: 'List verified email identities in your SES account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({
      displayName: 'Page Size',
      description: 'Number of results per page',
      required: false,
      defaultValue: 20,
    }),
    nextToken: Property.ShortText({
      displayName: 'Next Token',
      description: 'Pagination token from previous response',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AwsSesAuth
    const { pageSize, nextToken } = context.propsValue as unknown as { pageSize?: number; nextToken?: string }
    const params = new URLSearchParams()
    if (pageSize) params.set('PageSize', String(pageSize))
    if (nextToken) params.set('NextToken', nextToken)
    const queryStr = params.toString() ? `?${params}` : ''
    return awsSesRequest(auth, `/v2/email/identities${queryStr}`, 'GET', '')
  },
})

const getEmailIdentityAction = createAction({
  name: 'get_email_identity',
  displayName: 'Get Email Identity',
  description: 'Get details about a specific email identity',
  requireAuth: true,
  props: {
    identity: Property.ShortText({
      displayName: 'Email Identity',
      description: 'Email address or domain to get details for',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AwsSesAuth
    const { identity } = context.propsValue as unknown as { identity: string }
    return awsSesRequest(auth, `/v2/email/identities/${encodeURIComponent(identity)}`, 'GET', '')
  },
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account Details',
  description: 'Get SES account details including sending limits and status',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as AwsSesAuth
    return awsSesRequest(auth, '/v2/email/account', 'GET', '')
  },
})

export const awsSes = createPiece({
  displayName: 'AWS SES',
  description: 'Amazon Simple Email Service for transactional and marketing emails',
  logoUrl: 'https://cdn.activepieces.com/pieces/aws-ses.png',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your AWS credentials for SES',
    required: true,
    props: {
      accessKeyId: Property.ShortText({
        displayName: 'Access Key ID',
        description: 'Your AWS access key ID',
        required: true,
      }),
      secretAccessKey: PieceAuth.SecretText({
        displayName: 'Secret Access Key',
        description: 'Your AWS secret access key',
        required: true,
      }),
      region: Property.ShortText({
        displayName: 'Region',
        description: 'AWS region (e.g., "us-east-1", "eu-west-1")',
        required: true,
      }),
    },
  }),
  actions: [sendEmailAction, listIdentitiesAction, getEmailIdentityAction, getAccountAction],
  triggers: [],
})
