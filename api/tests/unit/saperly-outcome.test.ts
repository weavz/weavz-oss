import { afterEach, expect, it, vi } from 'vitest'
import { saperly } from '../../../packages/core/src/integrations/saperly'
afterEach(()=>vi.unstubAllGlobals())
it('returns an unknown create outcome for network failure but fails reads',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('private details')))
 const auth={type:'SECRET_TEXT',secret_text:'key'}
 const result=await saperly.getAction('create_connection')!.run({auth,propsValue:{name:'Support',instructions:'Help'}} as never)
 expect(result).toEqual({status:'unknown',message:'The connection may have been created. Check Saperly before retrying.'})
 expect(JSON.stringify(result)).not.toContain('private')
 await expect(saperly.getAction('list_calls')!.run({auth,propsValue:{}} as never)).rejects.toThrow('Saperly request failed')
})
