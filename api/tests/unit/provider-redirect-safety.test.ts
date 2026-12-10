import { afterEach, expect, it, vi } from 'vitest'
import { cats } from '../../../packages/core/src/integrations/cats'
import { centralstationcrm } from '../../../packages/core/src/integrations/centralstationcrm'
import { chartmogul } from '../../../packages/core/src/integrations/chartmogul'
import { clearout } from '../../../packages/core/src/integrations/clearout'
import { clickmeeting } from '../../../packages/core/src/integrations/clickmeeting'
import { codemagic } from '../../../packages/core/src/integrations/codemagic'
afterEach(() => vi.unstubAllGlobals())
it('disallows redirects for credential-bearing requests', async () => {
 const fetchMock=vi.fn().mockImplementation(async()=>new Response('{}'));vi.stubGlobal('fetch',fetchMock)
 const cases=[[cats,'list_candidates',{}],[centralstationcrm,'list_people',{account:'example'}],[chartmogul,'list_customers',{}],[clearout,'verify_email',{email:'test@example.com'}],[codemagic,'cancel_build',{buildId:'a'}]] as const
 for(const [piece,action,propsValue] of cases)await piece.getAction(action)!.run({auth:{type:'SECRET_TEXT',secret_text:'secret'},propsValue} as never)
 fetchMock.mockResolvedValueOnce(new Response('[]'))
 await clickmeeting.getAction('list_rooms')!.run({auth:{type:'SECRET_TEXT',secret_text:'secret'},propsValue:{status:'active'}} as never)
 expect(fetchMock).toHaveBeenCalledTimes(6)
 for(const [,options] of fetchMock.mock.calls)expect(options.redirect).toBe('manual')
})

it('rejects redirect statuses before reading provider bodies', async () => {
 const body = vi.fn(); const f = vi.fn().mockResolvedValue({ status: 302, ok: false, text: body, json: body }); vi.stubGlobal('fetch', f)
 const cases = [[cats, 'list_candidates', {}], [centralstationcrm, 'list_people', { account: 'example' }], [chartmogul, 'list_customers', {}], [clearout, 'verify_email', { email: 'a@example.com' }], [codemagic, 'cancel_build', { buildId: 'a' }], [clickmeeting, 'list_rooms', { status: 'active' }]] as const
 for (const [piece, action, propsValue] of cases) await expect(piece.getAction(action)!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'secret' }, propsValue } as never)).rejects.toThrow('redirected')
 expect(f).toHaveBeenCalledTimes(cases.length); expect(body).not.toHaveBeenCalled()
})
