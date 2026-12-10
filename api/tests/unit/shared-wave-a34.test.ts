import { afterEach, describe, expect, it, vi } from 'vitest'
import { mezmo } from '../../../packages/core/src/integrations/mezmo'
import { microsoftClarity } from '../../../packages/core/src/integrations/microsoft-clarity'
const original = globalThis.fetch
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [ { piece: mezmo, action: 'get_pipeline', propsValue: { pipelineId: 'pipe-123' }, url: 'https://api.mezmo.com/v3/pipeline/pipe-123', authorization: 'Token test-key' }, { piece: microsoftClarity, action: 'export_insights', propsValue: { days: 2, dimension1: 'OS' }, url: 'https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=2&dimension1=OS', authorization: 'Bearer test-key' } ]
describe('Shared wave A34', () => {
  for (const x of cases) {
    it(`${x.action} uses the stored credential in a header`, async () => { const f = vi.fn().mockResolvedValue(new Response('{"ok":true}')); globalThis.fetch = f; await (x.piece as any)._actions[x.action].run({ auth, propsValue: x.propsValue }); expect(f.mock.calls[0][0]).toBe(x.url); expect(f.mock.calls[0][1].headers.Authorization).toBe(x.authorization); expect(f.mock.calls[0][1].redirect).toBe('manual') })
    it(`${x.action} rejects a redirect without reading its body`, async () => { const r = new Response(null, { status: 302 }); const json = vi.spyOn(r, 'json'); globalThis.fetch = vi.fn().mockResolvedValue(r); await expect((x.piece as any)._actions[x.action].run({ auth, propsValue: x.propsValue })).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled() })
  }
  it('rejects invalid Clarity dimensions and periods before fetch', async () => { const f = vi.fn(); globalThis.fetch = f; for (const propsValue of [{ days: 4 }, { days: 1, dimension1: 'bad' }]) await expect((microsoftClarity as any)._actions.export_insights.run({ auth, propsValue })).rejects.toThrow(); expect(f).not.toHaveBeenCalled() })
  it('rejects path traversal before a Mezmo request', async () => { const f = vi.fn(); globalThis.fetch = f; await expect((mezmo as any)._actions.get_pipeline.run({ auth, propsValue: { pipelineId: '../account' } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled() })
})
