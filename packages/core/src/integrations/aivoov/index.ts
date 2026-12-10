import { secretTextValue } from '../auth-helpers'
import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const base = 'https://aivoov.com/api/v8'
async function request(auth: unknown, path: string, options: RequestInit = {}) {
  const response = await fetch(`${base}${path}`, { ...options, headers: { 'X-API-KEY': secretTextValue(auth), Accept: 'application/json', ...options.headers } , redirect: 'manual' }); if (response.status >= 300 && response.status < 400) throw new Error('Provider request redirected.');
  if (!response.ok) throw new Error(`AiVOOV API error (${response.status}): ${await response.text()}`)
  return response.json()
}
const voices = createAction({
  name: 'list_voices', displayName: 'List Voices', description: 'List available voice IDs, optionally filtered by language. AiVOOV documents a limit of 20 calls per day to this endpoint.', requireAuth: true,
  props: { language_code: Property.ShortText({ displayName: 'Language Code', description: 'Optional language code such as en-US.', required: false }) },
  async run(c) { const q = new URLSearchParams(); if (c.propsValue.language_code) q.set('language_code', c.propsValue.language_code); return request(c.auth, `/voices${q.size ? `?${q}` : ''}`) },
})
const createAudio = createAction({
  name: 'create_audio', displayName: 'Create Audio', description: 'Generate speech from text with a selected voice. This consumes AiVOOV character credits and returns base64 audio.', requireAuth: true,
  props: {
    voice_id: Property.ShortText({ displayName: 'Voice ID', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
    pitch: Property.Number({ displayName: 'Pitch', description: 'Optional pitch adjustment from -50 to 50.', required: false }),
    speaking_rate: Property.Number({ displayName: 'Speaking Rate', description: 'Optional speaking rate from 20 to 200.', required: false }),
    volume: Property.Number({ displayName: 'Volume', description: 'Optional volume adjustment from -40 to 40.', required: false }),
  },
  async run(c) {
    const p = c.propsValue
    for (const [name, value, min, max] of [['pitch', p.pitch, -50, 50], ['speaking_rate', p.speaking_rate, 20, 200], ['volume', p.volume, -40, 40]] as const) {
      if (value !== undefined && (!Number.isInteger(value) || value < min || value > max)) throw new Error(`${name} must be an integer between ${min} and ${max}.`)
    }
    const body = new URLSearchParams()
    body.append('voice_id[]', p.voice_id); body.append('transcribe_text[]', p.text)
    if (p.pitch !== undefined) body.append('transcribe_ssml_pitch_rate[]', String(p.pitch))
    if (p.speaking_rate !== undefined) body.append('transcribe_ssml_spk_rate[]', String(p.speaking_rate))
    if (p.volume !== undefined) body.append('transcribe_ssml_volume[]', String(p.volume))
    return request(c.auth, '/create', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() })
  },
})
export const aivoov = createPiece({ displayName: 'AiVOOV', description: 'List voices and generate spoken audio from text.', logoUrl: 'https://weavz.io/integrations/aivoov.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [voices, createAudio], triggers: [] })
