import { afterEach, describe, expect, it, vi } from 'vitest'
import { cats } from '../../../packages/core/src/integrations/cats'
import { centralstationcrm } from '../../../packages/core/src/integrations/centralstationcrm'
import { chartmogul } from '../../../packages/core/src/integrations/chartmogul'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>)=>p._actions[n].run({auth:{type:'SECRET_TEXT',secret_text:'test-key'},propsValue})
const mock=()=>{const f=vi.fn().mockResolvedValue(new Response('{"ok":true}',{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A9',()=>{
 it('creates a CATS candidate with token authentication',async()=>{const f=mock();await run(cats,'create_candidate',{first_name:'A',last_name:'B',email:'a@example.com'});expect(f.mock.calls[0][0]).toBe('https://api.catsone.com/v3/candidates');expect(f.mock.calls[0][1].headers.Authorization).toBe('Token test-key');expect(JSON.parse(f.mock.calls[0][1].body).emails[0].email).toBe('a@example.com')})
 it('validates CentralStationCRM subdomain and sends authenticated create request',async()=>{const f=mock();await expect(run(centralstationcrm,'list_people',{account:'bad.example'})).rejects.toThrow('subdomain');expect(f).not.toHaveBeenCalled();await run(centralstationcrm,'create_person',{account:'example',name:'Smith'});expect(f.mock.calls[0][0]).toBe('https://example.centralstationcrm.net/api/people.json');expect(f.mock.calls[0][1].headers['X-apikey']).toBe('test-key');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({person:{name:'Smith'}})})
 it('authenticates ChartMogul and prevents path traversal',async()=>{const f=mock();await expect(run(chartmogul,'delete_customer',{id:'../other'})).rejects.toThrow('UUID');await run(chartmogul,'delete_customer',{id:'cus_123'});expect(f.mock.calls[0][0]).toBe('https://api.chartmogul.com/v1/customers/cus_123');expect(f.mock.calls[0][1].headers.Authorization).toBe(`Basic ${btoa('test-key:')}`)})
})
