import { expect,it } from 'vitest'
import { search1api } from '../../../packages/core/src/integrations/search1api'
it('describes usage as remaining credit balance',()=>{
 const action=search1api.getAction('get_usage')!
 expect(action.description).toContain('remaining credit balance')
})
