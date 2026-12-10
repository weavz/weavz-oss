import { afterEach, expect, it, vi } from 'vitest'
import { celigo } from '../../../packages/core/src/integrations/celigo'
const auth = { type: 'SECRET_TEXT', secret_text: 'private-key' }
afterEach(() => vi.restoreAllMocks())
it('uses the selected fixed regional host and returns only safe flow metadata', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ _id: 'flow1', name: 'Flow', disabled: false, pageGenerators: [{ password: 'secret' }], token: 'secret' })))
  const result = await (celigo as any)._actions.get_flow.run({ auth, propsValue: { region: 'EU', flowId: 'flow1' } })
  expect(f.mock.calls[0][0]).toBe('https://api.eu.integrator.io/v1/flows/flow1'); expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { Authorization: 'Bearer private-key' } })
  expect(result).toMatchObject({ id: 'flow1', name: 'Flow', disabled: false }); expect(JSON.stringify(result)).not.toContain('secret')
})
it('rejects attacker host and invalid flow ID before fetch', async () => {
  const f = vi.spyOn(globalThis, 'fetch'); const action = (celigo as any)._actions.get_flow
  await expect(action.run({ auth, propsValue: { region: '__proto__', flowId: 'f' } })).rejects.toThrow()
  await expect(action.run({ auth, propsValue: { region: 'US', flowId: '../f' } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled()
})
it('rejects redirects before parsing and refuses malformed metadata', async () => {
  const json = vi.fn(); vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({ status: 302, ok: false, json } as any).mockResolvedValueOnce(new Response('{"name":"no-id"}'))
  const action = (celigo as any)._actions.get_flow, c = { auth, propsValue: { region: 'CA', flowId: 'f' } }
  await expect(action.run(c)).rejects.toThrow('302'); expect(json).not.toHaveBeenCalled(); await expect(action.run(c)).rejects.toThrow('Invalid Celigo flow response')
})
