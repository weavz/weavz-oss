import { afterEach, describe, expect, it, vi } from 'vitest'
import { craftmypdf } from '../../../packages/core/src/integrations/craftmypdf'
import { cronly } from '../../../packages/core/src/integrations/cronly'
import { crunchbase } from '../../../packages/core/src/integrations/crunchbase'
import { crustdata } from '../../../packages/core/src/integrations/crustdata'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>)=>p._actions[n].run({auth:{type:'SECRET_TEXT',secret_text:'test-key'},propsValue})
const mock=(data:unknown)=>{const f=vi.fn().mockImplementation(async()=>new Response(JSON.stringify(data),{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A12',()=>{
 it('creates PDF in the selected region with bounded expiration',async()=>{const f=mock({status:'success',file:'https://example.com/out.pdf'});await run(craftmypdf,'generate_pdf',{region:'eu',templateId:'tmpl',data:{name:'A'},expiration:5});expect(f.mock.calls[0][0]).toBe('https://api-de.craftmypdf.com/v1/create');expect(f.mock.calls[0][1].headers['X-API-KEY']).toBe('test-key');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({template_id:'tmpl',data:{name:'A'},export_type:'json',expiration:5});await expect(run(craftmypdf,'generate_pdf',{region:'evil',templateId:'tmpl',data:{}})).rejects.toThrow('region')})
 it('removes Cronly heartbeat credentials from monitor results',async()=>{const f=mock([{id:1,name:'monitor',token:'secret-heartbeat',schedule:'* * * * *'}]);const x=await run(cronly,'list_monitors',{});expect(JSON.stringify(x)).not.toContain('secret-heartbeat');expect(x[0].id).toBe(1);expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key')})
 it('sends Crunchbase key via header and guards path',async()=>{const f=mock({});await expect(run(crunchbase,'get_organization',{id:'../x'})).rejects.toThrow('Invalid');await run(crunchbase,'get_organization',{id:'company-name'});expect(f.mock.calls[0][0]).toBe('https://api.crunchbase.com/v4/data/entities/organizations/company-name');expect(f.mock.calls[0][1].headers['X-cb-user-key']).toBe('test-key')})
 it('uses Crustdata token and explicit realtime setting',async()=>{const f=mock({});await run(crustdata,'enrich_company',{domain:'example.com',realtime:true});const u=new URL(f.mock.calls[0][0]);expect(u.searchParams.get('company_domain')).toBe('example.com');expect(u.searchParams.get('enrich_realtime')).toBe('true');expect(f.mock.calls[0][1].headers.Authorization).toBe('Token test-key')})
})
