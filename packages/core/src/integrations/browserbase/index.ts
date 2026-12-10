import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
type P=Record<string,unknown>
function safe(value:unknown):unknown {
 if (Array.isArray(value)) return value.map(safe)
 if (!value || typeof value !== 'object') throw new Error('Browserbase returned an invalid session.')
 const p = value as P
 return Object.fromEntries(['id','createdAt','updatedAt','projectId','startedAt','endedAt','expiresAt','status','proxyBytes','keepAlive','contextId','region'].filter(key => p[key] === null || ['string','number','boolean'].includes(typeof p[key])).map(key => [key,p[key]]))
}
async function call(auth:unknown,path:string,method='GET',body?:P) { const r=await fetch(`https://api.browserbase.com/v1${path}`,{method,redirect:'manual',headers:{'X-BB-API-Key':secretTextValue(auth),Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});if(!r.ok)throw new Error(`Browserbase request failed (${r.status}).`);const raw=await r.text();if(!raw)return {success:true};try{return safe(JSON.parse(raw))}catch{throw new Error('Browserbase returned invalid JSON.')} }
const t=(displayName:string,required=false)=>Property.ShortText({displayName,required})
const id=(v:unknown)=>{if(typeof v!=='string'||!v.trim()||v==='.'||v==='..')throw new Error('Session ID is required.');return encodeURIComponent(v)}
const list=createAction({name:'list_sessions',displayName:'List Sessions',description:'List browser sessions.',requireAuth:true,props:{},async run(c){return call(c.auth,'/sessions')}})
const get=createAction({name:'get_session',displayName:'Get Session',description:'Get session status; access URLs are not returned.',requireAuth:true,props:{session_id:t('Session ID',true)},async run(c){return call(c.auth,`/sessions/${id(c.propsValue.session_id)}`)}})
const create=createAction({name:'create_session',displayName:'Create Session',description:'Start a managed browser session; consumes browser usage. Connection URLs are not returned.',requireAuth:true,props:{projectId:t('Project ID')},async run(c){return call(c.auth,'/sessions','POST',c.propsValue)}})
const release=createAction({name:'release_session',displayName:'Release Session',description:'Request termination of a session to stop additional browser charges.',requireAuth:true,props:{session_id:t('Session ID',true)},async run(c){return call(c.auth,`/sessions/${id(c.propsValue.session_id)}`,'POST',{status:'REQUEST_RELEASE'})}})
export const browserbase=createPiece({displayName:'Browserbase',description:'Manage hosted browser sessions.',logoUrl:'https://weavz.io/integrations/browserbase.svg',authors:[],categories:[PieceCategory.PRODUCTIVITY],auth:PieceAuth.SecretText({displayName:'API Key',required:true}),actions:[list,get,create,release],triggers:[]})
