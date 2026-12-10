import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const latitude = Property.Number({ displayName: 'Latitude', required: true })
const longitude = Property.Number({ displayName: 'Longitude', required: true })
async function get(auth: unknown, endpoint: string, query: Record<string, unknown>) {
  const url = new URL(`https://api.api-ninjas.com/v1/${endpoint}`)
  for (const [k,v] of Object.entries(query)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v))
  const response = await fetch(url, { headers: { 'X-Api-Key': secretTextValue(auth), Accept: 'application/json' } , redirect: 'manual' }); if (response.status >= 300 && response.status < 400) throw new Error('Provider request redirected.');
  if (!response.ok) throw new Error(`API Ninjas request failed (${response.status})`)
  return response.json()
}
const geocode = createAction({ name: 'geocode', displayName: 'Geocode City', description: 'Find geographic coordinates for a city or town.', requireAuth: true, props: { city: Property.ShortText({ displayName: 'City', required: true }), state: Property.ShortText({ displayName: 'State', required: false }), country: Property.ShortText({ displayName: 'Country', required: false }) }, async run(c) { return get(c.auth, 'geocoding', c.propsValue) } })
const reverse = createAction({ name: 'reverse_geocode', displayName: 'Reverse Geocode', description: 'Find place information for coordinates.', requireAuth: true, props: { lat: latitude, lon: longitude }, async run(c) { return get(c.auth, 'reversegeocoding', c.propsValue) } })
const weather = createAction({ name: 'get_weather', displayName: 'Get Weather', description: 'Get current weather for coordinates.', requireAuth: true, props: { lat: latitude, lon: longitude }, async run(c) { return get(c.auth, 'weather', c.propsValue) } })
const forecast = createAction({ name: 'get_weather_forecast', displayName: 'Get Weather Forecast', description: 'Get forecast weather for coordinates.', requireAuth: true, props: { lat: latitude, lon: longitude }, async run(c) { return get(c.auth, 'weatherforecast', c.propsValue) } })
const air = createAction({ name: 'get_air_quality', displayName: 'Get Air Quality', description: 'Get air quality for coordinates.', requireAuth: true, props: { lat: latitude, lon: longitude }, async run(c) { return get(c.auth, 'airquality', c.propsValue) } })
const timezone = createAction({ name: 'get_timezone', displayName: 'Get Timezone', description: 'Get timezone and offset data by IANA timezone name.', requireAuth: true, props: { timezone: Property.ShortText({ displayName: 'Timezone', description: 'For example Europe/Berlin.', required: true }) }, async run(c) { return get(c.auth, 'timezone', c.propsValue) } })
export const apiNinjas = createPiece({ displayName: 'API Ninjas', description: 'Find geographic, weather, air-quality and timezone data.', logoUrl: 'https://weavz.io/integrations/api-ninjas.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [geocode,reverse,weather,forecast,air,timezone], triggers: [] })
