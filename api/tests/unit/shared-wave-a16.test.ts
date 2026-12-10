import { afterEach, describe, expect, it, vi } from 'vitest'
import { eagleDoc } from '../../../packages/core/src/integrations/eagle-doc'
import { ecologi } from '../../../packages/core/src/integrations/ecologi'
import { edenAi } from '../../../packages/core/src/integrations/eden-ai'
import { elasticEmail } from '../../../packages/core/src/integrations/elastic-email'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>)=>p._actions[n].run({auth:{type:'SECRET_TEXT',secret_text:'test-key'},propsValue})
const mock=()=>{const f=vi.fn().mockImplementation(async()=>new Response('{"ok":true}',{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A16',()=>{
 it('uploads finance document in multipart with header auth',async()=>{const f=mock();await run(eagleDoc,'process_finance_document',{fileName:'a.pdf',content:btoa('PDF'),mimeType:'application/pdf'});expect(f.mock.calls[0][0]).toBe('https://de.eagle-doc.com/api/finance/v1/processing');expect(f.mock.calls[0][1].headers['api-key']).toBe('test-key');expect(f.mock.calls[0][1].body.get('file').name).toBe('a.pdf');expect(f.mock.calls[0][1].redirect).toBe('manual')})
 it('uses Ecologi test flag and stable purchase idempotency key',async()=>{const f=mock();await run(ecologi,'purchase_trees',{number:3,test:true,idempotencyKey:'purchase-1'});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');expect(f.mock.calls[0][1].headers['Idempotency-Key']).toBe('purchase-1');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({number:3,test:true});await expect(run(ecologi,'purchase_trees',{number:0,test:false,idempotencyKey:'x'})).rejects.toThrow('Number');await expect(run(ecologi,'purchase_trees',{number:1,idempotencyKey:'x'})).rejects.toThrow('test mode')})
 it('calls Eden v3 chat using bearer auth',async()=>{const f=mock();await run(edenAi,'chat_completion',{model:'provider/model',prompt:'Hello'});expect(f.mock.calls[0][0]).toBe('https://api.edenai.run/v3/chat/completions');expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');expect(JSON.parse(f.mock.calls[0][1].body).stream).toBe(false)})
 it('sends transactional email with documented JSON and key header',async()=>{const f=mock();await run(elasticEmail,'send_transactional_email',{from:'a@example.com',to:'b@example.com',subject:'Test',html:'<p>Hi</p>'});expect(f.mock.calls[0][0]).toBe('https://api.elasticemail.com/v4/emails/transactional');expect(f.mock.calls[0][1].headers['X-ElasticEmail-ApiKey']).toBe('test-key');expect(JSON.parse(f.mock.calls[0][1].body).Recipients.To).toEqual(['b@example.com']);expect(f.mock.calls[0][1].redirect).toBe('manual')})
})
