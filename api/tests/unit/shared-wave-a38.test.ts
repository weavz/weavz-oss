import {afterEach,describe,expect,it,vi} from 'vitest'
import {onlyofficeDocspace} from '../../../packages/core/src/integrations/onlyoffice-docspace'
import {opensea} from '../../../packages/core/src/integrations/opensea'
import {ocrWebService} from '../../../packages/core/src/integrations/ocr-web-service'
const original=globalThis.fetch
const cases=[
 {piece:onlyofficeDocspace,action:'create_room',auth:{type:'CUSTOM_AUTH',props:{tenant:'acme',apiKey:'secret'}},propsValue:{title:'Project',roomType:2},url:'https://acme.onlyoffice.com/api/2.0/files/rooms',header:'Authorization',value:'Bearer secret'},
 {piece:opensea,action:'get_collection_stats',auth:{type:'SECRET_TEXT',secret_text:'secret'},propsValue:{slug:'collection-1'},url:'https://api.opensea.io/api/v2/collections/collection-1/stats',header:'X-API-KEY',value:'secret'},
 {piece:ocrWebService,action:'recognize_document',auth:{type:'CUSTOM_AUTH',props:{username:'user',licenseCode:'secret'}},propsValue:{base64:'SGk='},url:'https://www.ocrwebservice.com/restservices/processDocument?gettext=true',header:'Authorization',value:`Basic ${btoa('user:secret')}`},
]
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
describe('Shared wave A38',()=>{
 for(const x of cases){
  it(`${x.action} sends documented request and stored credential`,async()=>{const f=vi.fn().mockResolvedValue(new Response('{"OCRText":[["Hi"]],"OutputFileUrl":"http://untrusted"}'));globalThis.fetch=f;const result=await (x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.piece===onlyofficeDocspace)expect(JSON.parse(o.body)).toEqual({title:'Project',roomType:2});if(x.piece===ocrWebService){expect(Array.from(o.body)).toEqual([72,105]);expect(result.OutputFileUrl).toBeUndefined()}})
  it(`${x.action} rejects a redirect before reading response`,async()=>{const r=new Response(null,{status:302});const j=vi.spyOn(r,'json');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth:x.auth,propsValue:x.propsValue})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled()})
 }
 it('rejects non-provider tenant, traversal and malformed base64 before network',async()=>{const f=vi.fn();globalThis.fetch=f;await expect((onlyofficeDocspace as any)._actions.list_rooms.run({auth:{type:'CUSTOM_AUTH',props:{tenant:'evil.com',apiKey:'x'}},propsValue:{}})).rejects.toThrow();await expect((opensea as any)._actions.get_collection.run({auth:{type:'SECRET_TEXT',secret_text:'x'},propsValue:{slug:'../events'}})).rejects.toThrow();await expect((ocrWebService as any)._actions.recognize_document.run({auth:cases[2].auth,propsValue:{base64:'!!'}})).rejects.toThrow();expect(f).not.toHaveBeenCalled()})
 it('treats OCR provider errors in success responses as failures',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('{"ErrorMessage":"bad file"}'));await expect((ocrWebService as any)._actions.get_account.run({auth:cases[2].auth,propsValue:{}})).rejects.toThrow('could not process')})
})
