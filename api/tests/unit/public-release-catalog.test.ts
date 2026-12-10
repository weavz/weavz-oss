import { afterEach, describe, expect, it } from 'vitest'
import { clearIntegrationCache, getIntegrationMetadata, registerEmbeddedIntegrations } from '@weavz/core/integrations'
import metadata from '../../../packages/core/src/integrations/integration-metadata-cache.json'

describe('public release catalog', () => {
  afterEach(() => clearIntegrationCache())

  it('uses approved cached fixture examples on the dynamic path, never raw package examples', async () => {
    const unreviewed = { marker: 'synthetic unreviewed fixture', email: 'test@example.invalid' }
    registerEmbeddedIntegrations({
      formstack: {
        metadata: () => ({
          displayName: 'Synthetic package fixture',
          logoUrl: 'https://example.invalid/unreviewed-logo.svg',
          actions: {
            newAction: { sampleData: unreviewed, outputSchema: { type: 'object' } },
          },
          triggers: {
            newForm: { displayName: 'New form', type: 'WEBHOOK', sampleData: unreviewed },
            newTrigger: { sampleData: unreviewed },
          },
        }),
      },
    })
    const live = await getIntegrationMetadata('formstack')
    expect(live?.displayName).toBe('Synthetic package fixture')
    expect(live?.logoUrl).toBe('')
    expect(live?.triggers.newForm).toMatchObject({ type: 'WEBHOOK' })
    expect(live?.triggers.newForm.sampleData).toBeUndefined()
    expect(live?.triggers.newTrigger.sampleData).toBeUndefined()
    expect(live?.actions.newAction.sampleData).toBeUndefined()
    expect(live?.actions.newAction.outputSchema).toEqual({ type: 'object' })
  })

  it('retains trigger definitions without examples of external account data', () => {
    const triggers = [
      metadata.formstack.triggers.newForm,
      metadata.woocommerce.triggers.$woocommerce_trigger_order_created,
      metadata.woocommerce.triggers.$woocommerce_trigger_order_updated,
      metadata.woocommerce.triggers.$woocommerce_trigger_order_deleted,
      metadata['zoho-campaigns'].triggers.newCampaign,
    ]
    for (const trigger of triggers) {
      expect(trigger).toBeDefined()
      expect(trigger).not.toHaveProperty('sampleData')
    }
  })
})
