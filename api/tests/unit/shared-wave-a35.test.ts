import { afterEach, describe, expect, it, vi } from 'vitest'
import { moonclerk } from '../../../packages/core/src/integrations/moonclerk'
import { moreTrees } from '../../../packages/core/src/integrations/more-trees'
import { motherduck } from '../../../packages/core/src/integrations/motherduck'
const original = globalThis.fetch
const auth = {type:'SECRET_TEXT', secret_text:'secret-key'}
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
 {piece:moonclerk,action:'get_payment',propsValue:{id:'pay_1'},url:'https://api.moonclerk.com/payments/pay_1',header:'Authorization',expected:'Token token=secret-key'},
 {piece:moreTrees,action:'plant_for_account',propsValue:{accountCode:'abc',quantity:2,mode:'test',projectId:3},url:'https://transaction-management-service.platform.moretrees.eco/transaction-management-api/external/plant',header:'X-API-KEY',expected:'secret-key'},
 {piece:motherduck,action:'list_users',propsValue:{pageToken:'next page'},url:'https://api.motherduck.com/v1/users?page_token=next+page',header:'Authorization',expected:'Bearer secret-key'},
]
describe('Shared wave A35', () => {
 for (const x of cases) {
  it(`${x.action} sends documented request using stored credential`, async () => { const f = vi.fn().mockResolvedValue(new Response(x.piece === moonclerk ? '{"payment":{"id":1}}' : '{"ok":true}')); globalThis.fetch = f; await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue}); expect(f.mock.calls[0][0]).toBe(x.url); expect(f.mock.calls[0][1].headers[x.header]).toBe(x.expected); expect(f.mock.calls[0][1].redirect).toBe('manual'); if(x.piece === moreTrees) expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({payment_account_code:'abc',test:true,plant_for_others:false,quantity:2,project_id:3}) })
  it(`${x.action} rejects redirects before reading`, async () => { const r = new Response(null,{status:302}); const spy = vi.spyOn(r,'json'); globalThis.fetch = vi.fn().mockResolvedValue(r); await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302'); expect(spy).not.toHaveBeenCalled() })
 }
 it('requires an explicit planting mode and positive quantity', async () => { const f = vi.fn(); globalThis.fetch = f; for(const propsValue of [{accountCode:'abc',quantity:1},{accountCode:'abc',quantity:0,mode:'live'}]) await expect((moreTrees as any)._actions.plant_for_account.run({auth,propsValue})).rejects.toThrow(); expect(f).not.toHaveBeenCalled() })
 it('sends explicit live planting flag',async () => { const f = vi.fn().mockResolvedValue(new Response('{}',{status:201})); globalThis.fetch = f; await (moreTrees as any)._actions.plant_for_account.run({auth,propsValue:{accountCode:'abc',quantity:1,mode:'live'}}); expect(JSON.parse(f.mock.calls[0][1].body).test).toBe(false) })
 it('creates a MotherDuck service account with a documented payload', async () => { const f = vi.fn().mockResolvedValue(new Response('{}')); globalThis.fetch = f; await (motherduck as any)._actions.create_service_account.run({auth,propsValue:{username:'agent_1',description:'Automation'}}); expect(f.mock.calls[0][1].method).toBe('POST'); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({username:'agent_1',description:'Automation'}) })
 it('rejects path traversal in payment IDs',async () => { const f=vi.fn(); globalThis.fetch=f; await expect((moonclerk as any)._actions.get_payment.run({auth,propsValue:{id:'../forms'}})).rejects.toThrow(); expect(f).not.toHaveBeenCalled() })
})
