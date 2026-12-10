import { afterEach, expect, it, vi } from 'vitest'
import { nocrm } from '../../../packages/core/src/integrations/nocrm'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
it('requires a description before sending a lead and includes it when present', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response('{"id":1}', { status: 201 }))
  globalThis.fetch = fetchMock
  const action = (nocrm as any)._actions.create_lead
  const auth = { type: 'CUSTOM_AUTH', props: { subdomain: 'account', apiKey: 'secret' } }
  expect(action.props.description.required).toBe(true)
  for (const description of [undefined, '', '  ']) await expect(action.run({ auth, propsValue: { title: 'Lead', description } })).rejects.toThrow('description is required')
  expect(fetchMock).not.toHaveBeenCalled()
  await action.run({ auth, propsValue: { title: 'Lead', description: 'Name: Ada' } })
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ title: 'Lead', description: 'Name: Ada' })
})
