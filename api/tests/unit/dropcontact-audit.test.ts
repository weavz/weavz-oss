import { expect, it } from 'vitest'
import { dropcontact } from '../../../packages/core/src/integrations/dropcontact'

it('discloses delivery of enrichment results to an account default webhook', () => {
  expect(dropcontact.getAction('enrich_contact')!.description).toContain('default webhook')
})
