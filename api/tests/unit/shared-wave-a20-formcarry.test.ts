import { afterEach, expect, it, vi } from 'vitest'
import { formcarry } from '../../../packages/core/src/integrations/formcarry'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
it('uses stored key securely, bounds pagination, and sends documented form data', async () => {
  const mock = vi.fn().mockResolvedValue(new Response('{"code":200,"type":"success","formUrl":"https://formcarry.com/s/123"}', { status: 200 })); globalThis.fetch = mock
  const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
  await (formcarry as any)._actions.create_form.run({ auth, propsValue: { name: 'My form' } })
  expect(mock.mock.calls[0][0]).toBe('https://formcarry.com/api/form')
  expect(mock.mock.calls[0][1].method).toBe('PUT')
  expect(mock.mock.calls[0][1].headers.api_key).toBe('test-key')
  expect(mock.mock.calls[0][1].redirect).toBe('manual')
  expect(mock.mock.calls[0][1].body).toBe('name=My+form')
  await expect((formcarry as any)._actions.list_submissions.run({ auth, propsValue: { formId: '../x', page: 1, limit: 25 } })).rejects.toThrow('Invalid form ID')
  await expect((formcarry as any)._actions.list_submissions.run({ auth, propsValue: { formId: 'abc', page: 1, limit: 51 } })).rejects.toThrow('Invalid page')
})
it('rejects provider errors returned inside successful HTTP responses', async () => {
  globalThis.fetch = vi.fn().mockResolvedValue(new Response('{"code":400,"type":"error"}', { status: 200 }))
  await expect((formcarry as any)._actions.delete_form.run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { formId: 'abc' } })).rejects.toThrow('Formcarry request failed')
})
