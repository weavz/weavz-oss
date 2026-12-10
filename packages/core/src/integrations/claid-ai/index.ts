import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type Body = Record<string, unknown>
async function request(auth: unknown, path: string, body?: Body) {
  const response = await fetch(`https://api.claid.ai/v1${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  if (!response.ok) throw new Error(`Claid request failed (${response.status}).`)
  return response.json()
}
const imageProps = { input: Property.ShortText({ displayName: 'Image URL or Storage URI', required: true }), operations: Property.Json({ displayName: 'Image Operations', description: 'Provider operations object, such as resizing and restorations.', required: true }), output: Property.Json({ displayName: 'Output Options', description: 'Provider output settings may write the image to a configured storage destination.', required: false }) }
function imageAction(name: string, displayName: string, path: string) { return createAction({ name, displayName, description: 'Edit an image using provider operations; consumes API credits. Output settings may write to storage. Returned temporary URLs can grant access to the image.', requireAuth: true, props: imageProps, async run(c) { const { input, operations, output } = c.propsValue; if (!operations || typeof operations !== 'object' || Array.isArray(operations)) throw new Error('Operations must be an object.'); return request(c.auth, path, { input, operations, ...(output != null ? { output } : {}) }) } }) }
const status = createAction({ name: 'get_edit_result', displayName: 'Get Async Edit Result', description: 'Get the status and result of an async image edit. The response echoes the original request and may contain temporary URLs that grant access to images.', requireAuth: true, props: { task_id: Property.ShortText({ displayName: 'Task ID', required: true }) }, async run(c) { const task = c.propsValue.task_id; if (!/^\d+$/.test(task)) throw new Error('Task ID must be an integer.'); return request(c.auth, `/image/edit/async/${task}`) } })
export const claidAi = createPiece({ displayName: 'Claid AI', description: 'Enhance and edit images.', logoUrl: 'https://weavz.io/integrations/claid-ai.svg', authors: [], categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [imageAction('edit_image', 'Edit Image', '/image/edit'), imageAction('start_async_edit', 'Start Async Image Edit', '/image/edit/async'), status], triggers: [] })
