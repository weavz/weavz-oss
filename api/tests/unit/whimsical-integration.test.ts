import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { whimsical } from '../../../packages/core/src/integrations/whimsical'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

function sseResponse(data: unknown) {
  return new Response(`event: message\ndata: ${JSON.stringify(data)}\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

function storeContext() {
  const store = new Map<string, unknown>()
  return {
    store,
    contextStore: {
      get: async (key: string) => store.get(key),
      put: async (key: string, value: unknown) => { store.set(key, value) },
      delete: async (key: string) => { store.delete(key) },
    },
  }
}

describe('Whimsical embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ whimsical })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ whimsical })
  })

  it('registers REST, MCP, and polling coverage', async () => {
    const metadata = await getIntegrationMetadata('whimsical')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Whimsical')
    expect(Object.keys(metadata!.actions)).toEqual([
      'get_user',
      'list_teams',
      'list_comments',
      'list_files',
      'get_file',
      'list_mcp_tools',
      'call_mcp_tool',
      'mcp_search',
      'mcp_fetch',
      'mcp_create',
      'mcp_create_doc',
      'mcp_edit',
      'mcp_wireframe_edit',
      'mcp_auto_layout',
      'mcp_file_tree',
      'mcp_list_workspaces',
      'mcp_read_comments',
      'mcp_edit_comment',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'file_changed',
      'comment_changed',
    ])
  })

  it('lists files using the REST API bearer token and beta body fields', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ files: [{ id: 'file-1', title: 'Roadmap' }] })
    }) as typeof fetch

    const action = await getIntegrationAction('whimsical', 'list_files')
    const result = await action!.run({
      auth: { accessToken: 'whim-token', apiBaseUrl: 'https://whimsical.test/api' },
      propsValue: {
        parentId: 'folder-1',
        body: { include_archived: false },
      },
    })

    expect(result).toEqual({ files: [{ id: 'file-1', title: 'Roadmap' }] })
    expect(requestUrl).toBe('https://whimsical.test/api/files.list')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer whim-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      include_archived: false,
      parent_id: 'folder-1',
    })
  })

  it('gets docs with content format through the REST beta endpoint', async () => {
    const requests: Array<{ url: string; body: unknown }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), body: JSON.parse(String(init?.body)) })
      return jsonResponse({ ok: true })
    }) as typeof fetch

    const getFile = await getIntegrationAction('whimsical', 'get_file')
    await getFile!.run({ auth: 'whim-token', propsValue: { fileId: 'doc-1', contentFormat: 'markdown' } })

    expect(requests[0]).toEqual({
      url: 'https://api.whimsical.com/v1/files.get',
      body: { file_id: 'doc-1', content_format: 'markdown' },
    })
  })

  it('parses MCP SSE responses and unwraps text content', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return sseResponse({
        jsonrpc: '2.0',
        id: 1,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ results: [{ id: 'file-1', title: 'Roadmap' }] }) }],
        },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('whimsical', 'mcp_search')
    const result = await action!.run({
      auth: { accessToken: 'whim-token', mcpUrl: 'https://mcp.whimsical.test/mcp' },
      propsValue: { query: 'roadmap', arguments: { search_scope: 'workspace' } },
    })

    expect(result).toEqual({ results: [{ id: 'file-1', title: 'Roadmap' }] })
    expect(requestUrl).toBe('https://mcp.whimsical.test/mcp')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer whim-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'search',
        arguments: { search_scope: 'workspace', query: 'roadmap' },
      },
    })
  })

  it('maps create and comment MCP wrappers to official tool names', async () => {
    const requests: unknown[] = []
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)))
      return jsonResponse({ result: { ok: true } })
    }) as typeof fetch

    const create = await getIntegrationAction('whimsical', 'mcp_create')
    const comment = await getIntegrationAction('whimsical', 'mcp_edit_comment')
    await create!.run({
      auth: 'whim-token',
      propsValue: { fileType: 'flowchart', prompt: 'Map onboarding flow', parentId: 'folder-1' },
    })
    await comment!.run({
      auth: 'whim-token',
      propsValue: { fileId: 'file-1', operation: 'create', text: 'Please review' },
    })

    expect(requests[0]).toMatchObject({
      method: 'tools/call',
      params: {
        name: 'create',
        arguments: { file_type: 'flowchart', prompt: 'Map onboarding flow', parent_id: 'folder-1' },
      },
    })
    expect(requests[1]).toMatchObject({
      method: 'tools/call',
      params: {
        name: 'comment_edit',
        arguments: { file_id: 'file-1', operation: 'create', text: 'Please review' },
      },
    })
  })

  it('polls changed files only after the initial baseline', async () => {
    const responses = [
      { files: [{ id: 'file-1', title: 'Roadmap', updated_at: '2026-06-08T10:00:00Z' }] },
      {
        files: [
          { id: 'file-1', title: 'Roadmap', updated_at: '2026-06-08T10:10:00Z' },
          { id: 'file-2', title: 'Launch Plan', updated_at: '2026-06-08T10:11:00Z' },
        ],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('whimsical', 'file_changed')
    await expect(trigger!.run({
      auth: 'whim-token',
      propsValue: { parentId: 'folder-1' },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'whim-token',
      propsValue: { parentId: 'folder-1' },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      id: 'file-1',
      _change_type: 'updated',
      _dedupe_key: 'whimsical:fileState:file-1:2026-06-08T10:10:00Z:Roadmap',
    })
    expect(changed[1]).toMatchObject({
      id: 'file-2',
      _change_type: 'created',
    })
    expect(store.get('fileState')).toEqual({
      'file-1': '2026-06-08T10:10:00Z:Roadmap',
      'file-2': '2026-06-08T10:11:00Z:Launch Plan',
    })
  })
})
