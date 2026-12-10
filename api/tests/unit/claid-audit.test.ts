import { expect, it } from 'vitest'
import { claidAi } from '../../../packages/core/src/integrations/claid-ai'
it('discloses storage writes and access-bearing result URLs',()=>{for(const name of ['edit_image','start_async_edit']){const action=claidAi.getAction(name)!;expect(action.description).toContain('write to storage');expect(action.description).toContain('grant access')}const status=claidAi.getAction('get_edit_result')!;expect(status.description).toContain('echoes the original request');expect(status.description).toContain('grant access')})
