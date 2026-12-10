import { expect, it } from 'vitest'
import { emelia } from '../../../packages/core/src/integrations/emelia'

it('discloses duplicate and campaign propagation behavior', () => {
  const description = emelia.getAction('add_contact')!.description
  expect(description).toContain('duplicates may be ignored')
  expect(description).toContain('paused, or draft campaigns')
  expect(description).toContain('receive outreach')
})
