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
import { getShardBinding } from '../../src/lib/shards/shard-router'
import { monday } from '../../../packages/core/src/integrations/monday'

const auth = { secret_text: 'monday-token' }
const originalFetch = globalThis.fetch

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}

function requestBody(init?: RequestInit): { query: string; variables: Record<string, any> } {
  return JSON.parse(String(init?.body))
}

describe('monday embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ monday })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('registers the full action and trigger surface as embedded', async () => {
    const metadata = await getIntegrationMetadata('monday')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('monday.com')
    expect(metadata!.auth?.type).toBe('SECRET_TEXT')
    expect(Object.keys(metadata!.actions)).toEqual([
      'monday_create_column',
      'monday_create_group',
      'monday_create_item',
      'monday_create_update',
      'monday_get_board_values',
      'monday_get_item_column_values',
      'monday_update_column_values_of_item',
      'monday_update_item_name',
      'monday_upload_file_to_column',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([
      'monday_new_item_in_board',
      'monday_specific_column_updated',
    ])
  })

  it('does not keep an npm shard fallback after embedding', () => {
    const shardSource = readFileSync(new URL('../../../workers/shard-1/src/index.ts', import.meta.url), 'utf8')
    expect(getShardBinding('monday')).toBeNull()
    expect(shardSource).not.toContain("@activepieces/piece-monday")
  })

  it('keeps the embedded source compatible with Cloudflare Workers', () => {
    const source = readFileSync(new URL('../../../packages/core/src/integrations/monday/index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/from ['"]node:/)
    expect(source).not.toMatch(/\bBuffer\b/)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('creates items with converted dynamic column values', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      const body = requestBody(init)
      if (body.query.includes('listBoardColumns')) {
        return jsonResponse({
          data: {
            boards: [{
              columns: [
                { id: 'status', title: 'Status', type: 'status', settings_str: '{"labels":{"0":"Done"}}' },
                { id: 'due', title: 'Due', type: 'date' },
                { id: 'people', title: 'Owner', type: 'people' },
                { id: 'numbers', title: 'Score', type: 'numbers' },
              ],
            }],
          },
        })
      }
      return jsonResponse({ data: { create_item: { id: 'item-1' } } })
    }) as typeof fetch

    const action = await getIntegrationAction('monday', 'monday_create_item')
    const result = await action!.run({
      auth,
      propsValue: {
        board_id: 'board-1',
        group_id: 'topics',
        item_name: 'Launch task',
        create_labels_if_missing: true,
        column_values: {
          status: 'Done',
          due: '2026-05-10T12:13:14.000Z',
          people: ['123'],
          numbers: 7,
        },
      },
    })

    expect(result).toEqual({ data: { create_item: { id: 'item-1' } } })
    expect(calls[0].url).toBe('https://api.monday.com/v2')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('monday-token')
    const mutation = requestBody(calls[1].init)
    expect(mutation.variables).toMatchObject({
      boardId: 'board-1',
      groupId: 'topics',
      itemName: 'Launch task',
      createLabels: true,
    })
    expect(JSON.parse(mutation.variables.columnValues)).toEqual({
      status: { label: 'Done' },
      due: { date: '2026-05-10', time: '12:13:14' },
      people: { personsAndTeams: [{ id: '123', kind: 'person' }] },
      numbers: '7',
    })
  })

  it('reads and parses item column values', async () => {
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = requestBody(init)
      expect(body.variables).toEqual({ boardId: 'board-1', itemId: 'item-1', columnIds: ['status', 'tags'] })
      return jsonResponse({
        data: {
          boards: [{
            items_page: {
              items: [{
                id: 'item-1',
                name: 'Launch task',
                column_values: [
                  { id: 'status', type: 'status', value: '{"index":1}', text: 'Done', label: 'Done' },
                  { id: 'tags', type: 'tags', value: null, text: 'Alpha', tags: [{ name: 'Alpha' }] },
                  { id: 'people', type: 'people', value: '{"personsAndTeams":[{"id":123}]}' },
                ],
              }],
            },
          }],
        },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('monday', 'monday_get_item_column_values')
    const result = await action!.run({
      auth,
      propsValue: { board_id: 'board-1', item_id: 'item-1', column_ids: ['status', 'tags'] },
    })

    expect(result).toEqual({
      id: 'item-1',
      name: 'Launch task',
      status: 'Done',
      tags: ['Alpha'],
      people: [123],
    })
  })

  it('uploads files with native FormData', async () => {
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestInit = init
      return jsonResponse({ data: { add_file_to_column: { id: 'asset-1' } } })
    }) as typeof fetch

    const action = await getIntegrationAction('monday', 'monday_upload_file_to_column')
    const result = await action!.run({
      auth,
      propsValue: {
        item_id: 'item-1',
        file_column_id: 'files',
        file_name: 'notes.txt',
        file: {
          filename: 'notes.txt',
          mimeType: 'text/plain',
          base64: Buffer.from('hello').toString('base64'),
        },
      },
    })

    expect(result).toEqual({ data: { add_file_to_column: { id: 'asset-1' } } })
    expect(requestInit?.method).toBe('POST')
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe('monday-token')
    expect((requestInit?.headers as Record<string, string>)['Content-Type']).toBeUndefined()
    const form = requestInit?.body as FormData
    expect(form.get('variables')).toBe(JSON.stringify({ item_id: 'item-1', column_id: 'files' }))
    expect(form.get('map')).toBe(JSON.stringify({ file: 'variables.file' }))
    expect(String(form.get('query'))).toContain('add_file_to_column')
    const file = form.get('file') as File
    expect(file.name).toBe('notes.txt')
    expect(await file.text()).toBe('hello')
  })

  it('handles webhook enable, handshake, run enrichment, and disable', async () => {
    const calls: Array<{ query: string; variables: Record<string, any> }> = []
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = requestBody(init)
      calls.push(body)
      if (body.query.includes('createWebhook')) {
        return jsonResponse({ data: { create_webhook: { id: 'hook-1', board_id: 'board-1' } } })
      }
      if (body.query.includes('deleteWebhook')) {
        return jsonResponse({ data: { delete_webhook: { id: 'hook-1' } } })
      }
      return jsonResponse({
        data: {
          boards: [{
            items_page: {
              items: [{
                id: 'item-1',
                name: 'Launch task',
                column_values: [{ id: 'status', type: 'status', label: 'Done', value: '{"index":1}' }],
              }],
            },
          }],
        },
      })
    }) as typeof fetch

    const trigger = await getIntegrationTrigger('monday', 'monday_new_item_in_board')
    const store = new Map<string, unknown>()

    await trigger!.onEnable({
      auth,
      propsValue: { board_id: 'board-1' },
      webhookUrl: 'https://platform.weavz.io/hooks/monday',
      store: { put: async (key: string, value: unknown) => { store.set(key, value) } },
    })
    const handshake = await trigger!.onHandshake!({ payload: { body: { challenge: 'abc' } } })
    const runResult = await trigger!.run({
      auth,
      payload: { body: { event: { boardId: 'board-1', pulseId: 'item-1' } } },
    })
    await trigger!.onDisable({
      auth,
      propsValue: { board_id: 'board-1' },
      store: { get: async (key: string) => store.get(key) },
    })

    expect(store.get('monday_new_item_trigger')).toEqual({ id: 'hook-1', board_id: 'board-1' })
    expect(handshake).toEqual({ status: 200, body: { challenge: 'abc' } })
    expect(runResult).toEqual([{ event: { boardId: 'board-1', pulseId: 'item-1' }, columnValues: { status: 'Done' } }])
    expect(calls[0].variables).toEqual({ boardId: 'board-1', url: 'https://platform.weavz.io/hooks/monday', event: 'create_item' })
    expect(calls[2].variables).toEqual({ webhookId: 'hook-1' })
  })

  it('creates specific-column webhooks with monday config JSON', async () => {
    let createVariables: Record<string, any> | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = requestBody(init)
      createVariables = body.variables
      return jsonResponse({ data: { create_webhook: { id: 'hook-2', board_id: 'board-1' } } })
    }) as typeof fetch

    const trigger = await getIntegrationTrigger('monday', 'monday_specific_column_updated')
    await trigger!.onEnable({
      auth,
      propsValue: { board_id: 'board-1', column_id: 'status' },
      webhookUrl: 'https://platform.weavz.io/hooks/monday',
      store: { put: async () => {} },
    })

    expect(createVariables).toEqual({
      boardId: 'board-1',
      url: 'https://platform.weavz.io/hooks/monday',
      event: 'change_specific_column_value',
      config: JSON.stringify({ columnId: 'status' }),
    })
  })
})
