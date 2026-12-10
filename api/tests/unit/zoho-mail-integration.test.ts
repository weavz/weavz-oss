import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { zohoMail } from '../../../packages/core/src/integrations/zoho-mail'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const auth = { access_token: 'zoho-token', props: { location: 'zoho.com' } }
const originalFetch = globalThis.fetch

describe('Zoho Mail embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ 'zoho-mail': zohoMail })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ 'zoho-mail': zohoMail })
  })

  it('registers a broad embedded action surface without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('zoho-mail')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Zoho Mail')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_accounts',
      'get_account',
      'list_folders',
      'create_folder',
      'list_labels',
      'create_label',
      'update_label',
      'delete_label',
      'list_emails',
      'search_emails',
      'get_email_content',
      'get_email_headers',
      'get_attachment_info',
      'download_attachment',
      'download_inline_image',
      'get_email_details',
      'mark_email_as_read',
      'mark_email_as_unread',
      'archive_email',
      'unarchive_email',
      'flag_email',
      'apply_label',
      'remove_label',
      'remove_all_labels',
      'mark_email_as_spam',
      'mark_email_as_not_spam',
      'move_email',
      'delete_email',
      'upload_attachment',
      'send_email',
      'reply_email',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual(['new_email_received'])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry['zoho-mail']).toMatchObject({ tier: 'embedded', packageName: './zoho-mail/index' })
    expect(getShardBinding('zoho-mail')).toBeNull()

    for (const shard of ['shard-1', 'shard-2', 'shard-3', 'shard-4']) {
      const shardSource = readFileSync(new URL(`../../../workers/${shard}/src/index.ts`, import.meta.url), 'utf8')
      expect(shardSource).not.toContain('@activepieces/piece-zoho-mail')
      expect(shardSource).not.toContain("'zoho-mail'")
    }
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/zoho-mail/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).not.toContain('mailparser')
  })

  it('downloads attachments as storage-friendly base64 payloads', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return new Response(new Uint8Array([0xde, 0xad, 0xbe, 0xef]), {
        headers: { 'content-type': 'application/pdf' },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('zoho-mail', 'download_attachment')
    const result = await action!.run({
      auth,
      propsValue: {
        accountId: 'acct',
        folderId: 'folder',
        messageId: 'msg',
        attachmentId: 'att',
        fileName: 'report.pdf',
      },
    }) as Record<string, unknown>

    expect(requestUrl).toBe('https://mail.zoho.com/api/accounts/acct/folders/folder/messages/msg/attachments/att')
    expect(requestInit?.headers).toMatchObject({
      Accept: 'application/octet-stream',
      Authorization: 'Zoho-oauthtoken zoho-token',
    })
    expect(result).toMatchObject({
      fileName: 'report.pdf',
      contentType: 'application/pdf',
      size: 4,
      base64: '3q2+7w==',
      contentEncoding: 'base64',
      storageWriteInput: {
        path: 'zoho-mail/msg/report.pdf',
        content: '3q2+7w==',
        contentType: 'application/pdf',
        contentEncoding: 'base64',
      },
    })
  })

  it('uploads attachments before sending mail', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (calls.length === 1) {
        return Response.json({
          status: { code: 200, description: 'success' },
          data: [{ storeName: 'store', attachmentName: 'report.pdf', attachmentPath: '/Mail/report.pdf' }],
        })
      }
      return Response.json({ status: { code: 200, description: 'success' }, data: { messageId: 'sent' } })
    }) as typeof fetch

    const action = await getIntegrationAction('zoho-mail', 'send_email')
    const result = await action!.run({
      auth,
      propsValue: {
        accountId: 'acct',
        fromAddress: 'me@example.com',
        toAddress: 'you@example.com',
        subject: 'Report',
        content: '<p>Attached</p>',
        mailFormat: 'html',
        attachment: { filename: 'report.pdf', mimeType: 'application/pdf', base64: 'aGVsbG8=' },
      },
    })

    expect(result).toEqual({ status: { code: 200, description: 'success' }, data: { messageId: 'sent' } })
    expect(calls[0].url).toBe('https://mail.zoho.com/api/accounts/acct/messages/attachments?uploadType=multipart&isInline=false')
    expect(calls[0].init?.method).toBe('POST')
    expect(calls[0].init?.body).toBeInstanceOf(FormData)
    expect(calls[1].url).toBe('https://mail.zoho.com/api/accounts/acct/messages')
    expect(JSON.parse(String(calls[1].init?.body))).toMatchObject({
      fromAddress: 'me@example.com',
      toAddress: 'you@example.com',
      subject: 'Report',
      attachments: [{ storeName: 'store', attachmentName: 'report.pdf', attachmentPath: '/Mail/report.pdf' }],
    })
  })

  it('retrieves email metadata, content, and attachment info without MIME parsing', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      if (String(input).endsWith('/details')) return Response.json({ status: { code: 200 }, data: { subject: 'Hello' } })
      if (String(input).includes('/content')) return Response.json({ status: { code: 200 }, data: { content: '<p>Hello</p>' } })
      return Response.json({ status: { code: 200 }, data: { attachments: [{ attachmentId: 'att' }] } })
    }) as typeof fetch

    const action = await getIntegrationAction('zoho-mail', 'get_email_details')
    const result = await action!.run({
      auth,
      propsValue: { accountId: 'acct', folderId: 'folder', messageId: 'msg' },
    })

    expect(result).toMatchObject({
      subject: 'Hello',
      content: '<p>Hello</p>',
      attachmentInfo: { attachments: [{ attachmentId: 'att' }] },
      id: 'msg',
    })
    expect(calls).toEqual([
      'https://mail.zoho.com/api/accounts/acct/folders/folder/messages/msg/details',
      'https://mail.zoho.com/api/accounts/acct/folders/folder/messages/msg/content?includeBlockContent=true',
      'https://mail.zoho.com/api/accounts/acct/folders/folder/messages/msg/attachmentinfo?includeInline=true',
    ])
  })

  it('maps mailbox organization actions to Zoho update-message modes', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body)) })
      return Response.json({ status: { code: 200, description: 'success' } })
    }) as typeof fetch

    await (await getIntegrationAction('zoho-mail', 'flag_email'))!.run({
      auth,
      propsValue: {
        accountId: 'acct',
        folderId: 'folder',
        messageId: 'msg',
        flagid: 'important',
      },
    })

    await (await getIntegrationAction('zoho-mail', 'apply_label'))!.run({
      auth,
      propsValue: {
        accountId: 'acct',
        folderId: 'folder',
        messageId: 'msg',
        labelId: 'label',
      },
    })

    expect(calls).toEqual([
      {
        url: 'https://mail.zoho.com/api/accounts/acct/updatemessage',
        body: {
          mode: 'setFlag',
          messageId: ['msg'],
          flagid: 'important',
          isFolderSpecific: true,
          folderId: 'folder',
          isArchive: false,
        },
      },
      {
        url: 'https://mail.zoho.com/api/accounts/acct/updatemessage',
        body: {
          mode: 'applyLabel',
          messageId: ['msg'],
          labelId: ['label'],
          isFolderSpecific: true,
          folderId: 'folder',
          isArchive: false,
        },
      },
    ])
  })

  it('confines custom API calls to the selected Zoho Mail API origin', async () => {
    globalThis.fetch = vi.fn() as typeof fetch

    const action = await getIntegrationAction('zoho-mail', 'custom_api_call')
    await expect(action!.run({
      auth,
      propsValue: { url: 'https://example.com/api/accounts', method: 'GET' },
    })).rejects.toThrow('Zoho Mail API calls must target https://mail.zoho.com/api')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
