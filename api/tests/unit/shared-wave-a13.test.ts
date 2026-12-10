import { afterEach, describe, expect, it, vi } from 'vitest'
import { databox } from '../../../packages/core/src/integrations/databox'
import { datascope } from '../../../packages/core/src/integrations/datascope'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>)=>p._actions[n].run({auth:{type:'SECRET_TEXT',secret_text:'test-key'},propsValue})
const mock=(data:unknown)=>{const f=vi.fn().mockImplementation(async()=>new Response(JSON.stringify(data),{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A13',()=>{
 it('sends Databox records with a stable idempotency key and rejects redirects',async()=>{const f=mock({status:'success',data:{ingestionId:'i'}});await run(databox,'ingest_records',{datasetId:123,records:[{name:'A'}],idempotencyKey:'request-1'});expect(f.mock.calls[0][0]).toBe('https://api.databox.com/v2/datasets/123/data');expect(f.mock.calls[0][1].headers['x-api-key']).toBe('test-key');expect(f.mock.calls[0][1].headers['Idempotency-Key']).toBe('request-1');expect(f.mock.calls[0][1].redirect).toBe('manual');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({records:[{name:'A'}]});await expect(run(databox,'ingest_records',{datasetId:0,records:[{}],idempotencyKey:'request-1'})).rejects.toThrow('Dataset ID')})
 it('sends DataScope credentials in a header and changes status with documented fields',async()=>{const f=mock({status:'ok'});await run(datascope,'change_answer_status',{formName:'Safety',formCode:'A-1',statusId:7});expect(f.mock.calls[0][0]).toBe('https://www.mydatascope.com/api/external/change_state');expect(f.mock.calls[0][1].headers.Authorization).toBe('test-key');expect(f.mock.calls[0][1].redirect).toBe('manual');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({form_name:'Safety',form_code:'A-1',form_state_id:7})})
 it('uses one-indexed answer pagination and never includes key in the URL',async()=>{const f=mock([]);await run(datascope,'list_answers',{page:2,formId:4});expect(f.mock.calls[0][0]).toBe('https://www.mydatascope.com/api/external/v5/answers?limit=200&page=2&form_id=4');await expect(run(datascope,'list_answers',{page:0})).rejects.toThrow('Invalid page')})
})
