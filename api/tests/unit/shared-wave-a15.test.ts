import { afterEach, describe, expect, it, vi } from 'vitest'
import { dovetail } from '../../../packages/core/src/integrations/dovetail'
import { dropcontact } from '../../../packages/core/src/integrations/dropcontact'
import { dynapictures } from '../../../packages/core/src/integrations/dynapictures'
import { dynatrace } from '../../../packages/core/src/integrations/dynatrace'
import { e2b } from '../../../packages/core/src/integrations/e2b'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>)=>p._actions[n].run({auth:{type:'SECRET_TEXT',secret_text:'test-key'},propsValue})
const mock=(data:unknown)=>{const f=vi.fn().mockImplementation(async()=>new Response(JSON.stringify(data),{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A15',()=>{
 it('uses Dovetail bearer key and encodes cursor',async()=>{const f=mock({data:[]});await run(dovetail,'list_data',{cursor:'opaque+/='});expect(f.mock.calls[0][0]).toBe('https://dovetail.com/api/v1/data?page%5Bstart_cursor%5D=opaque%2B%2F%3D');expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');expect(f.mock.calls[0][1].redirect).toBe('manual')})
 it('submits Dropcontact asynchronous enrichment',async()=>{const f=mock({success:true,request_id:'abc'});await run(dropcontact,'enrich_contact',{first_name:'A',last_name:'B',website:'example.com'});expect(f.mock.calls[0][1].headers['X-Access-Token']).toBe('test-key');expect(JSON.parse(f.mock.calls[0][1].body).data[0].website).toBe('example.com')})
 it('uses fixed DynaPictures host and guards IDs',async()=>{const f=mock({id:'img'});await expect(run(dynapictures,'generate_image',{templateId:'../escape',params:[]})).rejects.toThrow('Invalid');await run(dynapictures,'generate_image',{templateId:'abc',params:[{name:'title',text:'Hi'}]});expect(f.mock.calls[0][0]).toBe('https://api.dynapictures.com/designs/abc');expect(f.mock.calls[0][1].redirect).toBe('manual')})
 it('bounds Dynatrace hostname and uses classic token',async()=>{const f=mock({problems:[]});await expect(run(dynatrace,'list_problems',{environment:'evil.example.com'})).rejects.toThrow('environment');await run(dynatrace,'list_problems',{environment:'abc123'});expect(f.mock.calls[0][0]).toBe('https://abc123.live.dynatrace.com/api/v2/problems');expect(f.mock.calls[0][1].headers.Authorization).toBe('Api-Token test-key')})
 it('removes E2B access tokens and metadata from sandbox output',async()=>{const f=mock({sandboxID:'abc',templateID:'base',envdAccessToken:'secret1',trafficAccessToken:'secret2',metadata:{password:'secret3'}});const x=await run(e2b,'create_sandbox',{templateId:'base',timeout:60});expect(JSON.stringify(x)).not.toContain('secret');expect(f.mock.calls[0][1].headers['X-API-KEY']).toBe('test-key');expect(f.mock.calls[0][1].redirect).toBe('manual');await expect(run(e2b,'create_sandbox',{templateId:'base',timeout:3601})).rejects.toThrow('Timeout')})
})
