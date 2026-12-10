import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { gmail } from '../../../packages/core/src/integrations/gmail'

const auth = { access_token: 'gmail-token' }
const originalFetch = globalThis.fetch

function decodeGmailRaw(raw: string): string {
  let standard = raw.replace(/-/g, '+').replace(/_/g, '/')
  while (standard.length % 4 !== 0) standard += '='
  const binary = atob(standard)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return new TextDecoder().decode(bytes)
}

describe('Gmail embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ gmail })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ gmail })
  })

  it('sends using a verified Gmail send-as alias when from is provided', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (String(input).endsWith('/users/me/settings/sendAs')) {
        return Response.json({
          sendAs: [
            { sendAsEmail: 'me@example.com', isPrimary: true, isDefault: true },
            { sendAsEmail: 'alias@example.com', verificationStatus: 'accepted' },
          ],
        })
      }
      return Response.json({ id: 'sent-message' })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'send_email')
    const result = await action!.run({
      auth,
      propsValue: {
        from: 'Alias@Example.com',
        to: 'recipient@example.com',
        subject: 'Hello',
        body: 'Body text',
      },
    })

    expect(result).toEqual({ id: 'sent-message' })
    expect(calls.map(call => call.url)).toEqual([
      'https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs',
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    ])
    const sentBody = JSON.parse(String(calls[1].init?.body)) as { raw: string }
    const mime = decodeGmailRaw(sentBody.raw)
    expect(mime).toContain('From: alias@example.com\r\n')
    expect(mime).toContain('To: recipient@example.com\r\n')
    expect(mime).toContain('Subject: Hello\r\n')
  })

  it('rejects unconfigured Gmail send-as aliases before sending', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return Response.json({
        sendAs: [{ sendAsEmail: 'me@example.com', isPrimary: true, isDefault: true }],
      })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'send_email')
    await expect(action!.run({
      auth,
      propsValue: {
        from: 'alias@example.com',
        to: 'recipient@example.com',
        subject: 'Hello',
        body: 'Body text',
      },
    })).rejects.toThrow("From address 'alias@example.com' is not configured as a Gmail send-as alias")

    expect(calls.map(call => call.url)).toEqual([
      'https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs',
    ])
  })

  it('keeps default Gmail sender behavior when from is omitted', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return Response.json({ id: 'sent-message' })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'send_email')
    await action!.run({
      auth,
      propsValue: {
        to: 'recipient@example.com',
        subject: 'Hello',
        body: 'Body text',
      },
    })

    expect(calls.map(call => call.url)).toEqual([
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    ])
    const sentBody = JSON.parse(String(calls[0].init?.body)) as { raw: string }
    expect(decodeGmailRaw(sentBody.raw)).not.toContain('From:')
  })

  it('exposes a structured attachments input for agent-friendly Gmail sends', async () => {
    const action = await getIntegrationAction('gmail', 'send_email')
    const attachmentsProp = (action!.props as any).attachments

    expect(attachmentsProp.displayName).toBe('Attachments')
    expect(attachmentsProp.required).toBe(false)
    expect(attachmentsProp.properties).toHaveProperty('file')
    expect(attachmentsProp.properties.file.displayName).toBe('File')
    expect(attachmentsProp.properties.file.required).toBe(true)
    expect(attachmentsProp.properties).toHaveProperty('filename')
    expect(attachmentsProp.properties).toHaveProperty('mimeType')
  })

  it('sends Gmail messages with uploaded/base64 attachments', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return Response.json({ id: 'sent-message' })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'send_email')
    const result = await action!.run({
      auth,
      propsValue: {
        to: 'recipient@example.com',
        subject: 'Report',
        body: 'Attached',
        attachments: [
          {
            file: { filename: 'report.pdf', mimeType: 'application/pdf', base64: 'aGVsbG8=' },
          },
        ],
      },
    })

    expect(result).toEqual({ id: 'sent-message' })
    expect(calls.map(call => call.url)).toEqual([
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    ])
    const sentBody = JSON.parse(String(calls[0].init?.body)) as { raw: string }
    const mime = decodeGmailRaw(sentBody.raw)
    expect(mime).toContain('Content-Type: multipart/mixed; boundary="weavz_')
    expect(mime).toContain('Content-Type: text/plain; charset=UTF-8')
    expect(mime).toContain('Attached')
    expect(mime).toContain('Content-Type: application/pdf; name="report.pdf"')
    expect(mime).toContain('Content-Disposition: attachment; filename="report.pdf"')
    expect(mime).toContain('Content-Transfer-Encoding: base64')
    expect(mime).toContain('aGVsbG8=')
  })

  it('sends Gmail attachments from short-lived filesystem download URLs', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (String(input) === 'https://files.weavz.test/download?token=abc') {
        return new Response(new Uint8Array([0xde, 0xad, 0xbe, 0xef]), {
          headers: {
            'content-type': 'application/pdf',
            'content-disposition': 'attachment; filename="stored-report.pdf"',
          },
        })
      }
      return Response.json({ id: 'sent-message' })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'send_email')
    await action!.run({
      auth,
      propsValue: {
        to: 'recipient@example.com',
        subject: 'Stored Report',
        body: 'Attached from storage',
        attachments: [
          {
            file: 'https://files.weavz.test/download?token=abc',
          },
        ],
      },
    })

    expect(calls.map(call => call.url)).toEqual([
      'https://files.weavz.test/download?token=abc',
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    ])
    const sentBody = JSON.parse(String(calls[1].init?.body)) as { raw: string }
    const mime = decodeGmailRaw(sentBody.raw)
    expect(mime).toContain('Content-Type: application/pdf; name="stored-report.pdf"')
    expect(mime).toContain('Content-Disposition: attachment; filename="stored-report.pdf"')
    expect(mime).toContain('3q2+7w==')
  })

  it('rejects attachment filenames that would inject MIME headers', async () => {
    globalThis.fetch = vi.fn(async () => Response.json({ id: 'sent-message' })) as typeof fetch

    const action = await getIntegrationAction('gmail', 'send_email')
    await expect(action!.run({
      auth,
      propsValue: {
        to: 'recipient@example.com',
        subject: 'Report',
        body: 'Attached',
        attachments: [
          {
            file: { filename: 'report.pdf', mimeType: 'application/pdf', base64: 'aGVsbG8=' },
            filename: 'report.pdf\r\nX-Bad: injected',
          },
        ],
      },
    })).rejects.toThrow('Attachment filename must be a single-line header value')

    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('exposes verified Gmail send-as aliases as optional From dropdown options', async () => {
    globalThis.fetch = vi.fn(async () => Response.json({
      sendAs: [
        { sendAsEmail: 'me@example.com', isPrimary: true, isDefault: true },
        { sendAsEmail: 'alias@example.com', displayName: 'Alias User', verificationStatus: 'accepted' },
        { sendAsEmail: 'pending@example.com', displayName: 'Pending User', verificationStatus: 'pending' },
      ],
    })) as typeof fetch

    const action = await getIntegrationAction('gmail', 'send_email')
    const fromProp = (action!.props as any).from
    const options = await fromProp.options({ auth })

    expect(fromProp.required).toBe(false)
    expect(options).toEqual({
      disabled: false,
      options: [
        { label: 'me@example.com (default)', value: 'me@example.com' },
        { label: 'Alias User <alias@example.com>', value: 'alias@example.com' },
      ],
    })
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('modifies Gmail labels in one call', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return Response.json({ id: 'msg_1', labelIds: ['INBOX', 'Label_1'] })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'modify_labels')
    const result = await action!.run({
      auth,
      propsValue: {
        messageId: 'msg_1',
        addLabelIds: ['Label_1'],
        removeLabelIds: 'UNREAD',
      },
    })

    expect(result).toEqual({ id: 'msg_1', labelIds: ['INBOX', 'Label_1'] })
    expect(calls[0].url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/msg_1/modify')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      addLabelIds: ['Label_1'],
      removeLabelIds: ['UNREAD'],
    })
  })

  it('requires confirmation before permanent message deletion', async () => {
    globalThis.fetch = vi.fn(async () => Response.json({ ok: true })) as typeof fetch

    const action = await getIntegrationAction('gmail', 'delete_message')
    await expect(action!.run({
      auth,
      propsValue: {
        messageId: 'msg_1',
      },
    })).rejects.toThrow('confirmPermanentDelete=true')

    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('replies to Gmail threads with attachments while preserving References', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (String(input).includes('/users/me/messages/msg_1?')) {
        return Response.json({
          threadId: 'thread_1',
          payload: {
            headers: [
              { name: 'Subject', value: 'Original subject' },
              { name: 'From', value: 'sender@example.com' },
              { name: 'Message-Id', value: '<msg_1@example.com>' },
              { name: 'References', value: '<root@example.com>' },
            ],
          },
        })
      }
      return Response.json({ id: 'reply_1' })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'reply_to_email')
    const result = await action!.run({
      auth,
      propsValue: {
        messageId: 'msg_1',
        body: 'Reply with attachment',
        attachments: [
          {
            file: { filename: 'answer.txt', mimeType: 'text/plain', base64: 'b2s=' },
          },
        ],
      },
    })

    expect(result).toEqual({ id: 'reply_1' })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/msg_1?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Message-Id&metadataHeaders=References&metadataHeaders=In-Reply-To')
    const sentBody = JSON.parse(String(calls[1].init?.body)) as { raw: string; threadId: string }
    expect(sentBody.threadId).toBe('thread_1')
    const mime = decodeGmailRaw(sentBody.raw)
    expect(mime).toContain('To: sender@example.com\r\n')
    expect(mime).toContain('Subject: Re: Original subject\r\n')
    expect(mime).toContain('In-Reply-To: <msg_1@example.com>\r\n')
    expect(mime).toContain('References: <root@example.com> <msg_1@example.com>\r\n')
    expect(mime).toContain('Content-Disposition: attachment; filename="answer.txt"')
    expect(mime).toContain('b2s=')
  })

  it('creates a draft using a verified Gmail send-as alias', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (String(input).endsWith('/users/me/settings/sendAs')) {
        return Response.json({
          sendAs: [{ sendAsEmail: 'alias@example.com', verificationStatus: 'accepted' }],
        })
      }
      return Response.json({ id: 'draft_1', message: { id: 'msg_1' } })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'create_draft')
    await action!.run({
      auth,
      propsValue: {
        from: 'alias@example.com',
        to: 'recipient@example.com',
        subject: 'Draft subject',
        body: 'Draft body',
      },
    })

    expect(calls.map(call => call.url)).toEqual([
      'https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs',
      'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
    ])
    const draftBody = JSON.parse(String(calls[1].init?.body)) as { message: { raw: string } }
    expect(decodeGmailRaw(draftBody.message.raw)).toContain('From: alias@example.com\r\n')
  })

  it('creates Gmail drafts with attachments', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return Response.json({ id: 'draft_1', message: { id: 'msg_1' } })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'create_draft')
    await action!.run({
      auth,
      propsValue: {
        to: 'recipient@example.com',
        subject: 'Draft subject',
        body: 'Draft body',
        attachments: [
          {
            file: { filename: 'draft.txt', mimeType: 'text/plain', base64: 'ZHJhZnQ=' },
          },
        ],
      },
    })

    const draftBody = JSON.parse(String(calls[0].init?.body)) as { message: { raw: string } }
    const mime = decodeGmailRaw(draftBody.message.raw)
    expect(mime).toContain('Content-Type: multipart/mixed; boundary="weavz_')
    expect(mime).toContain('Content-Disposition: attachment; filename="draft.txt"')
    expect(mime).toContain('ZHJhZnQ=')
  })

  it('updates Gmail drafts with attachments', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return Response.json({ id: 'draft_1', message: { id: 'msg_1' } })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'update_draft')
    await action!.run({
      auth,
      propsValue: {
        draftId: 'draft_1',
        to: 'recipient@example.com',
        subject: 'Updated draft subject',
        body: 'Updated draft body',
        attachments: [
          {
            file: { filename: 'updated.txt', mimeType: 'text/plain', base64: 'dXBkYXRlZA==' },
          },
        ],
      },
    })

    expect(calls[0].url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/drafts/draft_1')
    const draftBody = JSON.parse(String(calls[0].init?.body)) as { id: string; message: { raw: string } }
    expect(draftBody.id).toBe('draft_1')
    const mime = decodeGmailRaw(draftBody.message.raw)
    expect(mime).toContain('Content-Type: multipart/mixed; boundary="weavz_')
    expect(mime).toContain('Content-Disposition: attachment; filename="updated.txt"')
    expect(mime).toContain('dXBkYXRlZA==')
  })

  it('reads Google contacts through the People API helper on Gmail', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return Response.json({ connections: [{ resourceName: 'people/c1' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('gmail', 'get_contacts')
    const result = await action!.run({
      auth,
      propsValue: {
        pageSize: 25,
      },
    })

    expect(result).toEqual({ connections: [{ resourceName: 'people/c1' }] })
    expect(calls[0]).toContain('https://people.googleapis.com/v1/people/me/connections?')
    expect(calls[0]).toContain('pageSize=25')
    expect(calls[0]).toContain('personFields=')
  })
})
