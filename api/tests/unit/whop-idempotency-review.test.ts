import { afterEach,expect,it,vi } from 'vitest'
import { whop } from '../../../packages/core/src/integrations/whop'
const auth={type:'SECRET_TEXT',secret_text:'test-key'}
afterEach(()=>vi.unstubAllGlobals())
it('requires a retry key before sending a cancellation',async()=>{const f=vi.fn();vi.stubGlobal('fetch',f);await expect(whop.getAction('cancel_membership')!.run({auth,propsValue:{membership_id:'mem_abc',cancel_at_period_end:false}} as never)).rejects.toThrow('idempotency');expect(f).not.toHaveBeenCalled()})
it('sends the same key and pinned version for the same cancellation',async()=>{const f=vi.fn().mockImplementation(async()=>new Response('{"id":"mem_abc","status":"active","cancel_at_period_end":true}'));vi.stubGlobal('fetch',f);const c={auth,propsValue:{membership_id:'mem_abc',cancel_at_period_end:true,idempotency_key:'op_123'}} as never;await whop.getAction('cancel_membership')!.run(c);await whop.getAction('cancel_membership')!.run(c);for(const [,options] of f.mock.calls)expect(options.headers).toMatchObject({'Idempotency-Key':'op_123','Api-Version-Date':'2026-11-14-1'})})
