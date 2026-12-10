import { expect, it } from 'vitest'
import { boxhero } from '../../../packages/core/src/integrations/boxhero'
it('discloses that deleting an item removes it from bundles',()=>{expect(boxhero.getAction('delete_item')!.description).toContain('every bundle')})
