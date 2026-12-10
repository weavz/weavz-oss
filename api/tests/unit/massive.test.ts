import { afterEach, describe, expect, it, vi } from 'vitest'
import { massive } from '../../../packages/core/src/integrations/massive'
const original=globalThis.fetch
const actions=massive._actions as Record<string,{run:(ctx:any)=>Promise<any>}>
const auth={type:'SECRET_TEXT',secret_text:'key'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
describe('Massive',()=>{
 it('uses bearer credentials and redacts a credential in next_url',async()=>{const f=vi.fn().mockResolvedValue(new Response('{"results":[],"next_url":"https://api.massive.com/v3/reference/tickers?cursor=next&apiKey=secret"}'));globalThis.fetch=f;const out=await actions.list_tickers.run({auth,propsValue:{limit:20}});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer key');expect(out.next_url).not.toContain('secret');expect(out.next_url).toContain('cursor=next')})
 it('does not expose untrusted pagination URLs',async()=>{for(const next_url of ['https://attacker.example/v3?apiKey=secret','https://name:secret@api.massive.com/v3','https://api.massive.com:444/v3','http://api.massive.com/v3','https://api.massive.com/v3#secret']){globalThis.fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({results:[],next_url})));const out=await actions.list_tickers.run({auth,propsValue:{}});expect(out.next_url).toBeUndefined()}})
 it('builds stock bar request without credentials in URL',async()=>{const f=vi.fn().mockResolvedValue(new Response('{"results":[]}'));globalThis.fetch=f;await actions.get_stock_bars.run({auth,propsValue:{ticker:'aapl',multiplier:1,timespan:'day',from:'2026-01-01',to:'2026-01-02'}});expect(String(f.mock.calls[0][0])).toBe('https://api.massive.com/v2/aggs/ticker/AAPL/range/1/day/2026-01-01/2026-01-02')})
 it('rejects ticker path injection',async()=>{await expect(actions.get_ticker.run({auth,propsValue:{ticker:'../x'}})).rejects.toThrow('valid ticker')})
})
