import { afterEach, expect, it, vi } from 'vitest'
import { renderform } from '../../../packages/core/src/integrations/renderform'
afterEach(() => vi.unstubAllGlobals())
it('warns without leaking an unreadable successful render response', async () => {
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,status:200,json:async()=>{throw new Error('sensitive response')}}))
  const action=renderform.getAction('render_template')!
  const result=await action.run({auth:{type:'SECRET_TEXT',secret_text:'key'},propsValue:{template:'t'}} as never)
  expect(result).toMatchObject({status:'unknown',message:expect.stringContaining('credits may have been charged')})
  expect(JSON.stringify(result)).not.toContain('sensitive response')
  expect(action.description).toContain('treat it as sensitive')
})
