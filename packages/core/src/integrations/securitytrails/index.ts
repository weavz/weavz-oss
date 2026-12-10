import { createAction,createPiece,PieceAuth,Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
function domain(s:string){if(s.length>253||!s.includes('.')||!s.split('.').every(x=>/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(x)))throw new Error('Enter a valid ASCII hostname without a trailing dot.');return s}
async function req(a:unknown,host:string,suffix:string){const r=await fetch(`https://api.securitytrails.com/v1/domain/${domain(host)}/${suffix}`,{redirect:'manual',headers:{APIKEY:secretTextValue(a),Accept:'application/json'}});if(!r.ok)throw new Error(`SecurityTrails request failed (${r.status}).`);return r.json()}
const hostname=Property.ShortText({displayName:'Hostname',required:true,description:'ASCII domain name without a trailing dot.'})
const subdomains=createAction({name:'list_subdomains',displayName:'List Subdomains',description:'Look up subdomains; requests use provider quota.',requireAuth:true,props:{hostname},async run(c){return req(c.auth,c.propsValue.hostname,'subdomains')}})
const associated=createAction({name:'find_associated_domains',displayName:'Find Associated Domains',description:'Find domains related to a hostname; requests use provider quota.',requireAuth:true,props:{hostname},async run(c){return req(c.auth,c.propsValue.hostname,'associated')}})
export const securitytrails=createPiece({displayName:'SecurityTrails',description:'Look up domain intelligence.',logoUrl:'https://weavz.io/integrations/securitytrails.svg',authors:[],categories:[PieceCategory.PRODUCTIVITY],auth:PieceAuth.SecretText({displayName:'API Key',required:true}),actions:[subdomains,associated],triggers:[]})
