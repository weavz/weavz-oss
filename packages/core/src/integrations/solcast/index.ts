import { createAction,createPiece,PieceAuth,Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
async function req(a:unknown,id:string,path:string){if(!/^[a-zA-Z0-9_-]{1,128}$/.test(id))throw new Error('Invalid rooftop site ID.');const r=await fetch(`https://api.solcast.com.au/rooftop_sites/${id}/${path}?format=json`,{redirect:'manual',headers:{Authorization:`Bearer ${secretTextValue(a)}`,Accept:'application/json'}});if(!r.ok)throw new Error(`Solcast request failed (${r.status}).`);return r.json()}
const site=Property.ShortText({displayName:'Hobbyist Rooftop Site ID',required:true})
const forecast=createAction({name:'get_forecasts',displayName:'Get Rooftop Forecasts',description:'Get PV forecasts for a registered hobbyist site.',requireAuth:true,props:{site_id:site},async run(c){return req(c.auth,c.propsValue.site_id,'forecasts')}})
const actual=createAction({name:'get_estimated_actuals',displayName:'Get Rooftop Estimated Actuals',description:'Get recent estimated PV output for a registered hobbyist site.',requireAuth:true,props:{site_id:site},async run(c){return req(c.auth,c.propsValue.site_id,'estimated_actuals')}})
export const solcast=createPiece({displayName:'Solcast',description:'Get hobbyist rooftop solar estimates and forecasts.',logoUrl:'https://weavz.io/integrations/solcast.svg',authors:[],categories:[PieceCategory.PRODUCTIVITY],auth:PieceAuth.SecretText({displayName:'API Key',required:true}),actions:[forecast,actual],triggers:[]})
