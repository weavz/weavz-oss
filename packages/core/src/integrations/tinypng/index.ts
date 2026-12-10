import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const shrink=createAction({name:'compress_url',displayName:'Compress Image from URL',description:'Compress an image hosted at a URL. Compress and save a managed image file up to 10 MiB. Each upload may consume quota. If download fails, the temporary output URL is returned for recovery and should be protected.',requireAuth:true,props:{url:Property.ShortText({displayName:'Image URL',required:true})},async run(c){let u:URL;try{u=new URL(c.propsValue.url)}catch{throw new Error('Valid HTTP URL required.')}if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw new Error('Valid HTTP URL required.');const key=secretTextValue(c.auth);if(!/^[\x21-\x7e]+$/.test(key))throw new Error('Invalid API key.');let r:Response;try{r=await fetch('https://api.tinify.com/shrink',{method:'POST',redirect:'manual',headers:{Authorization:`Basic ${btoa(`api:${key}`)}`,'Content-Type':'application/json'},body:JSON.stringify({source:{url:u.href}})})}catch{throw new Error('Compression outcome unknown; quota may have been consumed.')}if(!r.ok)throw new Error(`Compression failed (${r.status}); quota may have been consumed.`);let d:{output?:{url?:unknown,size?:unknown,type?:unknown,width?:unknown,height?:unknown}};try{d=await r.json()}catch{throw new Error('Compression outcome unknown; quota may have been consumed.')}if(typeof d?.output?.url!=='string')throw new Error('Compression outcome unknown; quota may have been consumed.');let out:URL;try{out=new URL(d.output.url)}catch{throw new Error('Unexpected output URL; quota may have been consumed.')}if(out.protocol!=='https:'||out.host!=='api.tinify.com'||!/^\/output\/[a-zA-Z0-9_-]{1,128}$/.test(out.pathname)||out.search||out.hash||out.username||out.password)throw new Error('Unexpected output URL; quota may have been consumed.');
const metadata={output_url:out.href,size:d.output.size,type:d.output.type,width:d.output.width,height:d.output.height}
// Compression has succeeded; download failures must not invite another paid compression.
try {
 const download=await fetch(out.href,{redirect:'manual',headers:{Authorization:`Basic ${btoa(`api:${key}`)}`}})
 if(!download.ok){await download.body?.cancel().catch(()=>{});throw new Error('download failed')}
 const contentType=(download.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()
 const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/avif':'avif','image/jxl':'jxl'}
 if(!extensions[contentType]||!download.body){await download.body?.cancel().catch(()=>{});throw new Error('unexpected image')}
 const max=10*1024*1024
 if(Number(download.headers.get('content-length'))>max){await download.body.cancel().catch(()=>{});throw new Error('too large')}
 const reader=download.body.getReader(),chunks:Uint8Array[]=[];let size=0
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>max){await reader.cancel();throw new Error('too large')}chunks.push(part.value)}}finally{reader.releaseLock()}
 if(!size)throw new Error('empty image')
 const data=new Uint8Array(size);let offset=0;for(const part of chunks){data.set(part,offset);offset+=part.length}
 const file=await c.files.write({fileName:`compressed.${extensions[contentType]}`,data:data as never,contentType} as never)
 return {...metadata,file,sizeBytes:size,contentType}
}catch{return {...metadata,warning:'Compression succeeded, but the managed file could not be saved. Use the temporary output URL with your Tinify API key; check the existing result before retrying compression.'}}}})
export const tinypng=createPiece({displayName:'TinyPNG',description:'Compress images with the Tinify API.',logoUrl:'https://weavz.io/integrations/tinypng.svg',authors:[],categories:[PieceCategory.PRODUCTIVITY],auth:PieceAuth.SecretText({displayName:'API Key',required:true}),actions:[shrink],triggers:[]})
