import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const unknown = { status: 'unknown', message: 'The request may have used tokens. Check provider usage before retrying.' }
const generate = createAction({
  name: 'generate_text', displayName: 'Generate Text', description: 'Send a prompt to MiniMax for text generation. Token usage can incur charges; check usage before retrying an uncertain request.', requireAuth: true,
  props: { prompt: Property.LongText({ displayName: 'Prompt', required: true }), model: Property.StaticDropdown({ displayName: 'Model', required: true, options: { options: [{ label: 'MiniMax M3.1 Flash', value: 'MiniMax-M3.1-Flash' }, { label: 'MiniMax M3', value: 'MiniMax-M3' }] } }), maxTokens: Property.Number({ displayName: 'Maximum Completion Tokens', description: 'Includes model thinking tokens.', required: true }) },
  async run(c) {
    const { prompt, model, maxTokens } = c.propsValue
    if (!prompt?.trim() || prompt.length > 20000 || !['MiniMax-M3.1-Flash', 'MiniMax-M3'].includes(model) || !Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 4096) throw new Error('Invalid prompt, model or token limit')
    const key = secretTextValue(c.auth)
    let r: Response
    try { r = await fetch('https://api.minimax.io/v1/chat/completions', { method: 'POST', redirect: 'manual', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_completion_tokens: maxTokens, stream: false }) }) } catch { return unknown }
    if (r.status >= 300 && r.status < 400) throw new Error(`MiniMax request failed (${r.status})`)
    if (!r.ok && r.status < 500) throw new Error(`MiniMax request failed (${r.status})`)
    if (!r.ok) return unknown
    try { const data = await r.json() as any; if (data?.base_resp?.status_code && data.base_resp.status_code !== 0) throw new Error('MiniMax reported an error'); const choice = data?.choices?.[0]; if (!choice || typeof choice.message?.content !== 'string') return unknown; return { status: 'completed', text: choice.message.content, finishReason: choice.finish_reason, usage: data.usage } } catch (e) { if (e instanceof Error && e.message === 'MiniMax reported an error') throw e; return unknown }
  },
})
export const legacyMinimax = createPiece({ displayName: 'MiniMax', description: 'Generate text using MiniMax models.', logoUrl: 'https://weavz.io/integrations/minimax.svg', authors: [], categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE], auth: PieceAuth.SecretText({ displayName: 'International API Key', required: true }), actions: [generate], triggers: [] })
