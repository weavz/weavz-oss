import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.brevo.com/v3'

async function brevoRequest(apiKey: string, path: string, method: string, body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Brevo API error (${response.status}): ${error}`)
  }
  return response.json()
}

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send a transactional email via Brevo',
  requireAuth: true,
  props: {
    senderEmail: Property.ShortText({ displayName: 'Sender Email', required: true }),
    senderName: Property.ShortText({ displayName: 'Sender Name', required: false }),
    to: Property.ShortText({ displayName: 'To Email', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    htmlContent: Property.LongText({ displayName: 'HTML Content', required: true }),
  },
  async run(context) {
    const { senderEmail, senderName, to, subject, htmlContent } = context.propsValue as unknown as {
      senderEmail: string; senderName?: string; to: string; subject: string; htmlContent: string
    }
    return brevoRequest(context.auth as unknown as string, '/smtp/email', 'POST', {
      sender: { email: senderEmail, ...(senderName && { name: senderName }) },
      to: [{ email: to }],
      subject,
      htmlContent,
    })
  },
})

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List contacts from your Brevo account',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    return brevoRequest(context.auth as unknown as string, `/contacts?limit=${limit ?? 50}&offset=${offset ?? 0}`, 'GET')
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact in Brevo',
  requireAuth: true,
  props: {
    email: Property.ShortText({ displayName: 'Email', required: true }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    listIds: Property.Array({ displayName: 'List IDs', description: 'IDs of lists to add contact to', required: false }),
  },
  async run(context) {
    const { email, firstName, lastName, listIds } = context.propsValue as unknown as {
      email: string; firstName?: string; lastName?: string; listIds?: string[]
    }
    const attributes: Record<string, string> = {}
    if (firstName) attributes.FIRSTNAME = firstName
    if (lastName) attributes.LASTNAME = lastName
    return brevoRequest(context.auth as unknown as string, '/contacts', 'POST', {
      email,
      ...(Object.keys(attributes).length > 0 && { attributes }),
      ...(listIds && listIds.length > 0 && { listIds: listIds.map(Number) }),
    })
  },
})

const sendSmsAction = createAction({
  name: 'send_sms',
  displayName: 'Send SMS',
  description: 'Send a transactional SMS via Brevo',
  requireAuth: true,
  props: {
    sender: Property.ShortText({ displayName: 'Sender', description: 'Sender name (max 11 chars) or phone number', required: true }),
    recipient: Property.ShortText({ displayName: 'Recipient', description: 'Phone number with country code (e.g., +1234567890)', required: true }),
    content: Property.LongText({ displayName: 'Content', required: true }),
  },
  async run(context) {
    const { sender, recipient, content } = context.propsValue as unknown as { sender: string; recipient: string; content: string }
    return brevoRequest(context.auth as unknown as string, '/transactionalSMS/send', 'POST', {
      sender,
      recipient,
      content,
    })
  },
})

export const brevo = createPiece({
  displayName: 'Brevo',
  description: 'All-in-one marketing platform for email, SMS, and CRM',
  logoUrl: 'https://cdn.activepieces.com/pieces/brevo.png',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Brevo API key',
    required: true,
  }),
  actions: [sendEmailAction, listContactsAction, createContactAction, sendSmsAction],
  triggers: [],
})
