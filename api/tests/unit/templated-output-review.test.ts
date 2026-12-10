import { describe, expect, it } from 'vitest'
import { templated } from '../../../packages/core/src/integrations/templated'
import { templatefox } from '../../../packages/core/src/integrations/templatefox'

describe('render URL disclosures', () => {
  it('discloses the content access risk and credit use', () => {
    const render = (templated as any)._actions.create_render.description
    expect(render).toMatch(/credits/i)
    expect(render).toMatch(/URL.*expose.*content/i)
    const pdf = (templatefox as any)._actions.create_pdf.description
    expect(pdf).toMatch(/credits/i)
    expect(pdf).toMatch(/expiring signed download URL/i)
    expect(pdf).toMatch(/anyone with the URL may access/i)
  })
})
