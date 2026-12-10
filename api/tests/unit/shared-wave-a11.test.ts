import { afterEach, describe, expect, it, vi } from 'vitest'
import { companyenrich } from '../../../packages/core/src/integrations/companyenrich'
import { conductor } from '../../../packages/core/src/integrations/conductor'
import { configcat } from '../../../packages/core/src/integrations/configcat'
import { consensus } from '../../../packages/core/src/integrations/consensus'
import { contactout } from '../../../packages/core/src/integrations/contactout'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>,auth:unknown={type:'SECRET_TEXT',secret_text:'test-key'})=>p._actions[n].run({auth,propsValue})
const mock=(data:unknown)=>{const f=vi.fn().mockImplementation(async()=>new Response(JSON.stringify(data),{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A11',()=>{
 it('uses CompanyEnrich bearer header',async()=>{const f=mock({name:'Acme'});await run(companyenrich,'enrich_company',{domain:'example.com'});expect(f.mock.calls[0][0]).toBe('https://api.companyenrich.com/v2/companies/enrich?domain=example.com');expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key')})
 it('sends Conductor messages and rejects invalid path IDs',async()=>{const f=mock({messageId:'123',state:'queued'});await expect(run(conductor,'send_message',{sessionId:'../escape',message:'test'})).rejects.toThrow('Invalid');await run(conductor,'send_message',{sessionId:'abc-123',message:'test'});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({message:'test'})})
 it('patches ConfigCat default value without replacing rollout rules',async()=>{const f=mock({});await run(configcat,'set_flag_value',{environmentId:'abc-123',settingId:7,value:false},{type:'BASIC_AUTH',username:'user',password:'pass'});expect(f.mock.calls[0][1].headers.Authorization).toBe(`Basic ${btoa('user:pass')}`);expect(JSON.parse(f.mock.calls[0][1].body)).toEqual([{op:'replace',path:'/value',value:false}])})
 it('honors Consensus zero-index pagination bounds',async()=>{const f=mock({results:[]});await run(consensus,'search_papers',{query:'sleep',page:0});expect(f.mock.calls[0][0]).toBe('https://api.consensus.app/v1/search?query=sleep&page=0');expect(f.mock.calls[0][1].headers['x-api-key']).toBe('test-key');await expect(run(consensus,'search_papers',{query:'sleep',page:50})).rejects.toThrow('between')})
 it('sends ContactOut enrichment in the body, not URL',async()=>{const f=mock({status_code:200});await run(contactout,'enrich_person',{email:'a@example.com'});expect(f.mock.calls[0][0]).toBe('https://api.contactout.com/v1/people/enrich');expect(f.mock.calls[0][1].headers.token).toBe('test-key');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({email:'a@example.com'})})
})
