import {afterEach,describe,expect,it,vi} from 'vitest'
import {pexels} from '../../../packages/core/src/integrations/pexels'
import {photoroom} from '../../../packages/core/src/integrations/photoroom'
import {piloterr} from '../../../packages/core/src/integrations/piloterr'
import {pinata} from '../../../packages/core/src/integrations/pinata'
const original=globalThis.fetch, auth={type:'SECRET_TEXT',secret_text:'secret-key'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const cases=[
 {piece:pexels,action:'search_photos',propsValue:{query:'trees',perPage:4},url:'https://api.pexels.com/v1/search?query=trees&per_page=4',header:'Authorization',value:'secret-key'},
 {piece:piloterr,action:'google_search',propsValue:{query:'trees'},url:'https://api.piloterr.com/v2/google/search?query=trees',header:'x-api-key',value:'secret-key'},
 {piece:pinata,action:'upload_file',propsValue:{network:'private',filename:'x.txt',base64:'SGk='},url:'https://uploads.pinata.cloud/v3/files',header:'Authorization',value:'Bearer secret-key'},
 {piece:photoroom,action:'remove_background',propsValue:{base64:'SGk=',imageType:'png'},url:'https://sdk.photoroom.com/v1/segment',header:'x-api-key',value:'secret-key'},
]
describe('Shared wave A40',()=>{
 for(const x of cases){
  it(`${x.action} sends stored auth and expected request`,async()=>{const f=vi.fn().mockResolvedValue(x.piece===photoroom?new Response(new Uint8Array([1,2]),{headers:{'content-type':'image/png'}}):new Response('{"data":{"id":"f1","cid":"cid1"}}'));globalThis.fetch=f;const write=vi.fn().mockResolvedValue('file-url');await (x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue,files:{write}});const [url,o]=f.mock.calls[0];expect(url).toBe(x.url);expect(o.headers[x.header]).toBe(x.value);expect(o.redirect).toBe('manual');if(x.piece===pinata){expect(o.body.get('network')).toBe('private');expect(await o.body.get('file').text()).toBe('Hi')}if(x.piece===photoroom){expect(await o.body.get('image_file').text()).toBe('Hi');expect(Array.from(write.mock.calls[0][0].data)).toEqual([1,2])}})
  it(`${x.action} rejects redirects before body processing`,async()=>{const r=new Response(null,{status:302});const j=vi.spyOn(r,'json');const a=vi.spyOn(r,'arrayBuffer');globalThis.fetch=vi.fn().mockResolvedValue(r);await expect((x.piece as any)._actions[x.action].run({auth,propsValue:x.propsValue,files:{write:vi.fn()}})).rejects.toThrow('302');expect(j).not.toHaveBeenCalled();expect(a).not.toHaveBeenCalled()})
 }
 it('rejects malformed input before network requests',async()=>{const f=vi.fn();globalThis.fetch=f;await expect((pinata as any)._actions.upload_file.run({auth,propsValue:{network:'public',filename:'x',base64:'bad!'}})).rejects.toThrow();await expect((pexels as any)._actions.search_photos.run({auth,propsValue:{query:'trees',perPage:81}})).rejects.toThrow();expect(f).not.toHaveBeenCalled()})
 it('rejects non-image PhotoRoom responses',async()=>{globalThis.fetch=vi.fn().mockResolvedValue(new Response('{}',{headers:{'content-type':'application/json'}}));await expect((photoroom as any)._actions.remove_background.run({auth,propsValue:{base64:'SGk=',imageType:'png'},files:{write:vi.fn()}})).rejects.toThrow('unexpected content type')})
})
