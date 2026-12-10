import { expect, it } from 'vitest'
import { scrapegraphai } from '../../../packages/core/src/integrations/scrapegraphai'
it('discloses free-plan training and sensitive input restrictions', () => {
 const description = scrapegraphai.getAction('extract_html')!.description
 expect(description).toMatch(/free.plan data may be used for model training/i)
 expect(description).toMatch(/do not submit confidential or sensitive data on a free plan/i)
})
