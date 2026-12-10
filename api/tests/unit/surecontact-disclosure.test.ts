import {expect,it} from 'vitest'
import {surecontact} from '../../../packages/core/src/integrations/surecontact'
it('discloses possible double-opt-in confirmation email',()=>{
 expect(surecontact.getAction('find_or_create_contact')!.description).toMatch(/may receive.*double-opt-in confirmation email/i)
})
