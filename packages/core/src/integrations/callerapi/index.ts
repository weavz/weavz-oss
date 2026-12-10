import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
async function req(auth:unknown,path:string){const res=await fetch(`https://api.callerapi.com${path}`,{headers:{'x-auth':secretTextValue(auth),Accept:'application/json'}});if(!res.ok)throw new Error(`CallerAPI error (${res.status})`);return res.json()}
const phone=()=>Property.ShortText({displayName:'Phone Number',description:'International number with country code.',required:true})
function number(v:string){if(!/^\+?[1-9]\d{1,14}$/.test(v))throw new Error('Provide a valid international phone number.');return encodeURIComponent(v)}
const account=createAction({name:'get_account',displayName:'Get Account Balance',description:'Get account credit balance.',requireAuth:true,props:{},async run(c){return req(c.auth,'/api/me')}})
const lookup=createAction({name:'lookup_number',displayName:'Lookup Number',description:'Get spam score and HLR information for a phone number; credits may apply.',requireAuth:true,props:{phone:phone()},async run(c){return req(c.auth,`/api/lookup/${number(c.propsValue.phone)}`)}})
const ported=createAction({name:'get_ported_date',displayName:'Get Ported Date',description:'Get the last port date for a phone number. This consumes credits.',requireAuth:true,props:{phone:phone()},async run(c){return req(c.auth,`/api/ported/${number(c.propsValue.phone)}`)}})
export const callerapi=createPiece({displayName:'CallerAPI',description:'Look up phone numbers and fraud signals.',logoUrl:'https://weavz.io/integrations/callerapi.svg',authors:[],categories:[PieceCategory.PRODUCTIVITY],auth:PieceAuth.SecretText({displayName:'API Key',required:true}),actions:[account,lookup,ported],triggers:[]})
