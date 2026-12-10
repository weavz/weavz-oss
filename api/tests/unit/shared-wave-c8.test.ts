import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatbotkit } from '../../../packages/core/src/integrations/chatbotkit'
import { chatwork } from '../../../packages/core/src/integrations/chatwork'
import { claidAi } from '../../../packages/core/src/integrations/claid-ai'

const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared integrations C8', () => {
  it('creates and completes a ChatBotKit conversation with a bearer token', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('{"id":"ok"}'))
    vi.stubGlobal('fetch', fetchMock)
    await chatbotkit.getAction('create_conversation')!.run({ auth, propsValue: { bot_id: 'bot-1' } } as never)
    expect(fetchMock).toHaveBeenCalledWith('https://api.chatbotkit.com/v1/conversation/create', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }), body: '{"botId":"bot-1"}' }))
    await chatbotkit.getAction('complete_conversation')!.run({ auth, propsValue: { conversation_id: 'a/b', message: 'hello' } } as never)
    expect(fetchMock).toHaveBeenLastCalledWith('https://api.chatbotkit.com/v1/conversation/a%2Fb/complete', expect.objectContaining({ body: '{"text":"hello"}' }))
  })
  it('sends Chatwork messages in the form body and handles empty message lists', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{"message_id":"1"}')).mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    await chatwork.getAction('send_message')!.run({ auth, propsValue: { room_id: '42', body: 'hello & bye' } } as never)
    expect(fetchMock).toHaveBeenCalledWith('https://api.chatwork.com/v2/rooms/42/messages', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'X-ChatWorkToken': 'test-key', 'Content-Type': 'application/x-www-form-urlencoded' }), body: 'body=hello+%26+bye' }))
    await expect(chatwork.getAction('list_messages')!.run({ auth, propsValue: { room_id: '42' } } as never)).resolves.toEqual([])
  })
  it('uses Claid async operations and validates task IDs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"data":{"id":1,"status":"ACCEPTED"}}'))
    vi.stubGlobal('fetch', fetchMock)
    await claidAi.getAction('start_async_edit')!.run({ auth, propsValue: { input: 'https://example.com/a.jpg', operations: { resizing: { width: 800 } } } } as never)
    expect(fetchMock).toHaveBeenCalledWith('https://api.claid.ai/v1/image/edit/async', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }), body: JSON.stringify({ input: 'https://example.com/a.jpg', operations: { resizing: { width: 800 } } }) }))
    await expect(claidAi.getAction('get_edit_result')!.run({ auth, propsValue: { task_id: '../x' } } as never)).rejects.toThrow('integer')
  })
  it('rejects dot path segments without making a request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(chatbotkit.getAction('get_conversation')!.run({ auth, propsValue: { conversation_id: '..' } } as never)).rejects.toThrow()
    await expect(chatwork.getAction('delete_message')!.run({ auth, propsValue: { room_id: '1', message_id: '.' } } as never)).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('does not return provider error bodies containing secrets', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('token=test-key', { status: 400 })))
    await expect(chatwork.getAction('list_rooms')!.run({ auth, propsValue: {} } as never)).rejects.toThrow('Chatwork request failed (400)')
  })
})
