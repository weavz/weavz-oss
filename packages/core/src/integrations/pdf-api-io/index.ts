import { createAction,createPiece,PieceAuth,Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
async function req(auth:unknown,path:string,body?:object){const r=await fetch(`https://pdf-api.io/api/${path}`,{method:body?'POST':'GET',redirect:'manual',headers:{Authorization:`Bearer ${secretTextValue(auth)}`,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});if(!r.ok)throw new Error(`PDF-API.io request failed (${r.status}).`);return r.json()}
const list=createAction({name:'list_templates',displayName:'List Templates',description:'List available PDF templates and variables.',requireAuth:true,props:{},async run(c){return req(c.auth,'templates')}})
const MAX_PDF_BYTES = 10 * 1024 * 1024
const render=createAction({name:'render_pdf',displayName:'Render PDF',description:'Render a template and store the PDF as a managed file (up to 10 MiB). Provider quota or charges may apply.',requireAuth:true,props:{template_id:Property.ShortText({displayName:'Template ID',required:true}),data:Property.Json({displayName:'Template Data',required:true})},async run(c){
  const p=c.propsValue
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(p.template_id))throw new Error('Invalid template ID.')
  if(!p.data||typeof p.data!=='object'||Array.isArray(p.data))throw new Error('Template data must be an object.')
  const r=await fetch(`https://pdf-api.io/api/templates/${p.template_id}/pdf`,{method:'POST',redirect:'manual',headers:{Authorization:`Bearer ${secretTextValue(c.auth)}`,Accept:'application/pdf','Content-Type':'application/json'},body:JSON.stringify({data:p.data})})
  if(!r.ok){await r.body?.cancel().catch(()=>{});throw new Error(`PDF-API.io request failed (${r.status}).`)}
  if((r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='application/pdf'){await r.body?.cancel().catch(()=>{});throw new Error('PDF-API.io returned an unexpected content type.')}
  const declared=Number(r.headers.get('content-length'))
  if(declared>MAX_PDF_BYTES){await r.body?.cancel().catch(()=>{});throw new Error('Generated PDF exceeds the 10 MiB limit.')}
  if(!r.body)throw new Error('PDF-API.io returned an empty PDF.')
  const reader=r.body.getReader(),chunks:Uint8Array[]=[];let size=0
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>MAX_PDF_BYTES){await reader.cancel();throw new Error('Generated PDF exceeds the 10 MiB limit.')}chunks.push(part.value)}}finally{reader.releaseLock()}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
  if(size<5||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw new Error('PDF-API.io did not return a PDF.')
  const file=await c.files.write({fileName:'document.pdf',data:bytes as never,contentType:'application/pdf'} as never)
  return {file,sizeBytes:size,contentType:'application/pdf'}
}})
export const pdfApiIo=createPiece({displayName:'PDF-API.io',description:'Render PDFs from templates.',logoUrl:'https://weavz.io/integrations/pdf-api-io.svg',authors:[],categories:[PieceCategory.PRODUCTIVITY],auth:PieceAuth.SecretText({displayName:'API Token',required:true}),actions:[list,render],triggers:[]})
