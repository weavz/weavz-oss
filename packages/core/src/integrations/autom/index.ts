import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const query = Property.ShortText({ displayName: 'Search Query', required: true })
async function get(auth: unknown, path: string, params: Record<string, unknown> = {}) {
  const u = new URL(`https://api.autom.dev/v1/${path}`)
  for (const [k,v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v))
  const res = await fetch(u, { headers: { 'x-api-key': secretTextValue(auth), Accept: 'application/json' } , redirect: 'manual' }); if (res.status >= 300 && res.status < 400) throw new Error('Provider request redirected.');
  if (!res.ok) throw new Error(`Autom request failed (${res.status})`)
  return res.json()
}
const images = createAction({ name:'google_images', displayName:'Search Google Images', description:'Search images; this consumes provider credits.', requireAuth:true, props:{ query, gl:Property.ShortText({ displayName:'Country Code', required:false }), hl:Property.ShortText({ displayName:'Language Code', required:false }), page:Property.Number({ displayName:'Page', required:false }) }, async run(c) { return get(c.auth,'google/images',c.propsValue) } })
const finder = (name:string, displayName:string, endpoint:string) => createAction({ name, displayName, description:`Search supported Google ${displayName.toLowerCase()}.`, requireAuth:true, props:{ query }, async run(c) { return get(c.auth,`finder/${endpoint}`,c.propsValue) } })
const job = createAction({ name:'get_job', displayName:'Get Job', description:'Get an asynchronous job status and result.', requireAuth:true, props:{ id:Property.ShortText({displayName:'Job ID',required:true}) }, async run(c) { return get(c.auth,`jobs/${encodeURIComponent(c.propsValue.id)}`) } })
export const autom = createPiece({ displayName:'Autom', description:'Search engine data and metadata.', logoUrl:'https://weavz.io/integrations/autom.svg', authors:[], categories:[PieceCategory.PRODUCTIVITY], auth:PieceAuth.SecretText({displayName:'API Key',required:true}), actions:[images,finder('google_countries','Countries','google-countries'),finder('google_languages','Languages','google-languages'),finder('google_locations','Locations','google-locations'),job], triggers:[] })
