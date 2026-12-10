import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import { supabase } from '../../../packages/core/src/integrations/supabase'
import { getShardBinding } from '../../src/lib/shards/shard-router'

const auth = { props: { url: 'https://project.supabase.co', apiKey: 'eyJ.test-key', managementAccessToken: 'sbp_test-management-token' } }
const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

describe('Supabase embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ supabase })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ supabase })
  })

  it('registers Supabase as embedded without an npm shard fallback', async () => {
    const metadata = await getIntegrationMetadata('supabase')
    expect(metadata).not.toBeNull()
    expect(metadata!.auth?.type).toBe('CUSTOM_AUTH')
    expect(Object.keys(metadata!.actions)).toEqual([
      'upload-file',
      'list_storage_buckets',
      'get_storage_bucket',
      'create_storage_bucket',
      'update_storage_bucket',
      'delete_storage_bucket',
      'empty_storage_bucket',
      'list_storage_files',
      'delete_storage_files',
      'create_signed_url',
      'create_signed_upload_url',
      'get_public_url',
      'invoke_edge_function',
      'list_auth_users',
      'get_auth_user',
      'create_auth_user',
      'invite_auth_user',
      'list_organizations',
      'list_projects',
      'get_project',
      'create_row',
      'update_row',
      'upsert_row',
      'delete_rows',
      'search_rows',
      'list_tables',
      'get_table_schema',
      'custom_management_api_call',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual(['new_row', 'updated_row', 'deleted_row', 'changed_row', 'new_or_updated_row'])

    const registry = registryJson as Record<string, { tier: string; packageName: string }>
    expect(registry.supabase).toMatchObject({ tier: 'embedded', packageName: './supabase/index' })
    expect(getShardBinding('supabase')).toBeNull()
    const shardSource = readFileSync(new URL('../../../workers/shard-2/src/index.ts', import.meta.url), 'utf8')
    expect(shardSource).not.toContain("@activepieces/piece-supabase")
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/supabase/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('resolves dynamic table and row fields through Supabase RPC helpers', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/rest/v1/rpc/get_public_tables')) {
        return jsonResponse([{ table_name: 'messages' }])
      }
      if (url.endsWith('/rest/v1/rpc/get_table_columns')) {
        return jsonResponse([
          { column_name: 'id', data_type: 'uuid', is_nullable: 'NO', column_default: 'gen_random_uuid()' },
          { column_name: 'body', data_type: 'text', is_nullable: 'NO', column_default: null },
          { column_name: 'done', data_type: 'boolean', is_nullable: 'YES', column_default: null },
        ])
      }
      return jsonResponse({})
    }) as typeof fetch

    const action = await getIntegrationAction('supabase', 'create_row') as any
    const tableOptions = await action.props.table_name.options({ auth })
    const rowProps = await action.props.row_data.props({ auth, table_name: 'messages' })

    expect(tableOptions).toEqual({ disabled: false, options: [{ label: 'messages', value: 'messages' }] })
    expect(Object.keys(rowProps)).toEqual(['id', 'body', 'done'])
    expect(rowProps.body.type).toBe('LONG_TEXT')
    expect(rowProps.done.type).toBe('CHECKBOX')
  })

  it('runs row CRUD actions through PostgREST with expected filters and result shapes', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      const method = init?.method
      if (method === 'PATCH') {
        return jsonResponse([{ id: '1', body: 'updated' }], { headers: { 'Content-Range': '0-0/1' } })
      }
      if (method === 'DELETE') {
        return jsonResponse([{ id: '1' }, { id: '2' }], { headers: { 'Content-Range': '0-1/2' } })
      }
      return jsonResponse([{ id: '1', body: 'created' }], { headers: { 'Content-Range': '0-0/1' } })
    }) as typeof fetch

    await (await getIntegrationAction('supabase', 'create_row'))!.run({
      auth,
      propsValue: { table_name: 'messages', row_data: { body: 'hello' }, return_row: true },
    })
    const updated = await (await getIntegrationAction('supabase', 'update_row'))!.run({
      auth,
      propsValue: {
        table_name: 'messages',
        filter_type: 'eq',
        filter_column: 'id',
        filter_value: '1',
        update_data: { body: 'updated' },
        count_updated: true,
        return_updated: true,
      },
    }) as { updated_count: number; updated_rows: unknown[] }
    const upserted = await (await getIntegrationAction('supabase', 'upsert_row'))!.run({
      auth,
      propsValue: {
        table_name: 'messages',
        on_conflict: 'id',
        row_data: { id: '1', body: 'upserted' },
        count_upserted: true,
        return_upserted: true,
      },
    }) as { upserted_count: number; upserted_rows: unknown[] }
    const deleted = await (await getIntegrationAction('supabase', 'delete_rows'))!.run({
      auth,
      propsValue: {
        table_name: 'messages',
        filter_type: 'in',
        filter_column: 'id',
        filter_values: ['1', '2'],
        count_deleted: true,
        return_deleted: true,
      },
    }) as { deleted_count: number; deleted_rows: unknown[] }

    expect(calls[0].url).toBe('https://project.supabase.co/rest/v1/messages')
    expect(calls[0].init?.method).toBe('POST')
    expect((calls[0].init?.headers as Record<string, string>).Prefer).toContain('return=representation')
    expect(calls[1].url).toBe('https://project.supabase.co/rest/v1/messages?id=eq.1')
    expect(calls[1].init?.method).toBe('PATCH')
    expect(calls[2].url).toBe('https://project.supabase.co/rest/v1/messages?on_conflict=id')
    expect((calls[2].init?.headers as Record<string, string>).Prefer).toContain('resolution=merge-duplicates')
    expect(calls[3].url).toBe('https://project.supabase.co/rest/v1/messages?id=in.%281%2C2%29')
    expect(updated.updated_count).toBe(1)
    expect(upserted.upserted_count).toBe(1)
    expect(deleted.deleted_count).toBe(2)
  })

  it('searches rows with pagination, filters, and count headers', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse([{ id: '3', body: 'hello' }], { headers: { 'Content-Range': '2-2/9' } })
    }) as typeof fetch

    const result = await (await getIntegrationAction('supabase', 'search_rows'))!.run({
      auth,
      propsValue: {
        table_name: 'messages',
        columns: 'id,body',
        filters: [{ field: 'body', operator: 'ilike', value: '%hello%' }],
        page: 2,
        pageSize: 2,
        countOption: 'exact',
      },
    }) as { count: number; page: number; total_pages: number; range: { from: number; to: number } }

    const url = new URL(requestUrl)
    expect(`${url.origin}${url.pathname}`).toBe('https://project.supabase.co/rest/v1/messages')
    expect(url.searchParams.get('select')).toBe('id,body')
    expect(url.searchParams.get('body')).toBe('ilike.%hello%')
    expect(url.searchParams.get('limit')).toBe('2')
    expect(url.searchParams.get('offset')).toBe('2')
    expect((requestInit?.headers as Record<string, string>).Prefer).toBe('count=exact')
    expect(result).toMatchObject({ count: 9, page: 2, total_pages: 5, range: { from: 2, to: 3 } })
  })

  it('lists tables and returns table schema from direct REST discovery helpers', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/rest/v1/rpc/get_public_tables')) return jsonResponse(['messages'])
      if (url.endsWith('/rest/v1/rpc/get_table_columns')) {
        return jsonResponse([{ column_name: 'body', data_type: 'text', format: null, description: 'Message body' }])
      }
      return jsonResponse({})
    }) as typeof fetch

    const tables = await (await getIntegrationAction('supabase', 'list_tables'))!.run({ auth, propsValue: {} })
    const schema = await (await getIntegrationAction('supabase', 'get_table_schema'))!.run({
      auth,
      propsValue: { table_name: 'messages' },
    })

    expect(tables).toEqual([{ name: 'messages' }])
    expect(schema).toEqual([{ column_name: 'body', data_type: 'text', format: null, description: 'Message body' }])
  })

  it('uploads signed URL files to Supabase storage with Web Blob payloads', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push({ url, init })
      if (url === 'https://files.weavz.test/file.txt?token=abc') {
        return new Response(Buffer.from('hello'), { status: 200, headers: { 'content-type': 'text/plain' } })
      }
      return jsonResponse({ Key: 'bucket/folder/file.txt' })
    }) as typeof fetch

    const result = await (await getIntegrationAction('supabase', 'upload-file'))!.run({
      auth,
      propsValue: {
        bucket: 'bucket',
        filePath: 'folder/file.txt',
        file: 'https://files.weavz.test/file.txt?token=abc',
      },
    }) as { publicUrl: string }

    expect(calls.map(call => call.url)).toEqual([
      'https://files.weavz.test/file.txt?token=abc',
      'https://project.supabase.co/storage/v1/object/bucket/folder/file.txt',
    ])
    expect(calls[1].init?.method).toBe('POST')
    expect((calls[1].init?.headers as Record<string, string>)['Content-Type']).toBe('text/plain')
    expect(await (calls[1].init?.body as Blob).text()).toBe('hello')
    expect(result.publicUrl).toBe('https://project.supabase.co/storage/v1/object/public/bucket/folder/file.txt')
  })

  it('manages storage buckets, lists files, and creates signed URLs through the Storage API', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      if (String(input).includes('/object/sign/')) return jsonResponse({ signedURL: 'https://signed.example.test/file' })
      if (String(input).includes('/object/list/')) return jsonResponse([{ name: 'avatar.png' }])
      return jsonResponse({ id: 'avatars', public: true })
    }) as typeof fetch

    const created = await (await getIntegrationAction('supabase', 'create_storage_bucket'))!.run({
      auth,
      propsValue: {
        name: 'avatars',
        public: true,
        file_size_limit: 1048576,
        allowed_mime_types: ['image/png'],
      },
    })
    const files = await (await getIntegrationAction('supabase', 'list_storage_files'))!.run({
      auth,
      propsValue: {
        bucket: 'avatars',
        prefix: 'public/',
        search: 'avatar',
        limit: 25,
        sort_column: 'updated_at',
        sort_order: 'desc',
      },
    })
    const signed = await (await getIntegrationAction('supabase', 'create_signed_url'))!.run({
      auth,
      propsValue: { bucket: 'avatars', path: 'private/document.pdf', expiresIn: 3600 },
    })
    const publicUrl = await (await getIntegrationAction('supabase', 'get_public_url'))!.run({
      auth,
      propsValue: { bucket: 'avatars', path: 'public/avatar.png' },
    })

    expect(created).toEqual({ id: 'avatars', public: true })
    expect(files).toEqual([{ name: 'avatar.png' }])
    expect(signed).toEqual({ signedURL: 'https://signed.example.test/file' })
    expect(publicUrl).toEqual({ publicUrl: 'https://project.supabase.co/storage/v1/object/public/avatars/public/avatar.png' })
    expect(calls[0].url).toBe('https://project.supabase.co/storage/v1/bucket')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      name: 'avatars',
      public: true,
      file_size_limit: 1048576,
      allowed_mime_types: ['image/png'],
    })
    expect(calls[1].url).toBe('https://project.supabase.co/storage/v1/object/list/avatars')
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      prefix: 'public/',
      search: 'avatar',
      limit: 25,
      offset: 0,
      sortBy: { column: 'updated_at', order: 'desc' },
    })
    expect(calls[2].url).toBe('https://project.supabase.co/storage/v1/object/sign/avatars/private/document.pdf')
    expect((calls[2].init?.headers as Record<string, string>).Authorization).toBe('Bearer eyJ.test-key')
  })

  it('invokes Edge Functions with injected project auth headers', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ ok: true })
    }) as typeof fetch

    const result = await (await getIntegrationAction('supabase', 'invoke_edge_function'))!.run({
      auth,
      propsValue: {
        functionName: 'send-email',
        method: 'POST',
        headers: { 'x-request-source': 'weavz' },
        body: { to: 'user@example.com' },
      },
    })

    expect(result).toEqual({ ok: true })
    expect(requestUrl).toBe('https://project.supabase.co/functions/v1/send-email')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer eyJ.test-key')
    expect((requestInit?.headers as Record<string, string>)['x-request-source']).toBe('weavz')
    expect(JSON.parse(String(requestInit?.body))).toEqual({ to: 'user@example.com' })
  })

  it('manages Auth users through the Supabase admin API', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'user_123', email: 'user@example.com' })
    }) as typeof fetch

    const result = await (await getIntegrationAction('supabase', 'create_auth_user'))!.run({
      auth,
      propsValue: {
        email: 'user@example.com',
        password: 'secret-password',
        email_confirm: true,
        user_metadata: { name: 'Test User' },
      },
    })

    expect(result).toEqual({ id: 'user_123', email: 'user@example.com' })
    expect(requestUrl).toBe('https://project.supabase.co/auth/v1/admin/users')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer eyJ.test-key')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      email: 'user@example.com',
      password: 'secret-password',
      email_confirm: true,
      user_metadata: { name: 'Test User' },
    })
  })

  it('uses the Management API token for account and project actions', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    await (await getIntegrationAction('supabase', 'list_projects'))!.run({
      auth,
      propsValue: { organization_slug: 'acme', offset: 10, limit: 5 },
    })
    await (await getIntegrationAction('supabase', 'get_project'))!.run({
      auth,
      propsValue: {},
    })

    expect(calls[0].url).toBe('https://api.supabase.com/v1/organizations/acme/projects?offset=10&limit=5')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer sbp_test-management-token')
    expect(calls[1].url).toBe('https://api.supabase.com/v1/projects/project')
  })

  it('supports custom_api_call with injected Supabase auth headers', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse([{ id: 1 }], { status: 202, headers: { 'x-request-id': 'req_123' } })
    }) as typeof fetch

    const result = await (await getIntegrationAction('supabase', 'custom_api_call'))!.run({
      auth,
      propsValue: {
        url: '/rest/v1/messages',
        method: 'POST',
        queryParams: { select: '*' },
        headers: { Prefer: 'return=representation' },
        body_type: 'json',
        body: { body: 'hello' },
      },
    }) as { status: number; body: unknown; headers: Record<string, string> }

    expect(requestUrl).toBe('https://project.supabase.co/rest/v1/messages?select=*')
    expect((requestInit?.headers as Record<string, string>).apikey).toBe('eyJ.test-key')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer eyJ.test-key')
    expect((requestInit?.headers as Record<string, string>).Prefer).toBe('return=representation')
    expect(JSON.parse(String(requestInit?.body))).toEqual({ body: 'hello' })
    expect(result.status).toBe(202)
    expect(result.body).toEqual([{ id: 1 }])
    expect(result.headers['x-request-id']).toBe('req_123')
  })

  it('keeps the new_row webhook trigger behavior', async () => {
    const trigger = await getIntegrationTrigger('supabase', 'new_row')
    const store = { put: vi.fn(), delete: vi.fn() }

    await trigger!.onEnable({
      auth,
      propsValue: { table_name: 'messages', schema: 'public' },
      webhookUrl: 'https://hooks.weavz.test/supabase',
      store,
    } as any)
    const result = await trigger!.run({
      propsValue: { table_name: 'messages', schema: 'public' },
      payload: {
        body: {
          type: 'INSERT',
          table: 'messages',
          schema: 'public',
          record: { id: 1, body: 'hello' },
          old_record: null,
        },
      },
    } as any)
    await trigger!.onDisable({ store } as any)

    expect(store.put).toHaveBeenCalledWith('webhook_config', expect.objectContaining({
      table: 'messages',
      webhook_url: 'https://hooks.weavz.test/supabase',
    }))
    expect(result[0]).toMatchObject({ type: 'INSERT', table: 'messages', record: { id: 1, body: 'hello' } })
    expect(store.delete).toHaveBeenCalledWith('webhook_config')
  })

  it('filters updated and deleted row webhook payloads by table, schema, and event', async () => {
    const updated = await getIntegrationTrigger('supabase', 'updated_row')
    const deleted = await getIntegrationTrigger('supabase', 'deleted_row')

    await expect(updated!.run({
      propsValue: { table_name: 'messages', schema: 'public' },
      payload: { body: { type: 'INSERT', table: 'messages', schema: 'public', record: { id: 1 }, old_record: null } },
    } as any)).resolves.toEqual([])

    await expect(updated!.run({
      propsValue: { table_name: 'messages', schema: 'public' },
      payload: {
        body: {
          type: 'UPDATE',
          table: 'messages',
          schema: 'public',
          record: { id: 1, body: 'new', updated_at: '2026-06-08T10:05:00Z' },
          old_record: { id: 1, body: 'old' },
        },
      },
    } as any)).resolves.toEqual([expect.objectContaining({
      type: 'UPDATE',
      table: 'messages',
      _dedupe_key: 'public:messages:UPDATE:1:2026-06-08T10:05:00Z',
    })])

    await expect(deleted!.run({
      propsValue: { table_name: 'messages', schema: 'public' },
      payload: { body: { type: 'DELETE', table: 'messages', schema: 'public', record: null, old_record: { id: 1 } } },
    } as any)).resolves.toEqual([expect.objectContaining({
      type: 'DELETE',
      old_record: { id: 1 },
    })])
  })

  it('polls new or updated rows after the initial timestamp baseline', async () => {
    const responses = [
      [{ id: 1, body: 'baseline', updated_at: '2026-06-08T10:00:00Z' }],
      [{ id: 2, body: 'next', updated_at: '2026-06-08T10:05:00Z' }],
    ]
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return jsonResponse(responses.shift() ?? [])
    }) as typeof fetch

    const store = new Map<string, unknown>()
    const context = {
      auth,
      propsValue: {
        table_name: 'messages',
        timestamp_column: 'updated_at',
        columns: 'id,body,updated_at',
      },
      store: {
        get: async (key: string) => store.get(key),
        put: async (key: string, value: unknown) => { store.set(key, value) },
        delete: async (key: string) => { store.delete(key) },
      },
    }

    const trigger = await getIntegrationTrigger('supabase', 'new_or_updated_row')

    await expect(trigger!.run(context)).resolves.toEqual([])
    const changed = await trigger!.run(context)

    expect(new URL(calls[0]).searchParams.get('order')).toBe('updated_at.desc')
    expect(new URL(calls[1]).searchParams.get('updated_at')).toBe('gt.2026-06-08T10:00:00Z')
    expect(changed).toEqual([{
      table: 'messages',
      record: { id: 2, body: 'next', updated_at: '2026-06-08T10:05:00Z' },
      _dedupe_key: 'messages:2:2026-06-08T10:05:00Z',
    }])
    expect(store.get('lastTimestamp')).toBe('2026-06-08T10:05:00Z')
  })
})
