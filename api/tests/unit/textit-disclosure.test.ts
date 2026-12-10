import { expect, it } from 'vitest'
import { textit } from '../../../packages/core/src/integrations/textit'

it('discloses consent and potential delivery costs before sending', () => {
  const description = (textit as any)._actions.send_broadcast.description
  expect(description).toMatch(/consent/i)
  expect(description).toMatch(/delivery may incur costs/i)
  expect(description).toMatch(/check broadcasts before retrying/i)
})
