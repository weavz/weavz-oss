import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AWSSQSAuth = {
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
  auth: AWSSQSAuth,
  method: string,
  host: string,
  path: string,
  queryParams: string,
  headers: Record<string, string>,
  payload: string,
): Promise<Record<string, string>> {
  const now = new Date()
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  const dateStamp = amzDate.slice(0, 8)
  const service = 'sqs'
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
    path || '/',
    queryParams,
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

function parseSimpleXML(xml: string): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  const fieldRegex = /<(\w+)>([\s\S]*?)<\/\1>/g
  let match
  while ((match = fieldRegex.exec(xml)) !== null) {
    const key = match[1]
    const value = match[2]
    if (value.includes('<')) {
      // Nested XML — check for repeated elements
      const nestedRegex = new RegExp(`<(\\w+)>[\\s\\S]*?</\\1>`, 'g')
      const nested: Record<string, unknown>[] = []
      let nestedMatch
      const testValue = value
      let hasRepeats = false
      const tags = new Set<string>()
      while ((nestedMatch = nestedRegex.exec(testValue)) !== null) {
        if (tags.has(nestedMatch[1])) { hasRepeats = true; break }
        tags.add(nestedMatch[1])
      }
      if (hasRepeats) {
        // Array of nested objects
        const itemRegex = new RegExp(`<${key.replace(/s$/, '')}|<member|<Message`, 'g')
        if (itemRegex.test(value)) {
          result[key] = parseSimpleXML(value)
        } else {
          result[key] = value
        }
      } else {
        result[key] = parseSimpleXML(value)
      }
    } else {
      result[key] = value
    }
  }
  if (Object.keys(result).length === 0 && xml.trim()) {
    result.raw = xml
  }
  return result
}

async function sqsRequest(
  auth: AWSSQSAuth,
  queryParams: Record<string, string>,
): Promise<unknown> {
  const host = `sqs.${auth.region}.amazonaws.com`
  const path = '/'
  const queryString = new URLSearchParams(queryParams).toString()

  const headers: Record<string, string> = {
    'host': host,
  }

  const signedHeaders = await signRequest(auth, 'GET', host, path, queryString, headers, '')

  const url = `https://${host}${path}?${queryString}`
  const response = await fetch(url, {
    method: 'GET',
    headers: signedHeaders,
  })

  const text = await response.text()
  if (!response.ok) {
    throw new Error(`AWS SQS error (${response.status}): ${text}`)
  }
  return parseSimpleXML(text)
}

async function sqsPostRequest(
  auth: AWSSQSAuth,
  body: string,
): Promise<unknown> {
  const host = `sqs.${auth.region}.amazonaws.com`
  const path = '/'

  const headers: Record<string, string> = {
    'host': host,
    'content-type': 'application/x-www-form-urlencoded',
  }

  const signedHeaders = await signRequest(auth, 'POST', host, path, '', headers, body)

  const url = `https://${host}${path}`
  const response = await fetch(url, {
    method: 'POST',
    headers: signedHeaders,
    body,
  })

  const text = await response.text()
  if (!response.ok) {
    throw new Error(`AWS SQS error (${response.status}): ${text}`)
  }
  return parseSimpleXML(text)
}

const sendMessageAction = createAction({
  name: 'send_message',
  displayName: 'Send Message',
  description: 'Send a message to an SQS queue',
  requireAuth: true,
  props: {
    queueUrl: Property.ShortText({
      displayName: 'Queue URL',
      description: 'The URL of the SQS queue',
      required: true,
    }),
    messageBody: Property.LongText({
      displayName: 'Message Body',
      description: 'The message content to send',
      required: true,
    }),
    delaySeconds: Property.Number({
      displayName: 'Delay Seconds',
      description: 'Delay in seconds before the message becomes visible (0-900)',
      required: false,
    }),
    messageGroupId: Property.ShortText({
      displayName: 'Message Group ID',
      description: 'Required for FIFO queues',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSQSAuth
    const { queueUrl, messageBody, delaySeconds, messageGroupId } = context.propsValue as unknown as {
      queueUrl: string; messageBody: string; delaySeconds?: number; messageGroupId?: string
    }
    const params = new URLSearchParams({
      Action: 'SendMessage',
      QueueUrl: queueUrl,
      MessageBody: messageBody,
    })
    if (delaySeconds !== undefined) params.set('DelaySeconds', String(delaySeconds))
    if (messageGroupId) params.set('MessageGroupId', messageGroupId)
    return sqsPostRequest(auth, params.toString())
  },
})

const receiveMessagesAction = createAction({
  name: 'receive_messages',
  displayName: 'Receive Messages',
  description: 'Receive messages from an SQS queue',
  requireAuth: true,
  props: {
    queueUrl: Property.ShortText({
      displayName: 'Queue URL',
      description: 'The URL of the SQS queue',
      required: true,
    }),
    maxMessages: Property.Number({
      displayName: 'Max Messages',
      description: 'Maximum number of messages to receive (1-10)',
      required: false,
      defaultValue: 1,
    }),
    waitTimeSeconds: Property.Number({
      displayName: 'Wait Time Seconds',
      description: 'Long polling wait time in seconds (0-20)',
      required: false,
    }),
    visibilityTimeout: Property.Number({
      displayName: 'Visibility Timeout',
      description: 'Time in seconds the message is hidden from other consumers',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSQSAuth
    const { queueUrl, maxMessages, waitTimeSeconds, visibilityTimeout } = context.propsValue as unknown as {
      queueUrl: string; maxMessages?: number; waitTimeSeconds?: number; visibilityTimeout?: number
    }
    const params: Record<string, string> = {
      Action: 'ReceiveMessage',
      QueueUrl: queueUrl,
      MaxNumberOfMessages: String(maxMessages || 1),
    }
    if (waitTimeSeconds !== undefined) params.WaitTimeSeconds = String(waitTimeSeconds)
    if (visibilityTimeout !== undefined) params.VisibilityTimeout = String(visibilityTimeout)
    return sqsRequest(auth, params)
  },
})

const deleteMessageAction = createAction({
  name: 'delete_message',
  displayName: 'Delete Message',
  description: 'Delete a message from an SQS queue',
  requireAuth: true,
  props: {
    queueUrl: Property.ShortText({
      displayName: 'Queue URL',
      description: 'The URL of the SQS queue',
      required: true,
    }),
    receiptHandle: Property.ShortText({
      displayName: 'Receipt Handle',
      description: 'The receipt handle of the message to delete (from receive_messages)',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSQSAuth
    const { queueUrl, receiptHandle } = context.propsValue as unknown as { queueUrl: string; receiptHandle: string }
    return sqsPostRequest(auth, new URLSearchParams({
      Action: 'DeleteMessage',
      QueueUrl: queueUrl,
      ReceiptHandle: receiptHandle,
    }).toString())
  },
})

const listQueuesAction = createAction({
  name: 'list_queues',
  displayName: 'List Queues',
  description: 'List all SQS queues in the account',
  requireAuth: true,
  props: {
    queueNamePrefix: Property.ShortText({
      displayName: 'Queue Name Prefix',
      description: 'Filter queues by name prefix',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSQSAuth
    const { queueNamePrefix } = context.propsValue as unknown as { queueNamePrefix?: string }
    const params: Record<string, string> = { Action: 'ListQueues' }
    if (queueNamePrefix) params.QueueNamePrefix = queueNamePrefix
    return sqsRequest(auth, params)
  },
})

const createQueueAction = createAction({
  name: 'create_queue',
  displayName: 'Create Queue',
  description: 'Create a new SQS queue',
  requireAuth: true,
  props: {
    queueName: Property.ShortText({
      displayName: 'Queue Name',
      description: 'Name for the new queue (FIFO queues must end with .fifo)',
      required: true,
    }),
    fifoQueue: Property.Checkbox({
      displayName: 'FIFO Queue',
      description: 'Create a FIFO queue',
      required: false,
      defaultValue: false,
    }),
    visibilityTimeout: Property.Number({
      displayName: 'Visibility Timeout',
      description: 'Default visibility timeout in seconds',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSQSAuth
    const { queueName, fifoQueue, visibilityTimeout } = context.propsValue as unknown as {
      queueName: string; fifoQueue?: boolean; visibilityTimeout?: number
    }
    const params = new URLSearchParams({
      Action: 'CreateQueue',
      QueueName: queueName,
    })
    if (fifoQueue) {
      params.set('Attribute.1.Name', 'FifoQueue')
      params.set('Attribute.1.Value', 'true')
    }
    if (visibilityTimeout !== undefined) {
      const idx = fifoQueue ? 2 : 1
      params.set(`Attribute.${idx}.Name`, 'VisibilityTimeout')
      params.set(`Attribute.${idx}.Value`, String(visibilityTimeout))
    }
    return sqsPostRequest(auth, params.toString())
  },
})

const getQueueAttributesAction = createAction({
  name: 'get_queue_attributes',
  displayName: 'Get Queue Attributes',
  description: 'Get attributes of an SQS queue',
  requireAuth: true,
  props: {
    queueUrl: Property.ShortText({
      displayName: 'Queue URL',
      description: 'The URL of the SQS queue',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSQSAuth
    const { queueUrl } = context.propsValue as unknown as { queueUrl: string }
    return sqsRequest(auth, {
      Action: 'GetQueueAttributes',
      QueueUrl: queueUrl,
      'AttributeName.1': 'All',
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to Amazon SQS',
  requireAuth: true,
  props: {
    action: Property.ShortText({
      displayName: 'Action',
      description: 'SQS action name (e.g., SendMessage, ReceiveMessage)',
      required: true,
    }),
    parameters: Property.Json({
      displayName: 'Parameters',
      description: 'Additional query parameters as JSON object',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AWSSQSAuth
    const { action, parameters } = context.propsValue as unknown as {
      action: string; parameters?: Record<string, string>
    }
    const params: Record<string, string> = { Action: action, ...(parameters || {}) }
    return sqsRequest(auth, params)
  },
})

export const amazonSqs = createPiece({
  displayName: 'Amazon SQS',
  description: 'Amazon Simple Queue Service for distributed message queuing',
  logoUrl: 'https://weavz.io/integrations/amazon-sqs.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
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
    sendMessageAction,
    receiveMessagesAction,
    deleteMessageAction,
    listQueuesAction,
    createQueueAction,
    getQueueAttributesAction,
    customApiCallAction,
  ],
  triggers: [],
})
