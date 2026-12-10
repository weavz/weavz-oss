import { expect, it } from 'vitest'
import { memberstack } from '../../../packages/core/src/integrations/memberstack'

it('discloses possible subscription cancellation when deleting a member', () => {
  expect(memberstack.getAction('delete_member')!.description).toMatch(/may cancel associated recurring subscriptions/i)
})
