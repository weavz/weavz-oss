import {afterEach,describe,expect,it,vi} from 'vitest'
import {ntfy} from '../../../packages/core/src/integrations/ntfy'
import {nusii} from '../../../packages/core/src/integrations/nusii'
import {nylas} from '../../../packages/core/src/integrations/nylas'
import {ocrSpace} from '../../../packages/core/src/integrations/ocr-space'
const original=globalThis.fetch
const auth={type:'SECRET_TEXT',secret_text:'test-secret'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:ntfy,action:'publish_message',propsValue:{topic:'private_topic',message:'hello'},url:'https://ntfy.sh/',header:'Authorization',value:'Bearer test-secret',body:{topic:'private_topic',message:'hello'}},
 {piece:nusii,action:'create_client',propsValue:{email:'client@example.com',name:'Alex'},url:'https://app.nusii.com/api/v2/clients',header:'Authorization',value:'Token token=test-secret',body:{client:{email:'client@example.com',name:'Alex'}}},
 {piece:nylas,action:'send_message',propsValue:{region:'eu',grantId:'grant-1',to:'to@example.com',subject:'Hello',body:'Text'},url:'https://api.eu.nylas.com/v3/grants/grant-1/messages/send',header:'Authorization',value:'Bearer test-secret',body:{to:[{email:'to@example.com'}],subject:'Hello',body:'Text',is_plaintext:true}},
 {piece:ocrSpace,action:'extract_text_from_url',propsValue:{url:'https://example.com/file.pdf',language:'eng'},url:'https://api.ocr.space/parse/image',header:'apikey',value:'test-secret'},
]
describe('Shared wave A37',()=>{
 for(const x of cases){
  it(`${x.action} sends the documented request`,async()=>{const f=vi.fn().mockResolvedValue(new Response('{}'));globalThis.fetch=f;await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.body)expect(JSON.parse(o.body)).toEqual(x.body);if(x.piece===ocrSpace)expect(new URLSearchParams(o.body).get('url')).toBe('https://example.com/file.pdf')})
  it(`${x.action} rejects redirects before body processing`,async()=>{const r=new Response(null,{status:302});const j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})
 }
 it('treats OCR processing errors as failures',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('{"IsErroredOnProcessing":true}'));await expect((ocrSpace as any)._actions.extract_text_from_url.run({auth,propsValue:{url:'https://example.com/file.pdf'}})).rejects.toThrow('could not process')})
 it('rejects invalid region and document URL before fetch',async()=>{const f=vi.fn();globalThis.fetch=f;await expect((nylas as any)._actions.list_messages.run({auth,propsValue:{region:'evil',grantId:'id'}})).rejects.toThrow();await expect((ocrSpace as any)._actions.extract_text_from_url.run({auth,propsValue:{url:'https://user:pass@example.com/file'}})).rejects.toThrow();expect(f).not.toHaveBeenCalled()})
})
