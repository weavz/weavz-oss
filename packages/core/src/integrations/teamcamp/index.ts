import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const unknown = { status: 'unknown', message: 'The comment may have been posted. Check the task before retrying to avoid duplicates.' }
const comment = createAction({
  name: 'post_comment', displayName: 'Post Task Comment',
  description: 'Post a comment to a task. Mentions may notify team members. Check the task before retrying an uncertain request.',
  requireAuth: true,
  props: { taskId: Property.ShortText({ displayName: 'Task ID', required: true }), content: Property.LongText({ displayName: 'Comment', required: true }) },
  async run(c) {
    const { taskId, content } = c.propsValue
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(taskId) || !content?.trim() || content.length > 10000) throw new Error('Invalid task ID or comment')
    const key = secretTextValue(c.auth)
    let r: Response
    try { r = await fetch(`https://api.teamcamp.app/v1.0/task/${taskId}/comments`, { method: 'POST', redirect: 'manual', headers: { apiKey: key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ content }) }) } catch { return unknown }
    if (r.status >= 300 && r.status < 400) throw new Error(`Teamcamp request failed (${r.status})`)
    if (!r.ok && r.status < 500) throw new Error(`Teamcamp request failed (${r.status})`)
    if (!r.ok) return unknown
    try { const data = await r.json() as { commentId?: unknown }; return typeof data.commentId === 'string' && data.commentId ? { status: 'posted', commentId: data.commentId } : unknown } catch { return unknown }
  },
})
export const teamcamp = createPiece({ displayName: 'Teamcamp', description: 'Post comments to Teamcamp tasks.', logoUrl: 'https://weavz.io/integrations/teamcamp.svg', authors: [], categories: [PieceCategory.PRODUCTIVITY], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [comment], triggers: [] })
