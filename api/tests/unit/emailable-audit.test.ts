import { expect, it } from 'vitest'
import { emailable } from '../../../packages/core/src/integrations/emailable'

it('discloses the provider opt-in restriction on both verification actions', () => {
  for (const action of ['verify_email', 'create_batch']) {
    expect(emailable.getAction(action)!.description).toContain('opted-in')
  }
})
