import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
type Auth = { apiKey: string; applicationKey: string }
async function request(raw: unknown, suffix: string, extra: Record<string, string | number | undefined> = {}) {
  const auth = customAuthProps<Auth>(raw, 'Ambient Weather authentication')
  if (!auth?.apiKey || !auth?.applicationKey) throw new Error('Both Ambient Weather keys are required.')
  const url = new URL(`https://rt.ambientweather.net/v1/devices${suffix}`)
  url.searchParams.set('apiKey', auth.apiKey); url.searchParams.set('applicationKey', auth.applicationKey)
  for (const [k,v] of Object.entries(extra)) if (v !== undefined && v !== '') url.searchParams.set(k,String(v))
  const res = await fetch(url, { headers: { Accept:'application/json' } })
  const text = await res.text(); if (!res.ok) throw new Error(`Ambient Weather API error (${res.status}).`)
  try { return JSON.parse(text) } catch { throw new Error('Ambient Weather returned invalid JSON.') }
}
const devices = createAction({ name:'list_devices', displayName:'List Devices', description:'List weather stations and their latest readings.', requireAuth:true, props:{}, async run(c) { return request(c.auth,'') } })
const data = createAction({ name:'get_device_data', displayName:'Get Device Data', description:'Get historical weather observations, newest first. At most 288 records per request.', requireAuth:true, props:{ macAddress:Property.ShortText({ displayName:'Device MAC Address', required:true }), endDate:Property.ShortText({ displayName:'End Date', description:'UTC date or milliseconds since epoch.', required:false }), limit:Property.Number({ displayName:'Limit (1–288)', required:false }) }, async run(c) { const p=c.propsValue as { macAddress:string; endDate?:string; limit?:number }; if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(p.macAddress)) throw new Error('MAC address must have six hexadecimal octets.'); if (p.limit !== undefined && (!Number.isInteger(p.limit) || p.limit < 1 || p.limit > 288)) throw new Error('Limit must be between 1 and 288.'); return request(c.auth,`/${encodeURIComponent(p.macAddress)}`,{ endDate:p.endDate, limit:p.limit }) } })
export const ambientWeather = createPiece({ displayName:'Ambient Weather', description:'Read observations from Ambient Weather stations.', logoUrl:'https://weavz.io/integrations/ambient-weather.svg', authors:[], categories:[PieceCategory.PRODUCTIVITY], auth:PieceAuth.CustomAuth({ required:true, description:'Provide the account API key and Ambient Weather application key.', props:{ apiKey:PieceAuth.SecretText({ displayName:'API Key', required:true }), applicationKey:PieceAuth.SecretText({ displayName:'Application Key', required:true }) } }), actions:[devices,data], triggers:[] })
