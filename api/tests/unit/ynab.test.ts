import { afterEach, describe, expect, it, vi } from 'vitest'
import { ynab } from '../../../packages/core/src/integrations/ynab'
const original=globalThis.fetch
const actions=ynab._actions as Record<string,{run:(ctx:any)=>Promise<any>}>
const auth={type:'OAUTH2',access_token:'token'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
describe('YNAB',()=>{
 it('uses OAuth and YNAB delta requests',async()=>{const f=vi.fn().mockResolvedValue(new Response('{"data":{}}'));globalThis.fetch=f;await actions.list_transactions.run({auth,propsValue:{plan_id:'6ee704d9-ee24-4c36-b1a6-cb8ccf6a216c',since_date:'2026-01-01',last_knowledge_of_server:0}});const [url,init]=f.mock.calls[0];expect(String(url)).toBe('https://api.ynab.com/v1/plans/6ee704d9-ee24-4c36-b1a6-cb8ccf6a216c/transactions?since_date=2026-01-01&last_knowledge_of_server=0');expect(init.headers.Authorization).toBe('Bearer token');expect(init.redirect).toBe('manual')})
 it('requests read-only OAuth scope and body credential exchange',()=>{const config=(ynab as any).auth;expect(config.scope).toEqual(['read-only']);expect(config.authorizationMethod).toBe('BODY')})
 it('supports the provider default plan alias',async()=>{const f=vi.fn().mockResolvedValue(new Response('{\"data\":{}}'));globalThis.fetch=f;await actions.list_accounts.run({auth,propsValue:{plan_id:'default'}});expect(String(f.mock.calls[0][0])).toBe('https://api.ynab.com/v1/plans/default/accounts')})
 it('rejects a path-like plan ID before fetching',async()=>{const f=vi.fn();globalThis.fetch=f;await expect(actions.list_accounts.run({auth,propsValue:{plan_id:'../x'}})).rejects.toThrow('valid plan');expect(f).not.toHaveBeenCalled()})
})
