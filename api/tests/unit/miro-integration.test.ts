import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { miro } from '../../../packages/core/src/integrations/miro'

const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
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

describe('Miro embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ miro })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ miro })
  })

  it('registers source-gated REST actions and polling triggers', async () => {
    const metadata = await getIntegrationMetadata('miro')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Miro')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_boards',
      'get_board',
      'create_board',
      'update_board',
      'delete_board',
      'list_board_members',
      'share_board',
      'update_board_member',
      'remove_board_member',
      'list_items',
      'get_item',
      'update_item',
      'delete_item',
      'create_sticky_note',
      'create_shape',
      'create_text',
      'create_frame',
      'create_card',
      'create_image',
      'create_connector',
      'create_group',
      'list_tags',
      'create_tag',
      'create_board_export_job',
      'get_board_export_job',
      'get_board_export_job_results',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_or_updated_board',
      'new_or_updated_board_item',
    ])
  })

  it('creates boards with policy, team, and project parameters', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'board-1', name: 'Workshop' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('miro', 'create_board')
    const result = await action!.run({
      auth: { access_token: 'miro-token' },
      propsValue: {
        name: 'Workshop',
        description: 'Sprint planning',
        teamId: 'team-1',
        projectId: 'space-1',
        policy: { sharingPolicy: { access: 'private' } },
      },
    })

    expect(result).toEqual({ id: 'board-1', name: 'Workshop' })
    expect(requestUrl).toBe('https://api.miro.com/v2/boards')
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer miro-token')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      name: 'Workshop',
      description: 'Sprint planning',
      teamId: 'team-1',
      projectId: 'space-1',
      policy: { sharingPolicy: { access: 'private' } },
    })
  })

  it('shares boards with member emails and roles', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ members: [{ id: 'member-1', role: 'editor' }] }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('miro', 'share_board')
    const result = await action!.run({
      auth: 'miro-token',
      propsValue: {
        boardId: 'board-1',
        emails: ['alex@example.com'],
        role: 'editor',
        message: 'Join this workshop board',
      },
    })

    expect(result).toEqual({ members: [{ id: 'member-1', role: 'editor' }] })
    expect(requestUrl).toBe('https://api.miro.com/v2/boards/board-1/members')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      emails: ['alex@example.com'],
      role: 'editor',
      message: 'Join this workshop board',
    })
  })

  it('creates Enterprise board export jobs with request_id query parameter', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ jobId: 'job-1', status: 'JOB_STATUS_CREATED' })
    }) as typeof fetch

    const action = await getIntegrationAction('miro', 'create_board_export_job')
    const result = await action!.run({
      auth: 'miro-token',
      propsValue: {
        orgId: 'org-1',
        requestId: '550e8400-e29b-41d4-a716-446655440000',
        boardIds: ['board-1'],
        boardFormat: 'PDF',
      },
    })

    const url = new URL(requestUrl)
    expect(result).toEqual({ jobId: 'job-1', status: 'JOB_STATUS_CREATED' })
    expect(url.origin + url.pathname).toBe('https://api.miro.com/v2/orgs/org-1/boards/export/jobs')
    expect(url.searchParams.get('request_id')).toBe('550e8400-e29b-41d4-a716-446655440000')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      boardIds: ['board-1'],
      boardFormat: 'PDF',
    })
  })

  it('creates typed board items with raw Miro REST payloads', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ id: 'shape-1', type: 'shape' }, { status: 201 })
    }) as typeof fetch

    const action = await getIntegrationAction('miro', 'create_shape')
    const result = await action!.run({
      auth: 'miro-token',
      propsValue: {
        boardId: 'board-1',
        payload: {
          data: { shape: 'rectangle', content: '<p>Problem</p>' },
          position: { x: 10, y: 20 },
        },
      },
    })

    expect(result).toEqual({ id: 'shape-1', type: 'shape' })
    expect(requestUrl).toBe('https://api.miro.com/v2/boards/board-1/shapes')
    expect(JSON.parse(String(requestInit?.body))).toEqual({
      data: { shape: 'rectangle', content: '<p>Problem</p>' },
      position: { x: 10, y: 20 },
    })
  })

  it('polls board items only after the initial baseline', async () => {
    const responses = [
      { data: [{ id: 'item-1', type: 'sticky_note', data: { content: 'Todo' } }] },
      {
        data: [
          { id: 'item-1', type: 'sticky_note', data: { content: 'Done' } },
          { id: 'item-2', type: 'shape', data: { title: 'Next' } },
        ],
      },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift() ?? responses[0])) as typeof fetch
    const { store, contextStore } = storeContext()

    const trigger = await getIntegrationTrigger('miro', 'new_or_updated_board_item')
    await expect(trigger!.run({
      auth: 'miro-token',
      propsValue: { boardId: 'board-1', type: 'sticky_note', limit: 50 },
      store: contextStore,
    })).resolves.toEqual([])

    const changed = await trigger!.run({
      auth: 'miro-token',
      propsValue: { boardId: 'board-1', type: 'sticky_note', limit: 50 },
      store: contextStore,
    })

    expect(changed).toHaveLength(2)
    expect(changed[0]).toMatchObject({
      id: 'item-1',
      _change_type: 'updated',
      _dedupe_key: 'miro:item:item-1:Done',
    })
    expect(changed[1]).toMatchObject({
      id: 'item-2',
      _change_type: 'created',
      _dedupe_key: 'miro:item:item-2:Next',
    })
    expect(store.get('itemState:board-1:sticky_note:root')).toEqual({
      'item-1': 'Done',
      'item-2': 'Next',
    })
  })
})
