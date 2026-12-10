import { afterEach, describe, expect, it, vi } from 'vitest'
import { appveyor } from '../../../packages/core/src/integrations/appveyor'
import { artificialAnalysis } from '../../../packages/core/src/integrations/artificial-analysis'
import { autobound } from '../../../packages/core/src/integrations/autobound'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const run = (piece: any, name: string, propsValue: Record<string, unknown>) => piece._actions[name].run({ auth: { type: 'SECRET_TEXT', secret_text: 'test-key' }, propsValue })
const mock = () => { const f = vi.fn().mockImplementation(async () => new Response('{"ok":true}', { status: 200 })); globalThis.fetch = f; return f }
describe('Shared catalog wave A3', () => {
  it('starts and cancels AppVeyor builds with the real secret envelope', async () => { const f = mock(); await run(appveyor, 'start_build', { accountName: 'acme', projectSlug: 'app', branch: 'main', commitId: 'abc' }); expect(f.mock.calls[0][0]).toBe('https://ci.appveyor.com/api/builds'); expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key'); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ accountName: 'acme', projectSlug: 'app', branch: 'main', commitId: 'abc' }); await run(appveyor, 'cancel_build', { accountName: 'acme', projectSlug: 'app', buildVersion: '1/2' }); expect(f.mock.calls[1][0]).toBe('https://ci.appveyor.com/api/builds/acme/app/1%2F2'); expect(f.mock.calls[1][1].method).toBe('DELETE') })
  it('uses current Artificial Analysis endpoint and validates pagination', async () => { const f = mock(); await run(artificialAnalysis, 'list_free_models', { page: 2 }); expect(String(f.mock.calls[0][0])).toBe('https://artificialanalysis.ai/api/v2/language/models/free?page=2'); expect(f.mock.calls[0][1].headers['x-api-key']).toBe('test-key'); await expect(run(artificialAnalysis, 'list_models', { page: 0 })).rejects.toThrow('positive integer'); expect(f).toHaveBeenCalledTimes(1) })
  it('does not expose provider error response bodies', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('private prompt and provider details', { status: 400 }))
    await expect(run(autobound, 'get_account', {})).rejects.toThrow(/^Autobound API error \(400\)$/)
    await expect(run(artificialAnalysis, 'list_models', {})).rejects.toThrow(/^Artificial Analysis API error \(400\)$/)
  })
  it('sends Autobound search and generation to their distinct APIs', async () => { const f = mock(); await run(autobound, 'search_companies', { signal_types: ['hiring-trends'], limit: 3 }); expect(f.mock.calls[0][0]).toBe('https://signals.autobound.ai/v1/companies/search'); expect(f.mock.calls[0][1].headers['X-API-KEY']).toBe('test-key'); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ signal_types: ['hiring-trends'], limit: 3 }); await run(autobound, 'generate_content', { contactEmail: 'c@example.test', userEmail: 'u@example.test', contentType: 'email' }); expect(f.mock.calls[1][0]).toBe('https://api.autobound.ai/api/external/generate-content/v3.6'); await expect(run(autobound, 'search_companies', { signal_types: [] })).rejects.toThrow('signal type') })
})
