import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { granola } from '../../../packages/core/src/integrations/granola'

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

describe('Granola embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ granola })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ granola })
  })

  it('registers source-gated read actions and polling triggers', async () => {
    const metadata = await getIntegrationMetadata('granola')

    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Granola')
    expect(Object.keys(metadata!.actions)).toEqual([
      'list_notes',
      'get_note',
      'list_folders',
      'search_notes',
      'custom_api_call',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'new_note',
      'updated_note',
      'folder_changed',
    ])
  })

  it('lists notes with official filters, cursor pagination, and bearer auth', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return jsonResponse({ notes: [{ id: 'not_1d3tmYTlCICgjy' }], hasMore: false, cursor: null })
    }) as typeof fetch

    const action = await getIntegrationAction('granola', 'list_notes')
    const result = await action!.run({
      auth: { apiKey: 'grn_test', apiBaseUrl: 'https://public-api.granola.test/v1' },
      propsValue: {
        createdAfter: '2026-01-01',
        updatedAfter: '2026-01-02T10:00:00Z',
        folderId: 'fol_4y6LduVdwSKC27',
        cursor: 'next-cursor',
        pageSize: 50,
      },
    })

    expect(result).toEqual({ notes: [{ id: 'not_1d3tmYTlCICgjy' }], hasMore: false, cursor: null })
    expect(requestUrl).toBe('https://public-api.granola.test/v1/notes?created_after=2026-01-01&updated_after=2026-01-02T10%3A00%3A00Z&folder_id=fol_4y6LduVdwSKC27&cursor=next-cursor&page_size=30')
    expect(requestInit?.method).toBe('GET')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('Bearer grn_test')
  })

  it('gets notes with transcript include and lists folders', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return jsonResponse({ ok: true })
    }) as typeof fetch

    const getNote = await getIntegrationAction('granola', 'get_note')
    await getNote!.run({
      auth: { apiKey: 'grn_test' },
      propsValue: { noteId: 'not_1d3tmYTlCICgjy', includeTranscript: true },
    })

    const listFolders = await getIntegrationAction('granola', 'list_folders')
    await listFolders!.run({
      auth: { apiKey: 'grn_test' },
      propsValue: { cursor: 'folder-cursor', pageSize: 10 },
    })

    expect(calls).toEqual([
      'https://public-api.granola.ai/v1/notes/not_1d3tmYTlCICgjy?include=transcript',
      'https://public-api.granola.ai/v1/folders?cursor=folder-cursor&page_size=10',
    ])
  })

  it('searches notes through bounded official list and get requests', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.includes('/notes?')) {
        return jsonResponse({
          notes: [
            { id: 'not_match', title: 'Roadmap review' },
            { id: 'not_skip', title: 'Hiring sync' },
          ],
          hasMore: false,
          cursor: null,
        })
      }
      if (url.includes('/not_match')) return jsonResponse({ id: 'not_match', summary_text: 'Discussed renewal risk' })
      return jsonResponse({ id: 'not_skip', summary_text: 'No match here' })
    }) as typeof fetch

    const action = await getIntegrationAction('granola', 'search_notes')
    const result = await action!.run({
      auth: { apiKey: 'grn_test' },
      propsValue: {
        query: 'renewal',
        pageSize: 10,
        maxPages: 2,
        fetchDetails: true,
        includeTranscript: true,
      },
    })

    expect(result).toEqual({
      notes: [{ id: 'not_match', summary_text: 'Discussed renewal risk' }],
      searchedCount: 2,
      cursor: undefined,
      hasMore: false,
    })
    expect(calls).toEqual([
      'https://public-api.granola.ai/v1/notes?page_size=10',
      'https://public-api.granola.ai/v1/notes/not_match?include=transcript',
      'https://public-api.granola.ai/v1/notes/not_skip?include=transcript',
    ])
  })

  it('polls new notes with baseline suppression and stable dedupe keys', async () => {
    const { store, contextStore } = storeContext()
    const responses = [
      { notes: [{ id: 'not_1', title: 'First', created_at: '2026-01-01T10:00:00Z' }], hasMore: false },
      { notes: [
        { id: 'not_1', title: 'First', created_at: '2026-01-01T10:00:00Z' },
        { id: 'not_2', title: 'Second', created_at: '2026-01-02T10:00:00Z' },
      ], hasMore: false },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(responses.shift())) as typeof fetch

    const trigger = await getIntegrationTrigger('granola', 'new_note')
    const context = {
      auth: { apiKey: 'grn_test' },
      propsValue: { pageSize: 30, maxPages: 1 },
      store: contextStore,
    }

    await expect(trigger!.run(context)).resolves.toEqual([])
    await expect(trigger!.run(context)).resolves.toEqual([{
      id: 'not_2',
      title: 'Second',
      created_at: '2026-01-02T10:00:00Z',
      _dedupe_key: 'granola-note-created:not_2:2026-01-02T10:00:00Z',
    }])
    expect(store.get('noteCreatedState')).toEqual({
      not_1: '2026-01-01T10:00:00Z',
      not_2: '2026-01-02T10:00:00Z',
    })
  })

  it('polls updated notes and changed folders after baseline', async () => {
    const { contextStore } = storeContext()
    const noteResponses = [
      { notes: [{ id: 'not_1', title: 'First', updated_at: '2026-01-01T10:00:00Z' }], hasMore: false },
      { notes: [{ id: 'not_1', title: 'First updated', updated_at: '2026-01-01T11:00:00Z' }], hasMore: false },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(noteResponses.shift())) as typeof fetch

    const updatedNote = await getIntegrationTrigger('granola', 'updated_note')
    const noteContext = {
      auth: { apiKey: 'grn_test' },
      propsValue: { pageSize: 30, maxPages: 1 },
      store: contextStore,
    }

    await expect(updatedNote!.run(noteContext)).resolves.toEqual([])
    await expect(updatedNote!.run(noteContext)).resolves.toEqual([{
      id: 'not_1',
      title: 'First updated',
      updated_at: '2026-01-01T11:00:00Z',
      _dedupe_key: 'granola-note-updated:not_1:2026-01-01T11:00:00Z',
    }])

    const folderResponses = [
      { folders: [{ id: 'fol_1', name: 'Sales' }], hasMore: false },
      { folders: [{ id: 'fol_1', name: 'Sales calls' }], hasMore: false },
    ]
    globalThis.fetch = vi.fn(async () => jsonResponse(folderResponses.shift())) as typeof fetch

    const folderChanged = await getIntegrationTrigger('granola', 'folder_changed')
    const folderContext = {
      auth: { apiKey: 'grn_test' },
      propsValue: { pageSize: 30, maxPages: 1 },
      store: contextStore,
    }

    await expect(folderChanged!.run(folderContext)).resolves.toEqual([])
    await expect(folderChanged!.run(folderContext)).resolves.toEqual([{
      id: 'fol_1',
      name: 'Sales calls',
      _dedupe_key: 'granola-folder-changed:fol_1:{"name":"Sales calls"}',
    }])
  })
})
