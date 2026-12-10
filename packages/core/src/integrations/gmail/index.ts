import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://gmail.googleapis.com/gmail/v1'
const PEOPLE_BASE_URL = 'https://people.googleapis.com/v1'
const PERSON_FIELDS = 'names,emailAddresses,phoneNumbers,addresses,organizations,biographies,birthdays,urls,photos,memberships,metadata'
const OTHER_CONTACT_FIELDS = 'names,emailAddresses,phoneNumbers,metadata'

type GmailSendAsAlias = {
  sendAsEmail: string
  displayName?: string
  isDefault?: boolean
  isPrimary?: boolean
  verificationStatus?: string
}

type JsonRecord = Record<string, unknown>

type GmailOutgoingAttachment = {
  filename: string
  mimeType: string
  base64Data: string
}

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function gmailRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Gmail API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

async function peopleRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${PEOPLE_BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Google People API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

/** Encode a UTF-8 string as base64url (RFC 4648 Section 5) for the Gmail API `raw` field */
function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * Convert URL-safe base64 (RFC 4648 §5, from Gmail API) to standard base64 (RFC 4648 §4)
 * with proper padding and 76-char line wrapping for MIME Content-Transfer-Encoding.
 */
function urlSafeBase64ToMime(data: string): string {
  let std = data.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/')
  while (std.length % 4 !== 0) std += '='
  return std.match(/.{1,76}/g)?.join('\r\n') ?? std
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function normalizeHeaderValue(name: string, value: string): string {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${name} cannot be empty`)
  if (/[\r\n]/.test(normalized)) throw new Error(`${name} must be a single-line header value`)
  return normalized
}

function optionalHeaderValue(name: string, value: string | undefined): string | undefined {
  return value == null || value === '' ? undefined : normalizeHeaderValue(name, value)
}

function quoteMimeParameter(name: string, value: string): string {
  return normalizeHeaderValue(name, value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function normalizeAttachmentMimeType(value: string): string {
  const mimeType = normalizeHeaderValue('Attachment MIME type', value).split(';', 1)[0].trim().toLowerCase()
  if (!mimeType || !mimeType.includes('/')) throw new Error('Attachment MIME type must be a valid type/subtype value')
  return mimeType
}

const attachmentsProp = Property.Array({
  displayName: 'Attachments',
  description: 'Files to attach. Use uploaded file data, a data URL, valid base64 content, an inline file object, or an HTTP(S) download URL. Do not pass local filesystem paths such as /Users/...; the action cannot read local disk paths.',
  required: false,
  properties: {
    file: Property.File({
      displayName: 'File',
      description: 'Uploaded file data, data URL, valid base64 content, inline file object, or HTTP(S) URL. Local filesystem paths are not supported.',
      required: true,
    }),
    filename: Property.ShortText({
      displayName: 'Filename',
      description: 'Optional filename override, including extension.',
      required: false,
    }),
    mimeType: Property.ShortText({
      displayName: 'MIME Type',
      description: 'Optional MIME type override, for example application/pdf.',
      required: false,
    }),
  },
})

async function resolveGmailAttachments(input: unknown): Promise<GmailOutgoingAttachment[]> {
  if (input == null || input === '') return []
  const items = Array.isArray(input) ? input : [input]
  const attachments: GmailOutgoingAttachment[] = []

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const record = isRecord(item) ? item : undefined
    const fileValue = record && Object.prototype.hasOwnProperty.call(record, 'file') ? record.file : item
    const filenameOverride = typeof record?.filename === 'string'
      ? record.filename
      : typeof record?.name === 'string'
        ? record.name
        : undefined
    const mimeTypeOverride = typeof record?.mimeType === 'string'
      ? record.mimeType
      : typeof record?.contentType === 'string'
        ? record.contentType
        : undefined

    const defaultFilename = filenameOverride || `attachment-${index + 1}`
    const resolved = await resolveFileInput(fileValue, {
      defaultFilename,
      defaultMimeType: mimeTypeOverride || 'application/octet-stream',
    })

    attachments.push({
      filename: quoteMimeParameter('Attachment filename', filenameOverride || resolved.filename || defaultFilename),
      mimeType: normalizeAttachmentMimeType(mimeTypeOverride || resolved.mimeType || 'application/octet-stream'),
      base64Data: resolved.base64,
    })
  }

  return attachments
}

function isUsableSendAsAlias(alias: GmailSendAsAlias): boolean {
  return !alias.verificationStatus || alias.verificationStatus === 'accepted'
}

function formatSendAsLabel(alias: GmailSendAsAlias): string {
  const base = alias.displayName ? `${alias.displayName} <${alias.sendAsEmail}>` : alias.sendAsEmail
  if (alias.isDefault) return `${base} (default)`
  if (alias.isPrimary) return `${base} (primary)`
  return base
}

async function listSendAsAliases(token: string): Promise<GmailSendAsAlias[]> {
  const result = await gmailRequest(token, '/users/me/settings/sendAs') as { sendAs?: GmailSendAsAlias[] }
  return result.sendAs ?? []
}

function normalizeStringList(input: unknown): string[] {
  if (Array.isArray(input)) return input.map(String).map(v => v.trim()).filter(Boolean)
  if (typeof input === 'string') return input.split(/[,\n]/).map(v => v.trim()).filter(Boolean)
  return []
}

function parseOptionalJsonObject(input: unknown, name: string): Record<string, unknown> | undefined {
  if (input == null || input === '') return undefined
  if (typeof input === 'string') {
    const parsed = JSON.parse(input) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    throw new Error(`${name} must be a JSON object`)
  }
  if (typeof input === 'object' && !Array.isArray(input)) return input as Record<string, unknown>
  throw new Error(`${name} must be a JSON object`)
}

function requireConfirm(value: unknown, flagName: string): void {
  if (value !== true) throw new Error(`${flagName}=true is required for this permanent Gmail deletion`)
}

function addOptionalListParams(params: URLSearchParams, name: string, value: unknown): void {
  for (const item of normalizeStringList(value)) params.append(name, item)
}

async function resolveSendAsAddress(token: string, from?: string): Promise<string | undefined> {
  if (!from?.trim()) return undefined
  const requested = normalizeHeaderValue('From', from)
  const aliases = await listSendAsAliases(token)
  const match = aliases.find(alias => alias.sendAsEmail.toLowerCase() === requested.toLowerCase())
  if (!match) {
    throw new Error(`From address '${requested}' is not configured as a Gmail send-as alias for this account`)
  }
  if (!isUsableSendAsAlias(match)) {
    throw new Error(`From address '${requested}' is configured but not verified as a Gmail send-as alias`)
  }
  return match.sendAsEmail
}

/** Build RFC 2822 MIME message and encode as base64url */
function buildMimeMessage(opts: { from?: string; to: string; subject: string; body: string; cc?: string; bcc?: string; replyTo?: string; inReplyTo?: string; references?: string; contentType?: string }): string {
  const lines: string[] = []
  const from = optionalHeaderValue('From', opts.from)
  if (from) lines.push(`From: ${from}`)
  lines.push(`To: ${normalizeHeaderValue('To', opts.to)}`)
  const cc = optionalHeaderValue('Cc', opts.cc)
  if (cc) lines.push(`Cc: ${cc}`)
  const bcc = optionalHeaderValue('Bcc', opts.bcc)
  if (bcc) lines.push(`Bcc: ${bcc}`)
  lines.push(`Subject: ${normalizeHeaderValue('Subject', opts.subject)}`)
  const inReplyTo = optionalHeaderValue('In-Reply-To', opts.inReplyTo)
  if (inReplyTo) lines.push(`In-Reply-To: ${inReplyTo}`)
  const references = optionalHeaderValue('References', opts.references)
  if (references) lines.push(`References: ${references}`)
  const replyTo = optionalHeaderValue('Reply-To', opts.replyTo)
  if (replyTo) lines.push(`Reply-To: ${replyTo}`)
  lines.push(`Content-Type: ${normalizeHeaderValue('Content-Type', opts.contentType || 'text/plain')}; charset=UTF-8`)
  lines.push('MIME-Version: 1.0')
  lines.push('')
  lines.push(opts.body)
  return encodeBase64Url(lines.join('\r\n'))
}

/** Build a multipart/mixed MIME message with attachments and encode as base64url */
function buildMimeMessageWithAttachments(opts: {
  from?: string; to: string; subject: string; body: string; cc?: string; bcc?: string
  contentType?: string; inReplyTo?: string; references?: string
  attachments: GmailOutgoingAttachment[]
}): string {
  const boundary = `weavz_${Date.now()}_${Math.random().toString(36).slice(2)}`
  const lines: string[] = []
  const from = optionalHeaderValue('From', opts.from)
  if (from) lines.push(`From: ${from}`)
  lines.push(`To: ${normalizeHeaderValue('To', opts.to)}`)
  const cc = optionalHeaderValue('Cc', opts.cc)
  if (cc) lines.push(`Cc: ${cc}`)
  const bcc = optionalHeaderValue('Bcc', opts.bcc)
  if (bcc) lines.push(`Bcc: ${bcc}`)
  lines.push(`Subject: ${normalizeHeaderValue('Subject', opts.subject)}`)
  const inReplyTo = optionalHeaderValue('In-Reply-To', opts.inReplyTo)
  if (inReplyTo) lines.push(`In-Reply-To: ${inReplyTo}`)
  const references = optionalHeaderValue('References', opts.references)
  if (references) lines.push(`References: ${references}`)
  lines.push('MIME-Version: 1.0')
  lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`)
  lines.push('')
  // Body part
  lines.push(`--${boundary}`)
  lines.push(`Content-Type: ${normalizeHeaderValue('Content-Type', opts.contentType || 'text/plain')}; charset=UTF-8`)
  lines.push('')
  lines.push(opts.body)
  // Attachment parts
  for (const att of opts.attachments) {
    lines.push(`--${boundary}`)
    lines.push(`Content-Type: ${att.mimeType}; name="${att.filename}"`)
    lines.push(`Content-Disposition: attachment; filename="${att.filename}"`)
    lines.push('Content-Transfer-Encoding: base64')
    lines.push('')
    lines.push(urlSafeBase64ToMime(att.base64Data))
  }
  lines.push(`--${boundary}--`)
  return encodeBase64Url(lines.join('\r\n'))
}

// ── Dropdowns ──

async function labelOptions({ auth }: any) {
  if (!auth?.access_token) {
    return { disabled: true, placeholder: 'Connect a Gmail account first', options: [] }
  }
  const token = (auth as { access_token: string }).access_token
  const result = await gmailRequest(token, '/users/me/labels') as { labels?: { id: string; name: string; type: string }[] }
  const labels = result.labels ?? []
  return {
    disabled: false,
    options: labels
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(l => ({ label: l.name, value: l.id })),
  }
}

async function sendAsOptions({ auth }: any) {
  if (!auth?.access_token) {
    return { disabled: true, placeholder: 'Connect a Gmail account first', options: [] }
  }
  const token = (auth as { access_token: string }).access_token
  const aliases = (await listSendAsAliases(token)).filter(isUsableSendAsAlias)
  if (aliases.length === 0) {
    return { disabled: true, placeholder: 'No verified Gmail send-as addresses found', options: [] }
  }
  return {
    disabled: false,
    options: aliases.map(alias => ({
      label: formatSendAsLabel(alias),
      value: alias.sendAsEmail,
    })),
  }
}

function labelDropdown(displayName = 'Label', required = true, description?: string) {
  return Property.Dropdown({
    displayName,
    description,
    required,
    refreshers: [],
    options: labelOptions,
  } as any) as any
}

function labelsDropdown(displayName = 'Labels', required = false, description?: string) {
  return Property.MultiSelectDropdown({
    displayName,
    description,
    required,
    refreshers: [],
    options: labelOptions,
  } as any) as any
}

function sendAsDropdown() {
  return Property.Dropdown({
    displayName: 'From',
    description: 'Optional verified Gmail send-as address. Leave blank to use Gmail\'s default sender.',
    required: false,
    refreshers: [],
    options: sendAsOptions,
  } as any) as any
}

function normalizeLabelIds(input: unknown): string[] {
  return normalizeStringList(input)
}

function firstLabelId(input: unknown): string | undefined {
  return normalizeLabelIds(input)[0]
}

// ── Actions ──

const listMessagesAction = createAction({
  name: 'list_messages',
  displayName: 'List Messages',
  description: 'List email messages in the mailbox',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Gmail search query (e.g., is:unread, from:user@example.com)', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    labelIds: labelsDropdown('Labels', false, 'Filter by one or more labels.'),
  },
  async run(context) {
    const token = getToken(context)
    const { query, maxResults, pageToken, labelIds } = context.propsValue as unknown as {
      query?: string; maxResults?: number; pageToken?: string; labelIds?: string[] | string
    }
    const params = new URLSearchParams({ maxResults: String(maxResults ?? 20) })
    if (query) params.set('q', query)
    if (pageToken) params.set('pageToken', pageToken)
    for (const labelId of normalizeLabelIds(labelIds)) params.append('labelIds', labelId)
    return gmailRequest(token, `/users/me/messages?${params}`)
  },
})

const getMessageAction = createAction({
  name: 'get_message',
  displayName: 'Get Message',
  description: 'Get a specific email message with full content. Note: attachment data is returned in URL-safe base64 (RFC 4648 §5) — use forward_email to forward with attachments correctly.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'full',
      options: { options: [
        { label: 'Full', value: 'full' },
        { label: 'Metadata', value: 'metadata' },
        { label: 'Minimal', value: 'minimal' },
        { label: 'Raw', value: 'raw' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId, format } = context.propsValue as unknown as { messageId: string; format?: string }
    const params = new URLSearchParams({ format: format || 'full' })
    return gmailRequest(token, `/users/me/messages/${messageId}?${params}`)
  },
})

const sendEmailAction = createAction({
  name: 'send_email',
  displayName: 'Send Email',
  description: 'Send an email message',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', description: 'Recipient email addresses (comma-separated)', required: true }),
    from: sendAsDropdown(),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    cc: Property.ShortText({ displayName: 'CC', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', required: false }),
    isHtml: Property.Checkbox({ displayName: 'Send as HTML', required: false, defaultValue: false }),
    attachments: attachmentsProp,
  },
  async run(context) {
    const token = getToken(context)
    const { to, from, subject, body, cc, bcc, isHtml, attachments: attachmentInputs } = context.propsValue as unknown as {
      to: string; from?: string; subject: string; body: string; cc?: string; bcc?: string; isHtml?: boolean; attachments?: unknown
    }
    const sendAs = await resolveSendAsAddress(token, from)
    const attachments = await resolveGmailAttachments(attachmentInputs)
    const message = {
      from: sendAs,
      to,
      subject,
      body,
      cc,
      bcc,
      contentType: isHtml ? 'text/html' : 'text/plain',
    }
    const raw = attachments.length > 0
      ? buildMimeMessageWithAttachments({ ...message, attachments })
      : buildMimeMessage(message)
    return gmailRequest(token, '/users/me/messages/send', 'POST', { raw })
  },
})

const replyToEmailAction = createAction({
  name: 'reply_to_email',
  displayName: 'Reply to Email',
  description: 'Send a reply to an existing email thread',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', description: 'The message to reply to', required: true }),
    from: sendAsDropdown(),
    body: Property.LongText({ displayName: 'Reply Body', required: true }),
    isHtml: Property.Checkbox({ displayName: 'Send as HTML', required: false, defaultValue: false }),
    attachments: attachmentsProp,
  },
  async run(context) {
    const token = getToken(context)
    const { messageId, from: fromAddress, body, isHtml, attachments: attachmentInputs } = context.propsValue as unknown as {
      messageId: string; from?: string; body: string; isHtml?: boolean; attachments?: unknown
    }
    // Get the original message to extract threading headers
    const original = await gmailRequest(token, `/users/me/messages/${messageId}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Message-Id&metadataHeaders=References&metadataHeaders=In-Reply-To`) as {
      threadId: string; payload?: { headers?: { name: string; value: string }[] }
    }
    const headers = original.payload?.headers ?? []
    const getHeader = (name: string) => headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || ''
    const subject = getHeader('Subject')
    const from = getHeader('From')
    const msgId = getHeader('Message-Id')
    const existingReferences = getHeader('References')
    const sendAs = await resolveSendAsAddress(token, fromAddress)
    const references = existingReferences && msgId ? `${existingReferences} ${msgId}` : msgId || existingReferences
    const attachments = await resolveGmailAttachments(attachmentInputs)

    const message = {
      from: sendAs,
      to: from,
      subject: subject.startsWith('Re:') ? subject : `Re: ${subject}`,
      body,
      inReplyTo: msgId,
      references,
      contentType: isHtml ? 'text/html' : 'text/plain',
    }
    const raw = attachments.length > 0
      ? buildMimeMessageWithAttachments({ ...message, attachments })
      : buildMimeMessage(message)
    return gmailRequest(token, '/users/me/messages/send', 'POST', { raw, threadId: original.threadId })
  },
})

const forwardEmailAction = createAction({
  name: 'forward_email',
  displayName: 'Forward Email',
  description: 'Forward an email to another recipient, preserving all attachments. Handles base64 encoding conversion automatically so attachments are never corrupted.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', description: 'The ID of the email to forward', required: true }),
    from: sendAsDropdown(),
    to: Property.ShortText({ displayName: 'To', description: 'Recipient email addresses (comma-separated)', required: true }),
    cc: Property.ShortText({ displayName: 'CC', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', required: false }),
    additionalMessage: Property.LongText({ displayName: 'Additional Message', description: 'Optional text to prepend above the forwarded content', required: false }),
    isHtml: Property.Checkbox({ displayName: 'Send as HTML', required: false, defaultValue: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId, from: fromAddress, to, cc, bcc, additionalMessage, isHtml } = context.propsValue as unknown as {
      messageId: string; from?: string; to: string; cc?: string; bcc?: string; additionalMessage?: string; isHtml?: boolean
    }
    const sendAs = await resolveSendAsAddress(token, fromAddress)
    // Get the original message with full payload
    const original = await gmailRequest(token, `/users/me/messages/${messageId}?format=full`) as {
      threadId: string
      payload?: {
        headers?: { name: string; value: string }[]
        mimeType?: string
        body?: { data?: string; size?: number }
        parts?: { filename?: string; mimeType?: string; body?: { data?: string; size?: number; attachmentId?: string } }[]
      }
    }
    const headers = original.payload?.headers ?? []
    const getHeader = (name: string) => headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || ''
    const subject = getHeader('Subject')
    const from = getHeader('From')
    const date = getHeader('Date')

    // Extract body text from payload
    let bodyText = ''
    const parts = original.payload?.parts ?? []
    if (parts.length > 0) {
      const textPart = parts.find(p => p.mimeType === (isHtml ? 'text/html' : 'text/plain')) || parts.find(p => p.mimeType?.startsWith('text/'))
      if (textPart?.body?.data) {
        // Decode URL-safe base64 body
        const std = textPart.body.data.replace(/-/g, '+').replace(/_/g, '/')
        bodyText = atob(std)
      }
    } else if (original.payload?.body?.data) {
      const std = original.payload.body.data.replace(/-/g, '+').replace(/_/g, '/')
      bodyText = atob(std)
    }

    // Build forwarded body
    const separator = isHtml
      ? `<br><br>---------- Forwarded message ----------<br>From: ${from}<br>Date: ${date}<br>Subject: ${subject}<br><br>`
      : `\n\n---------- Forwarded message ----------\nFrom: ${from}\nDate: ${date}\nSubject: ${subject}\n\n`
    const fullBody = (additionalMessage ? additionalMessage + separator : separator) + bodyText

    // Collect attachments — fetch data for each via the attachments API
    const attachments: { filename: string; mimeType: string; base64Data: string }[] = []
    for (const part of parts) {
      if (part.filename && part.body?.attachmentId) {
        const attData = await gmailRequest(token, `/users/me/messages/${messageId}/attachments/${part.body.attachmentId}`) as { data: string }
        attachments.push({
          filename: part.filename,
          mimeType: part.mimeType || 'application/octet-stream',
          base64Data: attData.data, // URL-safe base64 — converted inside buildMimeMessageWithAttachments
        })
      }
    }

    // Build and send
    const fwdSubject = subject.startsWith('Fwd:') ? subject : `Fwd: ${subject}`
    let raw: string
    if (attachments.length > 0) {
      raw = buildMimeMessageWithAttachments({
        from: sendAs,
        to, cc, bcc, subject: fwdSubject, body: fullBody,
        contentType: isHtml ? 'text/html' : 'text/plain',
        attachments,
      })
    } else {
      raw = buildMimeMessage({
        from: sendAs,
        to, cc, bcc, subject: fwdSubject, body: fullBody,
        contentType: isHtml ? 'text/html' : 'text/plain',
      })
    }
    return gmailRequest(token, '/users/me/messages/send', 'POST', { raw })
  },
})

const modifyLabelsAction = createAction({
  name: 'modify_labels',
  displayName: 'Modify Labels',
  description: 'Add and/or remove Gmail labels from one email message in a single call.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    addLabelIds: labelsDropdown('Labels to Add', false),
    removeLabelIds: labelsDropdown('Labels to Remove', false),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId, addLabelIds, removeLabelIds } = context.propsValue as unknown as {
      messageId: string; addLabelIds?: string[] | string; removeLabelIds?: string[] | string
    }
    const addIds = normalizeLabelIds(addLabelIds)
    const removeIds = normalizeLabelIds(removeLabelIds)
    if (addIds.length === 0 && removeIds.length === 0) throw new Error('Select at least one label to add or remove')
    return gmailRequest(token, `/users/me/messages/${messageId}/modify`, 'POST', {
      addLabelIds: addIds,
      removeLabelIds: removeIds,
    })
  },
})

const batchModifyMessagesAction = createAction({
  name: 'batch_modify_messages',
  displayName: 'Batch Modify Messages',
  description: 'Add and/or remove labels from multiple Gmail messages in one efficient API call.',
  requireAuth: true,
  props: {
    messageIds: Property.Array({ displayName: 'Message IDs', description: 'Gmail message IDs to modify.', required: true }),
    addLabelIds: labelsDropdown('Labels to Add', false),
    removeLabelIds: labelsDropdown('Labels to Remove', false),
  },
  async run(context) {
    const token = getToken(context)
    const { messageIds, addLabelIds, removeLabelIds } = context.propsValue as unknown as {
      messageIds?: string[] | string; addLabelIds?: string[] | string; removeLabelIds?: string[] | string
    }
    const ids = normalizeStringList(messageIds)
    const addIds = normalizeLabelIds(addLabelIds)
    const removeIds = normalizeLabelIds(removeLabelIds)
    if (ids.length === 0) throw new Error('Provide at least one message ID')
    if (addIds.length === 0 && removeIds.length === 0) throw new Error('Select at least one label to add or remove')
    return gmailRequest(token, '/users/me/messages/batchModify', 'POST', {
      ids,
      addLabelIds: addIds,
      removeLabelIds: removeIds,
    })
  },
})

const batchDeleteMessagesAction = createAction({
  name: 'batch_delete_messages',
  displayName: 'Batch Delete Messages',
  description: 'Permanently delete multiple Gmail messages. This bypasses Trash and cannot be undone.',
  requireAuth: true,
  props: {
    messageIds: Property.Array({ displayName: 'Message IDs', required: true }),
    confirmPermanentDelete: Property.Checkbox({
      displayName: 'Confirm Permanent Delete',
      description: 'Required. Permanently deletes these messages without moving them to Trash.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { messageIds, confirmPermanentDelete } = context.propsValue as unknown as {
      messageIds?: string[] | string; confirmPermanentDelete?: boolean
    }
    requireConfirm(confirmPermanentDelete, 'confirmPermanentDelete')
    const ids = normalizeStringList(messageIds)
    if (ids.length === 0) throw new Error('Provide at least one message ID')
    return gmailRequest(token, '/users/me/messages/batchDelete', 'POST', { ids })
  },
})

const trashMessageAction = createAction({
  name: 'trash_message',
  displayName: 'Trash Message',
  description: 'Move an email message to Gmail Trash.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return gmailRequest(token, `/users/me/messages/${messageId}/trash`, 'POST')
  },
})

const untrashMessageAction = createAction({
  name: 'untrash_message',
  displayName: 'Untrash Message',
  description: 'Restore an email message from Gmail Trash.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId } = context.propsValue as unknown as { messageId: string }
    return gmailRequest(token, `/users/me/messages/${messageId}/untrash`, 'POST')
  },
})

const deleteMessageAction = createAction({
  name: 'delete_message',
  displayName: 'Delete Message',
  description: 'Permanently delete a Gmail message. This bypasses Trash and cannot be undone.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    confirmPermanentDelete: Property.Checkbox({
      displayName: 'Confirm Permanent Delete',
      description: 'Required. Permanently deletes this message without moving it to Trash.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId, confirmPermanentDelete } = context.propsValue as unknown as {
      messageId: string; confirmPermanentDelete?: boolean
    }
    requireConfirm(confirmPermanentDelete, 'confirmPermanentDelete')
    return gmailRequest(token, `/users/me/messages/${messageId}`, 'DELETE')
  },
})

const getAttachmentAction = createAction({
  name: 'get_attachment',
  displayName: 'Get Attachment',
  description: 'Retrieve a Gmail attachment by message ID and attachment ID.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    attachmentId: Property.ShortText({ displayName: 'Attachment ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId, attachmentId } = context.propsValue as unknown as { messageId: string; attachmentId: string }
    return gmailRequest(token, `/users/me/messages/${messageId}/attachments/${attachmentId}`)
  },
})

const listThreadsAction = createAction({
  name: 'list_threads',
  displayName: 'List Threads',
  description: 'List Gmail conversation threads with optional search and label filtering.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', description: 'Gmail search query.', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    labelIds: labelsDropdown('Labels', false, 'Filter by one or more labels.'),
  },
  async run(context) {
    const token = getToken(context)
    const { query, maxResults, pageToken, labelIds } = context.propsValue as unknown as {
      query?: string; maxResults?: number; pageToken?: string; labelIds?: string[] | string
    }
    const params = new URLSearchParams({ maxResults: String(maxResults ?? 20) })
    if (query) params.set('q', query)
    if (pageToken) params.set('pageToken', pageToken)
    addOptionalListParams(params, 'labelIds', labelIds)
    return gmailRequest(token, `/users/me/threads?${params}`)
  },
})

const getThreadAction = createAction({
  name: 'get_thread',
  displayName: 'Get Thread',
  description: 'Get a Gmail thread and its messages.',
  requireAuth: true,
  props: {
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'full',
      options: { options: [
        { label: 'Full', value: 'full' },
        { label: 'Metadata', value: 'metadata' },
        { label: 'Minimal', value: 'minimal' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { threadId, format } = context.propsValue as unknown as { threadId: string; format?: string }
    const params = new URLSearchParams({ format: format || 'full' })
    return gmailRequest(token, `/users/me/threads/${threadId}?${params}`)
  },
})

const modifyThreadLabelsAction = createAction({
  name: 'modify_thread_labels',
  displayName: 'Modify Thread Labels',
  description: 'Add and/or remove labels from all messages in a Gmail thread.',
  requireAuth: true,
  props: {
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
    addLabelIds: labelsDropdown('Labels to Add', false),
    removeLabelIds: labelsDropdown('Labels to Remove', false),
  },
  async run(context) {
    const token = getToken(context)
    const { threadId, addLabelIds, removeLabelIds } = context.propsValue as unknown as {
      threadId: string; addLabelIds?: string[] | string; removeLabelIds?: string[] | string
    }
    const addIds = normalizeLabelIds(addLabelIds)
    const removeIds = normalizeLabelIds(removeLabelIds)
    if (addIds.length === 0 && removeIds.length === 0) throw new Error('Select at least one label to add or remove')
    return gmailRequest(token, `/users/me/threads/${threadId}/modify`, 'POST', {
      addLabelIds: addIds,
      removeLabelIds: removeIds,
    })
  },
})

const trashThreadAction = createAction({
  name: 'trash_thread',
  displayName: 'Trash Thread',
  description: 'Move a Gmail thread to Trash.',
  requireAuth: true,
  props: {
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { threadId } = context.propsValue as unknown as { threadId: string }
    return gmailRequest(token, `/users/me/threads/${threadId}/trash`, 'POST')
  },
})

const untrashThreadAction = createAction({
  name: 'untrash_thread',
  displayName: 'Untrash Thread',
  description: 'Restore a Gmail thread from Trash.',
  requireAuth: true,
  props: {
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { threadId } = context.propsValue as unknown as { threadId: string }
    return gmailRequest(token, `/users/me/threads/${threadId}/untrash`, 'POST')
  },
})

const deleteThreadAction = createAction({
  name: 'delete_thread',
  displayName: 'Delete Thread',
  description: 'Permanently delete a Gmail thread and all its messages. This cannot be undone.',
  requireAuth: true,
  props: {
    threadId: Property.ShortText({ displayName: 'Thread ID', required: true }),
    confirmPermanentDelete: Property.Checkbox({
      displayName: 'Confirm Permanent Delete',
      description: 'Required. Permanently deletes this thread without moving it to Trash.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { threadId, confirmPermanentDelete } = context.propsValue as unknown as {
      threadId: string; confirmPermanentDelete?: boolean
    }
    requireConfirm(confirmPermanentDelete, 'confirmPermanentDelete')
    return gmailRequest(token, `/users/me/threads/${threadId}`, 'DELETE')
  },
})

const addLabelAction = createAction({
  name: 'add_label',
  displayName: 'Add Label',
  description: 'Add a label to an email message. Select from available labels in the dropdown.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    labelIds: labelsDropdown('Labels to Add', true),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId, labelIds } = context.propsValue as unknown as { messageId: string; labelIds?: string[] | string }
    const ids = normalizeLabelIds(labelIds)
    if (ids.length === 0) throw new Error('Select at least one label')
    return gmailRequest(token, `/users/me/messages/${messageId}/modify`, 'POST', {
      addLabelIds: ids,
    })
  },
})

const removeLabelAction = createAction({
  name: 'remove_label',
  displayName: 'Remove Label',
  description: 'Remove a label from an email message. Select from available labels in the dropdown.',
  requireAuth: true,
  props: {
    messageId: Property.ShortText({ displayName: 'Message ID', required: true }),
    labelIds: labelsDropdown('Labels to Remove', true),
  },
  async run(context) {
    const token = getToken(context)
    const { messageId, labelIds } = context.propsValue as unknown as { messageId: string; labelIds?: string[] | string }
    const ids = normalizeLabelIds(labelIds)
    if (ids.length === 0) throw new Error('Select at least one label')
    return gmailRequest(token, `/users/me/messages/${messageId}/modify`, 'POST', {
      removeLabelIds: ids,
    })
  },
})

const listLabelsAction = createAction({
  name: 'list_labels',
  displayName: 'List Labels',
  description: 'List all labels in the Gmail account',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = getToken(context)
    return gmailRequest(token, '/users/me/labels')
  },
})

const createLabelAction = createAction({
  name: 'create_label',
  displayName: 'Create Label',
  description: 'Create a new Gmail label.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    labelListVisibility: Property.StaticDropdown({
      displayName: 'Label List Visibility',
      required: false,
      options: { options: [
        { label: 'Show', value: 'labelShow' },
        { label: 'Show if unread', value: 'labelShowIfUnread' },
        { label: 'Hide', value: 'labelHide' },
      ] },
    }),
    messageListVisibility: Property.StaticDropdown({
      displayName: 'Message List Visibility',
      required: false,
      options: { options: [
        { label: 'Show', value: 'show' },
        { label: 'Hide', value: 'hide' },
      ] },
    }),
    textColor: Property.ShortText({ displayName: 'Text Color', description: 'Optional hex color such as #ffffff.', required: false }),
    backgroundColor: Property.ShortText({ displayName: 'Background Color', description: 'Optional hex color such as #4285f4.', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { name, labelListVisibility, messageListVisibility, textColor, backgroundColor } = context.propsValue as unknown as {
      name: string; labelListVisibility?: string; messageListVisibility?: string; textColor?: string; backgroundColor?: string
    }
    const body: Record<string, unknown> = { name }
    if (labelListVisibility) body.labelListVisibility = labelListVisibility
    if (messageListVisibility) body.messageListVisibility = messageListVisibility
    if (textColor || backgroundColor) body.color = { textColor, backgroundColor }
    return gmailRequest(token, '/users/me/labels', 'POST', body)
  },
})

const getLabelAction = createAction({
  name: 'get_label',
  displayName: 'Get Label',
  description: 'Get details for a Gmail label.',
  requireAuth: true,
  props: {
    labelId: labelDropdown('Label', true),
  },
  async run(context) {
    const token = getToken(context)
    const { labelId } = context.propsValue as unknown as { labelId?: string | string[] }
    const id = firstLabelId(labelId)
    if (!id) throw new Error('Select a label')
    return gmailRequest(token, `/users/me/labels/${id}`)
  },
})

const patchLabelAction = createAction({
  name: 'patch_label',
  displayName: 'Patch Label',
  description: 'Patch selected properties of a user-created Gmail label.',
  requireAuth: true,
  props: {
    labelId: labelDropdown('Label', true),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    labelListVisibility: Property.StaticDropdown({
      displayName: 'Label List Visibility',
      required: false,
      options: { options: [
        { label: 'Show', value: 'labelShow' },
        { label: 'Show if unread', value: 'labelShowIfUnread' },
        { label: 'Hide', value: 'labelHide' },
      ] },
    }),
    messageListVisibility: Property.StaticDropdown({
      displayName: 'Message List Visibility',
      required: false,
      options: { options: [
        { label: 'Show', value: 'show' },
        { label: 'Hide', value: 'hide' },
      ] },
    }),
    textColor: Property.ShortText({ displayName: 'Text Color', description: 'Optional hex color such as #ffffff.', required: false }),
    backgroundColor: Property.ShortText({ displayName: 'Background Color', description: 'Optional hex color such as #4285f4.', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { labelId, name, labelListVisibility, messageListVisibility, textColor, backgroundColor } = context.propsValue as unknown as {
      labelId?: string | string[]; name?: string; labelListVisibility?: string; messageListVisibility?: string; textColor?: string; backgroundColor?: string
    }
    const id = firstLabelId(labelId)
    if (!id) throw new Error('Select a label')
    const body: Record<string, unknown> = {}
    if (name) body.name = name
    if (labelListVisibility) body.labelListVisibility = labelListVisibility
    if (messageListVisibility) body.messageListVisibility = messageListVisibility
    if (textColor || backgroundColor) body.color = { textColor, backgroundColor }
    if (Object.keys(body).length === 0) throw new Error('Provide at least one label field to update')
    return gmailRequest(token, `/users/me/labels/${id}`, 'PATCH', body)
  },
})

const updateLabelAction = createAction({
  name: 'update_label',
  displayName: 'Update Label',
  description: 'Update a Gmail label resource.',
  requireAuth: true,
  props: {
    labelId: labelDropdown('Label', true),
    body: Property.Json({ displayName: 'Label Body', description: 'Gmail label resource fields to send with PUT.', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { labelId, body } = context.propsValue as unknown as { labelId?: string | string[]; body?: unknown }
    const id = firstLabelId(labelId)
    if (!id) throw new Error('Select a label')
    const parsed = parseOptionalJsonObject(body, 'Label Body')
    if (!parsed) throw new Error('Provide a label body')
    return gmailRequest(token, `/users/me/labels/${id}`, 'PUT', parsed)
  },
})

const deleteLabelAction = createAction({
  name: 'delete_label',
  displayName: 'Delete Label',
  description: 'Permanently delete a user-created Gmail label from the account.',
  requireAuth: true,
  props: {
    labelId: labelDropdown('Label', true),
    confirmPermanentDelete: Property.Checkbox({
      displayName: 'Confirm Permanent Delete',
      description: 'Required. Permanently deletes this label from the account.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { labelId, confirmPermanentDelete } = context.propsValue as unknown as {
      labelId?: string | string[]; confirmPermanentDelete?: boolean
    }
    requireConfirm(confirmPermanentDelete, 'confirmPermanentDelete')
    const id = firstLabelId(labelId)
    if (!id) throw new Error('Select a label')
    return gmailRequest(token, `/users/me/labels/${id}`, 'DELETE')
  },
})

const createDraftAction = createAction({
  name: 'create_draft',
  displayName: 'Create Draft',
  description: 'Create a Gmail email draft.',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', description: 'Recipient email addresses (comma-separated)', required: true }),
    from: sendAsDropdown(),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    cc: Property.ShortText({ displayName: 'CC', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', required: false }),
    isHtml: Property.Checkbox({ displayName: 'Send as HTML', required: false, defaultValue: false }),
    attachments: attachmentsProp,
  },
  async run(context) {
    const token = getToken(context)
    const { to, from, subject, body, cc, bcc, isHtml, attachments: attachmentInputs } = context.propsValue as unknown as {
      to: string; from?: string; subject: string; body: string; cc?: string; bcc?: string; isHtml?: boolean; attachments?: unknown
    }
    const sendAs = await resolveSendAsAddress(token, from)
    const attachments = await resolveGmailAttachments(attachmentInputs)
    const message = {
      from: sendAs,
      to,
      subject,
      body,
      cc,
      bcc,
      contentType: isHtml ? 'text/html' : 'text/plain',
    }
    const raw = attachments.length > 0
      ? buildMimeMessageWithAttachments({ ...message, attachments })
      : buildMimeMessage(message)
    return gmailRequest(token, '/users/me/drafts', 'POST', { message: { raw } })
  },
})

const listDraftsAction = createAction({
  name: 'list_drafts',
  displayName: 'List Drafts',
  description: 'List Gmail drafts in the mailbox.',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 20 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { maxResults, pageToken } = context.propsValue as unknown as { maxResults?: number; pageToken?: string }
    const params = new URLSearchParams({ maxResults: String(maxResults ?? 20) })
    if (pageToken) params.set('pageToken', pageToken)
    return gmailRequest(token, `/users/me/drafts?${params}`)
  },
})

const getDraftAction = createAction({
  name: 'get_draft',
  displayName: 'Get Draft',
  description: 'Get a Gmail draft by ID.',
  requireAuth: true,
  props: {
    draftId: Property.ShortText({ displayName: 'Draft ID', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      defaultValue: 'full',
      options: { options: [
        { label: 'Full', value: 'full' },
        { label: 'Metadata', value: 'metadata' },
        { label: 'Minimal', value: 'minimal' },
        { label: 'Raw', value: 'raw' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { draftId, format } = context.propsValue as unknown as { draftId: string; format?: string }
    const params = new URLSearchParams({ format: format || 'full' })
    return gmailRequest(token, `/users/me/drafts/${draftId}?${params}`)
  },
})

const updateDraftAction = createAction({
  name: 'update_draft',
  displayName: 'Update Draft',
  description: 'Replace an existing Gmail draft with new message content.',
  requireAuth: true,
  props: {
    draftId: Property.ShortText({ displayName: 'Draft ID', required: true }),
    to: Property.ShortText({ displayName: 'To', description: 'Recipient email addresses (comma-separated)', required: true }),
    from: sendAsDropdown(),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    body: Property.LongText({ displayName: 'Body', required: true }),
    cc: Property.ShortText({ displayName: 'CC', required: false }),
    bcc: Property.ShortText({ displayName: 'BCC', required: false }),
    isHtml: Property.Checkbox({ displayName: 'Send as HTML', required: false, defaultValue: false }),
    attachments: attachmentsProp,
  },
  async run(context) {
    const token = getToken(context)
    const { draftId, to, from, subject, body, cc, bcc, isHtml, attachments: attachmentInputs } = context.propsValue as unknown as {
      draftId: string; to: string; from?: string; subject: string; body: string; cc?: string; bcc?: string; isHtml?: boolean; attachments?: unknown
    }
    const sendAs = await resolveSendAsAddress(token, from)
    const attachments = await resolveGmailAttachments(attachmentInputs)
    const message = {
      from: sendAs,
      to,
      subject,
      body,
      cc,
      bcc,
      contentType: isHtml ? 'text/html' : 'text/plain',
    }
    const raw = attachments.length > 0
      ? buildMimeMessageWithAttachments({ ...message, attachments })
      : buildMimeMessage(message)
    return gmailRequest(token, `/users/me/drafts/${draftId}`, 'PUT', { id: draftId, message: { raw } })
  },
})

const sendDraftAction = createAction({
  name: 'send_draft',
  displayName: 'Send Draft',
  description: 'Send an existing Gmail draft as-is.',
  requireAuth: true,
  props: {
    draftId: Property.ShortText({ displayName: 'Draft ID', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { draftId } = context.propsValue as unknown as { draftId: string }
    return gmailRequest(token, '/users/me/drafts/send', 'POST', { id: draftId })
  },
})

const deleteDraftAction = createAction({
  name: 'delete_draft',
  displayName: 'Delete Draft',
  description: 'Permanently delete a Gmail draft.',
  requireAuth: true,
  props: {
    draftId: Property.ShortText({ displayName: 'Draft ID', required: true }),
    confirmPermanentDelete: Property.Checkbox({
      displayName: 'Confirm Permanent Delete',
      description: 'Required. Permanently deletes this draft.',
      required: true,
      defaultValue: false,
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { draftId, confirmPermanentDelete } = context.propsValue as unknown as {
      draftId: string; confirmPermanentDelete?: boolean
    }
    requireConfirm(confirmPermanentDelete, 'confirmPermanentDelete')
    return gmailRequest(token, `/users/me/drafts/${draftId}`, 'DELETE')
  },
})

const getProfileAction = createAction({
  name: 'get_profile',
  displayName: 'Get Profile',
  description: 'Get Gmail profile information for the authenticated user.',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = getToken(context)
    return gmailRequest(token, '/users/me/profile')
  },
})

const listHistoryAction = createAction({
  name: 'list_history',
  displayName: 'List History',
  description: 'List Gmail mailbox change history since a known start history ID.',
  requireAuth: true,
  props: {
    startHistoryId: Property.ShortText({ displayName: 'Start History ID', required: true }),
    historyTypes: Property.Array({ displayName: 'History Types', description: 'Examples: messageAdded, messageDeleted, labelAdded, labelRemoved.', required: false }),
    labelId: labelDropdown('Label', false, 'Optional label to filter history.'),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { startHistoryId, historyTypes, labelId, pageToken, maxResults } = context.propsValue as unknown as {
      startHistoryId: string; historyTypes?: string[] | string; labelId?: string | string[]; pageToken?: string; maxResults?: number
    }
    const params = new URLSearchParams({ startHistoryId })
    addOptionalListParams(params, 'historyTypes', historyTypes)
    const effectiveLabelId = firstLabelId(labelId)
    if (effectiveLabelId) params.set('labelId', effectiveLabelId)
    if (pageToken) params.set('pageToken', pageToken)
    if (maxResults != null) params.set('maxResults', String(maxResults))
    return gmailRequest(token, `/users/me/history?${params}`)
  },
})

const listSendAsAliasesAction = createAction({
  name: 'list_send_as_aliases',
  displayName: 'List Send-As Aliases',
  description: 'List Gmail send-as aliases for this account.',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = getToken(context)
    return gmailRequest(token, '/users/me/settings/sendAs')
  },
})

const getSendAsAliasAction = createAction({
  name: 'get_send_as_alias',
  displayName: 'Get Send-As Alias',
  description: 'Get a specific Gmail send-as alias configuration.',
  requireAuth: true,
  props: {
    sendAsEmail: Property.ShortText({ displayName: 'Send-As Email', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { sendAsEmail } = context.propsValue as unknown as { sendAsEmail: string }
    return gmailRequest(token, `/users/me/settings/sendAs/${encodeURIComponent(sendAsEmail)}`)
  },
})

const getContactsAction = createAction({
  name: 'get_contacts',
  displayName: 'Get Contacts',
  description: 'List Google contacts for the same authenticated Google account using the People API.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    personFields: Property.ShortText({ displayName: 'Person Fields', description: 'Comma-separated People API fields to return.', required: false, defaultValue: PERSON_FIELDS }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'LAST_MODIFIED_DESCENDING',
      options: { options: [
        { label: 'Last Modified (Descending)', value: 'LAST_MODIFIED_DESCENDING' },
        { label: 'Last Modified (Ascending)', value: 'LAST_MODIFIED_ASCENDING' },
        { label: 'First Name (Ascending)', value: 'FIRST_NAME_ASCENDING' },
        { label: 'Last Name (Ascending)', value: 'LAST_NAME_ASCENDING' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { pageSize, pageToken, personFields, sortOrder } = context.propsValue as unknown as {
      pageSize?: number; pageToken?: string; personFields?: string; sortOrder?: string
    }
    const params = new URLSearchParams({
      personFields: personFields || PERSON_FIELDS,
      pageSize: String(pageSize ?? 100),
      sortOrder: sortOrder || 'LAST_MODIFIED_DESCENDING',
    })
    if (pageToken) params.set('pageToken', pageToken)
    return peopleRequest(token, `/people/me/connections?${params}`)
  },
})

const getPeopleAction = createAction({
  name: 'get_people',
  displayName: 'Get People',
  description: 'Get one People API person resource, or list Other Contacts for this Google account.',
  requireAuth: true,
  props: {
    resourceName: Property.ShortText({ displayName: 'Resource Name', description: 'Examples: people/me or people/c1234567890.', required: false, defaultValue: 'people/me' }),
    otherContacts: Property.Checkbox({ displayName: 'Other Contacts', description: 'List Other Contacts instead of fetching one person resource.', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    personFields: Property.ShortText({ displayName: 'Person Fields', description: 'Comma-separated People API fields to return.', required: false, defaultValue: PERSON_FIELDS }),
  },
  async run(context) {
    const token = getToken(context)
    const { resourceName, otherContacts, pageSize, pageToken, personFields } = context.propsValue as unknown as {
      resourceName?: string; otherContacts?: boolean; pageSize?: number; pageToken?: string; personFields?: string
    }
    if (otherContacts) {
      const readMask = !personFields || personFields === PERSON_FIELDS ? OTHER_CONTACT_FIELDS : personFields
      const params = new URLSearchParams({
        readMask,
        pageSize: String(pageSize ?? 100),
      })
      if (pageToken) params.set('pageToken', pageToken)
      return peopleRequest(token, `/otherContacts?${params}`)
    }
    const params = new URLSearchParams({ personFields: personFields || PERSON_FIELDS })
    return peopleRequest(token, `/${resourceName || 'people/me'}?${params}`)
  },
})

const searchPeopleAction = createAction({
  name: 'search_people',
  displayName: 'Search People',
  description: 'Search Google contacts by name, nickname, email, phone, or organization using the People API.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    personFields: Property.ShortText({ displayName: 'Person Fields', description: 'Comma-separated People API fields to return.', required: false, defaultValue: PERSON_FIELDS }),
  },
  async run(context) {
    const token = getToken(context)
    const { query, pageSize, personFields } = context.propsValue as unknown as { query: string; pageSize?: number; personFields?: string }
    const readMask = personFields || PERSON_FIELDS
    const warmupParams = new URLSearchParams({ query: '', readMask, pageSize: '1' })
    await peopleRequest(token, `/people:searchContacts?${warmupParams}`)
    const params = new URLSearchParams({
      query,
      readMask,
      pageSize: String(pageSize ?? 10),
    })
    return peopleRequest(token, `/people:searchContacts?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Gmail API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const newEmailTrigger = createTrigger({
  name: 'new_email',
  displayName: 'New Email',
  description: 'Triggers when a new email is received',
  props: {
    query: Property.ShortText({ displayName: 'Filter Query', description: 'Optional Gmail search filter (e.g., from:boss@example.com)', required: false }),
    labelId: { ...labelDropdown('Label', false, 'Watch one label. Leave blank to watch all mail.'), defaultValue: 'INBOX' } as any,
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'msg123', threadId: 'thread123', historyId: '12345' },
  async onEnable(context) {
    const token = getToken(context)
    // Get current history ID
    const profile = await gmailRequest(token, '/users/me/profile') as { historyId: string }
    await context.store.put('lastHistoryId', profile.historyId)
  },
  async onDisable(_context) {},
  async run(context) {
    const token = getToken(context)
    const { query, labelId } = context.propsValue as unknown as { query?: string; labelId?: string | string[] }
    const effectiveLabelId = firstLabelId(labelId)
    const lastHistoryId = (await context.store.get('lastHistoryId') as string) || '0'

    try {
      // Use history API for incremental sync
      const params = new URLSearchParams({
        startHistoryId: lastHistoryId,
        historyTypes: 'messageAdded',
      })
      if (effectiveLabelId) params.set('labelId', effectiveLabelId)
      const historyResult = await gmailRequest(token, `/users/me/history?${params}`) as {
        history?: { messagesAdded?: { message: { id: string; threadId: string } }[] }[]
        historyId: string
      }
      await context.store.put('lastHistoryId', historyResult.historyId)
      const newMessages: { id: string; threadId: string }[] = []
      for (const h of historyResult.history ?? []) {
        for (const added of h.messagesAdded ?? []) {
          newMessages.push(added.message)
        }
      }
      // If query is set, we need to filter further
      if (query && newMessages.length > 0) {
        const filtered: { id: string; threadId: string }[] = []
        const searchResult = await gmailRequest(token, `/users/me/messages?q=${encodeURIComponent(query)}&maxResults=100`) as { messages?: { id: string }[] }
        const searchIds = new Set((searchResult.messages ?? []).map(m => m.id))
        for (const msg of newMessages) {
          if (searchIds.has(msg.id)) filtered.push(msg)
        }
        return filtered
      }
      return newMessages
    } catch {
      // History ID expired — fallback to listing recent messages
      const params = new URLSearchParams({ maxResults: '10' })
      if (query) params.set('q', query)
      if (effectiveLabelId) params.append('labelIds', effectiveLabelId)
      const result = await gmailRequest(token, `/users/me/messages?${params}`) as { messages?: { id: string; threadId: string }[] }
      // Update history ID from profile
      const profile = await gmailRequest(token, '/users/me/profile') as { historyId: string }
      await context.store.put('lastHistoryId', profile.historyId)
      return result.messages ?? []
    }
  },
})

const emailLabeledTrigger = createTrigger({
  name: 'email_labeled',
  displayName: 'Email Labeled',
  description: 'Triggers when a label is added to an email',
  props: {
    labelId: labelDropdown('Label', true, 'Select the label to watch.'),
  },
  type: TriggerStrategy.POLLING,
  sampleData: { id: 'msg123', threadId: 'thread123', labelIds: ['INBOX', 'Label_1'] },
  async onEnable(context) {
    const token = getToken(context)
    const profile = await gmailRequest(token, '/users/me/profile') as { historyId: string }
    await context.store.put('lastHistoryId', profile.historyId)
  },
  async onDisable(_context) {},
  async run(context) {
    const token = getToken(context)
    const { labelId } = context.propsValue as unknown as { labelId?: string | string[] }
    const effectiveLabelId = firstLabelId(labelId)
    if (!effectiveLabelId) throw new Error('Select a label to watch')
    const lastHistoryId = (await context.store.get('lastHistoryId') as string) || '0'

    try {
      const params = new URLSearchParams({
        startHistoryId: lastHistoryId,
        historyTypes: 'labelAdded',
        labelId: effectiveLabelId,
      })
      const historyResult = await gmailRequest(token, `/users/me/history?${params}`) as {
        history?: { labelsAdded?: { message: { id: string; threadId: string; labelIds?: string[] }; labelIds: string[] }[] }[]
        historyId: string
      }
      await context.store.put('lastHistoryId', historyResult.historyId)
      const messages: { id: string; threadId: string; labelIds?: string[] }[] = []
      for (const h of historyResult.history ?? []) {
        for (const added of h.labelsAdded ?? []) {
          if (added.labelIds.includes(effectiveLabelId)) {
            messages.push(added.message)
          }
        }
      }
      return messages
    } catch {
      const profile = await gmailRequest(token, '/users/me/profile') as { historyId: string }
      await context.store.put('lastHistoryId', profile.historyId)
      return []
    }
  },
})

export const gmail = createPiece({
  displayName: 'Gmail',
  description: 'Send, receive, and manage emails with Gmail',
  logoUrl: 'https://weavz.io/integrations/gmail.svg',
  authors: [],
  categories: [PieceCategory.COMMUNICATION],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: [
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/contacts.readonly',
      'https://www.googleapis.com/auth/contacts.other.readonly',
      'https://www.googleapis.com/auth/profile.emails.read',
    ],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    listMessagesAction,
    getMessageAction,
    sendEmailAction,
    replyToEmailAction,
    forwardEmailAction,
    modifyLabelsAction,
    batchModifyMessagesAction,
    batchDeleteMessagesAction,
    trashMessageAction,
    untrashMessageAction,
    deleteMessageAction,
    getAttachmentAction,
    listThreadsAction,
    getThreadAction,
    modifyThreadLabelsAction,
    trashThreadAction,
    untrashThreadAction,
    deleteThreadAction,
    addLabelAction,
    removeLabelAction,
    listLabelsAction,
    createLabelAction,
    getLabelAction,
    patchLabelAction,
    updateLabelAction,
    deleteLabelAction,
    createDraftAction,
    listDraftsAction,
    getDraftAction,
    updateDraftAction,
    sendDraftAction,
    deleteDraftAction,
    getProfileAction,
    listHistoryAction,
    listSendAsAliasesAction,
    getSendAsAliasAction,
    getContactsAction,
    getPeopleAction,
    searchPeopleAction,
    customApiCallAction,
  ],
  triggers: [newEmailTrigger, emailLabeledTrigger],
})
