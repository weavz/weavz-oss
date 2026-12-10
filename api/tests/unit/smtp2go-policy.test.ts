import {expect,it} from 'vitest'
import {smtp2go} from '../../../packages/core/src/integrations/smtp2go'
it('discloses sender and mailing-list requirements',()=>{
 const description=smtp2go.getAction('send_email')!.description
 expect(description).toContain('authorized, verified sender')
 expect(description).toContain('Mailing lists must be opt-in')
 expect(description).toContain('purchased or scraped lists are prohibited')
})
