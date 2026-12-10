import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const text = (displayName: string, required = false) => Property.ShortText({ displayName, required })
const seg = (value: unknown) => { if (typeof value !== 'string' || !value.trim() || value === '.' || value === '..') throw new Error('ID is required.'); return encodeURIComponent(value) }
async function request(auth: unknown, path: string, method = 'GET', form?: Record<string, string>) {
  const response = await fetch(`https://api.chatwork.com/v2${path}`, { method, redirect: 'manual', headers: { 'X-ChatWorkToken': secretTextValue(auth), Accept: 'application/json', ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, ...(form ? { body: new URLSearchParams(form).toString() } : {}) })
  if (!response.ok) throw new Error(`Chatwork request failed (${response.status}).`)
  if (response.status === 204) return []
  return response.json()
}
const rooms = createAction({ name: 'list_rooms', displayName: 'List Rooms', description: 'List accessible chats.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/rooms') } })
const messages = createAction({ name: 'list_messages', displayName: 'List Messages', description: 'Get up to 100 recent messages using the force option.', requireAuth: true, props: { room_id: text('Room ID', true) }, async run(c) { return request(c.auth, `/rooms/${seg(c.propsValue.room_id)}/messages?force=1`) } })
const send = createAction({ name: 'send_message', displayName: 'Send Message', description: 'Send a message to a chat.', requireAuth: true, props: { room_id: text('Room ID', true), body: Property.LongText({ displayName: 'Message', required: true }) }, async run(c) { return request(c.auth, `/rooms/${seg(c.propsValue.room_id)}/messages`, 'POST', { body: c.propsValue.body }) } })
const update = createAction({ name: 'update_message', displayName: 'Update Message', description: 'Update a message you posted.', requireAuth: true, props: { room_id: text('Room ID', true), message_id: text('Message ID', true), body: Property.LongText({ displayName: 'Message', required: true }) }, async run(c) { return request(c.auth, `/rooms/${seg(c.propsValue.room_id)}/messages/${seg(c.propsValue.message_id)}`, 'PUT', { body: c.propsValue.body }) } })
const remove = createAction({ name: 'delete_message', displayName: 'Delete Message', description: 'Delete a message you posted.', requireAuth: true, props: { room_id: text('Room ID', true), message_id: text('Message ID', true) }, async run(c) { return request(c.auth, `/rooms/${seg(c.propsValue.room_id)}/messages/${seg(c.propsValue.message_id)}`, 'DELETE') } })
const tasks = createAction({ name: 'list_tasks', displayName: 'List Tasks', description: 'List tasks in a chat.', requireAuth: true, props: { room_id: text('Room ID', true) }, async run(c) { return request(c.auth, `/rooms/${seg(c.propsValue.room_id)}/tasks`) } })
export const chatwork = createPiece({ displayName: 'Chatwork', description: 'Manage chat messages and tasks.', logoUrl: 'https://weavz.io/integrations/chatwork.svg', authors: [], categories: [PieceCategory.COMMUNICATION], auth: PieceAuth.SecretText({ displayName: 'API Token', required: true }), actions: [rooms, messages, send, update, remove, tasks], triggers: [] })
