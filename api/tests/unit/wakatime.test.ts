import { afterEach, describe, expect, it, vi } from 'vitest'
import { wakatime } from '../../../packages/core/src/integrations/wakatime'
const original=globalThis.fetch
const actions=wakatime._actions as Record<string,{run:(ctx:any)=>Promise<any>}>
const auth={type:'OAUTH2',access_token:'token'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
describe('WakaTime',()=>{
 it('uses OAuth bearer auth for date summaries',async()=>{const f=vi.fn().mockResolvedValue(new Response('{"data":[]}'));globalThis.fetch=f;await actions.get_summaries.run({auth,propsValue:{start:'2026-01-01',end:'2026-01-02'}});const [url,init]=f.mock.calls[0];expect(String(url)).toContain('/users/current/summaries?start=2026-01-01&end=2026-01-02');expect(init.headers.Authorization).toBe('Bearer token');expect(init.redirect).toBe('manual')})
 it('handles an empty 202 stats result',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response(null,{status:202}));await expect(actions.get_stats.run({auth,propsValue:{range:'last_7_days'}})).resolves.toEqual({status:'processing'})})
 it('rejects invalid ranges without a request',async()=>{const f=vi.fn();globalThis.fetch=f;await expect(actions.get_stats.run({auth,propsValue:{range:'../x'}})).rejects.toThrow('supported range');expect(f).not.toHaveBeenCalled()})
})
