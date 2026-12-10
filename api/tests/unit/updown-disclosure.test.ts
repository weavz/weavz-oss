import { expect, it } from 'vitest'
import { updownIo } from '../../../packages/core/src/integrations/updown-io'

it('explains monitor ownership, sensitive data and operational effects', () => {
  const description = (updownIo as any)._actions.create_check.description
  expect(description).toMatch(/own the target.*owner.s authorization/i)
  expect(description).toMatch(/must not route sensitive personal data/i)
  expect(description).toMatch(/consume credits.*notify/i)
})
