import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentql } from '../../../packages/core/src/integrations/agentql'
const originalFetch = globalThis.fetch
const actions = agentql._actions as Record<string, { run: (context: any) => Promise<any> }>
const run = (name: string, propsValue: Record<string, unknown>) => actions[name].run({ auth: 'agentql-key', propsValue })
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks() })
describe('AgentQL', () => {
  it('sends URL, query and options with API key', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"data":{"title":"ok"}}'))
    globalThis.fetch = f
    expect(await run('query_data', { url: 'https://example.com', query: '{ title }', mode: 'fast', is_screenshot_enabled: false })).toEqual({ data: { title: 'ok' } })
    expect(String(f.mock.calls[0][0])).toBe('https://api.agentql.com/v1/query-data')
    expect(f.mock.calls[0][1].headers['X-API-Key']).toBe('agentql-key')
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ url: 'https://example.com', query: '{ title }', params: { mode: 'fast', is_screenshot_enabled: false } })
  })
  it('rejects ambiguous inputs before network access', async () => {
    globalThis.fetch = vi.fn()
    await expect(run('query_data', { url: 'https://example.com', html: '<p>x</p>', prompt: 'title' })).rejects.toThrow('exactly one')
    await expect(run('query_data', { html: '<p>x</p>', prompt: 'title', query: '{ title }' })).rejects.toThrow('exactly one')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
  it('uploads document as multipart and preserves JSON body', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{}'))
    globalThis.fetch = f
    await run('query_document', { file: { base64: 'aGk=', filename: 'sample.pdf', mimeType: 'application/pdf' }, query: '{ name }', mode: 'fast' })
    const form = f.mock.calls[0][1].body as FormData
    expect(form.get('file')).toBeInstanceOf(Blob)
    expect(JSON.parse(String(form.get('body')))).toEqual({ query: '{ name }', params: { mode: 'fast' } })
    expect(f.mock.calls[0][1].headers['Content-Type']).toBeUndefined()
  })
  it('creates browser session with explicit lifetime and handles errors', async () => {
    const f = vi.fn().mockResolvedValue(new Response('denied', { status: 403 }))
    globalThis.fetch = f
    await expect(run('create_browser_session', { inactivity_timeout_seconds: 300 })).rejects.toThrow('403')
    expect(String(f.mock.calls[0][0])).toBe('https://api.agentql.com/v1/tetra/sessions')
  })
})

import { agiled } from '../../../packages/core/src/integrations/agiled'
const agiledActions = agiled._actions as Record<string, { run: (context: any) => Promise<any> }>
const runAgiled = (name: string, propsValue: Record<string, unknown>) => agiledActions[name].run({ auth: 'agiled-token', propsValue })
describe('Agiled', () => {
  it('filters and paginates contacts with bearer authentication', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"data":[]}')); globalThis.fetch = f
    await runAgiled('list_contacts', { page: 2, per_page: 25, email: 'a@example.com' })
    const [url, init] = f.mock.calls[0]; expect(String(url)).toBe('https://api.agiled.ai/public/v1/contacts?page=2&per_page=25&email=a%40example.com'); expect(init.headers.Authorization).toBe('Bearer agiled-token')
  })
  it('uses idempotency for creation and encodes IDs for deletion', async () => {
    const f = vi.fn().mockImplementation(async () => new Response('{}')); globalThis.fetch = f
    await runAgiled('create_contact', { fields: { name: 'A' }, idempotency_key: 'retry-1' })
    expect(f.mock.calls[0][1].headers['Idempotency-Key']).toBe('retry-1')
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ name: 'A' })
    await runAgiled('delete_account', { id: 'a/b' })
    expect(String(f.mock.calls[1][0])).toBe('https://api.agiled.ai/public/v1/accounts/a%2Fb')
    expect(f.mock.calls[1][1].method).toBe('DELETE')
  })
  it('validates fields and page bounds', async () => {
    globalThis.fetch = vi.fn()
    await expect(runAgiled('create_project', { fields: [] })).rejects.toThrow('JSON object')
    await expect(runAgiled('list_projects', { per_page: 101 })).rejects.toThrow('up to 100')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})

import { agenty } from '../../../packages/core/src/integrations/agenty'
const agentyActions = agenty._actions as Record<string, { run: (context: any) => Promise<any> }>
const runAgenty = (name: string, propsValue: Record<string, unknown>) => agentyActions[name].run({ auth: 'agenty-key', propsValue })
describe('Agenty', () => {
  it('starts a job with header authentication and JSON body', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"job_id":42}')); globalThis.fetch = f
    expect(await runAgenty('start_job', { agent_id: 'scraper' })).toEqual({ job_id: 42 })
    expect(String(f.mock.calls[0][0])).toBe('https://api.agenty.com/v2/jobs/start')
    expect(f.mock.calls[0][1].headers['X-Agenty-ApiKey']).toBe('agenty-key')
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ agent_id: 'scraper' })
  })
  it('encodes job IDs and enforces bounded pagination', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{}')); globalThis.fetch = f
    await runAgenty('get_job_results', { job_id: 'a/b', offset: 0, limit: 10 })
    expect(String(f.mock.calls[0][0])).toBe('https://api.agenty.com/v2/jobs/a%2Fb/result?offset=0&limit=10')
    await expect(runAgenty('get_job_results', { job_id: '42', limit: 1001 })).rejects.toThrow('outside')
  })
  it('deletes a schedule and emits webhook bodies', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{}')); globalThis.fetch = f
    await runAgenty('delete_schedule', { agent_id: 'abc' })
    expect(f.mock.calls[0][1].method).toBe('DELETE')
    const trigger = (agenty._triggers as Record<string, { run: (ctx: any) => Promise<any> }>).job_completed
    expect(await trigger.run({ payload: { body: { result: [1] } } })).toEqual([{ result: [1] }])
  })
})

import { affinda } from '../../../packages/core/src/integrations/affinda'
const affindaActions = affinda._actions as Record<string, { run: (context: any) => Promise<any> }>
const runAffinda = (name: string, propsValue: Record<string, unknown>) => affindaActions[name].run({ auth: 'affinda-key', propsValue })
describe('Affinda', () => {
  it('uploads a file using multipart and bearer auth', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"meta":{"identifier":"abc"}}')); globalThis.fetch = f
    await runAffinda('upload_document', { file: { base64: 'aGk=', filename: 'example.pdf', mimeType: 'application/pdf' }, workspace: 'w', wait: false })
    const [url, init] = f.mock.calls[0]; expect(String(url)).toBe('https://api.affinda.com/v3/documents'); expect(init.headers.Authorization).toBe('Bearer affinda-key'); expect((init.body as FormData).get('workspace')).toBe('w'); expect((init.body as FormData).get('file')).toBeInstanceOf(Blob); expect(init.headers['Content-Type']).toBeUndefined()
  })
  it('rejects ambiguous inputs and deletes encoded identifiers', async () => {
    const f = vi.fn().mockResolvedValue(new Response(null, { status: 204 })); globalThis.fetch = f
    await expect(runAffinda('upload_document', { url: 'https://example.com/a.pdf', deleteAfterParse: true })).rejects.toThrow('requires')
    await runAffinda('delete_document', { identifier: 'a/b' })
    expect(String(f.mock.calls[0][0])).toBe('https://api.affinda.com/v3/documents/a%2Fb'); expect(f.mock.calls[0][1].method).toBe('DELETE')
  })
})

import { agilityCms } from '../../../packages/core/src/integrations/agility-cms'
const agilityActions = agilityCms._actions as Record<string, { run: (context: any) => Promise<any> }>
const runAgility = (name: string, propsValue: Record<string, unknown>) => agilityActions[name].run({ auth: 'agility-token', propsValue })
describe('Agility CMS', () => {
  it('routes a list to the instance region with bearer token and pagination', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"items":[]}')); globalThis.fetch = f
    await runAgility('list_content_items', { guid: '1234-e', locale: 'en-us', referenceName: 'news', take: 20, skip: 0 })
    expect(String(f.mock.calls[0][0])).toBe('https://mgmt-eu.aglty.io/api/v1/instance/1234-e/en-us/list/news?take=20&skip=0'); expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer agility-token')
  })
  it('queues save and delete and can fetch batch status', async () => {
    const f = vi.fn().mockImplementation(async () => new Response('42')); globalThis.fetch = f
    expect(await runAgility('save_content_item', { guid: '1234-u', locale: 'en-us', item: { contentID: -1, fields: { title: 'A' } } })).toBe(42)
    expect(f.mock.calls[0][1].method).toBe('POST')
    await runAgility('delete_content_item', { guid: '1234-u', locale: 'en-us', contentId: 11 })
    expect(f.mock.calls[1][1].method).toBe('DELETE')
    await runAgility('get_batch', { guid: '1234-u', batchId: 42 })
    expect(String(f.mock.calls[2][0])).toBe('https://mgmt.aglty.io/api/v1/instance/1234-u/batch/42')
  })
  it('rejects unknown region suffixes before making a request', async () => {
    globalThis.fetch = vi.fn()
    await expect(runAgility('get_batch', { guid: '1234-unknown', batchId: 42 })).rejects.toThrow('region')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
