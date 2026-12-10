import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const unknown = { status: 'unknown', message: 'The request may have consumed credits. Check Cloro usage before retrying.' }
const monitor = createAction({
  name: 'monitor_chatgpt', displayName: 'Monitor ChatGPT Answer', description: 'Ask Cloro to collect a ChatGPT answer and sources. Successful requests consume credits; a timed-out request may also have completed. Check usage before retrying.', requireAuth: true,
  props: { prompt: Property.LongText({ displayName: 'Prompt', required: true }), country: Property.ShortText({ displayName: 'Country Code', description: 'Two-letter country code.', required: true }) },
  async run(c) {
    const { prompt, country } = c.propsValue
    if (!prompt?.trim() || prompt.length > 4000 || !/^[A-Za-z]{2}$/.test(country)) throw new Error('Invalid prompt or country code')
    const key = secretTextValue(c.auth)
    let r: Response
    try { r = await fetch('https://api.cloro.dev/v1/monitor/chatgpt', { method: 'POST', redirect: 'manual', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ prompt, country: country.toUpperCase() }) }) } catch { return unknown }
    if (r.status >= 300 && r.status < 400) throw new Error(`Cloro request failed (${r.status})`)
    if (!r.ok && r.status < 500) throw new Error(`Cloro request failed (${r.status})`)
    if (!r.ok) return unknown
    try { const data = await r.json() as { success?: unknown; result?: { text?: unknown; sources?: unknown } }; if (data?.success === false) return { status: 'failed' }; if (data?.success !== true || !data.result || typeof data.result !== 'object') return unknown; return { status: 'completed', text: data.result.text, sources: data.result.sources } } catch { return unknown }
  },
})
export const cloro = createPiece({ displayName: 'Cloro', description: 'Collect AI search answers and sources with Cloro.', logoUrl: 'https://weavz.io/integrations/cloro.svg', authors: [], categories: [PieceCategory.MARKETING], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [monitor], triggers: [] })
