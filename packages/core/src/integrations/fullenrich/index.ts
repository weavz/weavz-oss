import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const auth=PieceAuth.SecretText({displayName:'API Key',required:true})
const uuid=(v:string)=>{if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v))throw new Error('Valid enrichment UUID required.');return v}
const unknown = () => ({ status: 'unknown', message: 'The enrichment may have started and consumed credits. Check FullEnrich before retrying.' })
async function request(authValue: unknown, path: string, body?: object) {
  const key = secretTextValue(authValue)
  let r: Response
  try {
    r = await fetch(`https://app.fullenrich.com/api/v2/${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  } catch {
    if (body) return unknown()
    throw new Error('FullEnrich request failed.')
  }
  if (body && r.status >= 500) return unknown()
  if (!r.ok) throw new Error(`FullEnrich request failed (${r.status}).`)
  let result: unknown
  try { result = await r.json() } catch {
    if (body) return unknown()
    throw new Error('Unexpected FullEnrich response.')
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    if (body) return unknown()
    throw new Error('Unexpected FullEnrich response.')
  }
  if (body) {
    const enrichment = (result as { enrichment_id?: unknown }).enrichment_id
    if (typeof enrichment !== 'string') return unknown()
    try { return { enrichment_id: uuid(enrichment), status: 'processing_pending' } } catch { return unknown() }
  }
  const redact = (v: unknown): unknown => {
    if (typeof v === 'string') return v.split(key).join('[redacted]')
    if (Array.isArray(v)) return v.map(redact)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.split(key).join('[redacted]'), redact(x)]))
    return v
  }
  return redact(result)
}
const start=createAction({name:'enrich_work_email',displayName:'Find Work Email',description:'Start work-email enrichment for one business contact. Processing is asynchronous, sends personal data to FullEnrich, and can consume credits.',requireAuth:true,props:{first_name:Property.ShortText({displayName:'First Name',required:true}),last_name:Property.ShortText({displayName:'Last Name',required:true}),domain:Property.ShortText({displayName:'Company Domain',required:true})},async run(c){const p=c.propsValue;if(!p.first_name.trim()||!p.last_name.trim()||!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(p.domain))throw new Error('Valid name and company domain required.');return request(c.auth,'contact/enrich/bulk',{name:`${p.first_name} ${p.last_name}`,data:[{first_name:p.first_name,last_name:p.last_name,domain:p.domain,enrich_fields:['contact.work_emails']}]})}})
const get=createAction({name:'get_enrichment',displayName:'Get Enrichment Result',description:'Get a previously started enrichment. Results can contain personal data and may be incomplete until finished.',requireAuth:true,props:{enrichment_id:Property.ShortText({displayName:'Enrichment ID',required:true})},async run(c){return request(c.auth,`contact/enrich/bulk/${uuid(c.propsValue.enrichment_id)}`)}})
export const fullenrich=createPiece({displayName:'FullEnrich',description:'Find business contact information.',logoUrl:'https://weavz.io/integrations/fullenrich.svg',authors:[],categories:[PieceCategory.MARKETING],auth,actions:[start,get],triggers:[]})
