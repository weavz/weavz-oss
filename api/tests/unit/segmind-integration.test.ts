import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { segmind } from '../../../packages/core/src/integrations/segmind'

const originalFetch = globalThis.fetch

describe('Segmind embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ segmind })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ segmind })
  })

  it('requires published workflow endpoints to use HTTPS before sending x-api-key', async () => {
    globalThis.fetch = vi.fn() as typeof fetch

    const action = await getIntegrationAction('segmind', 'run_published_workflow')
    await expect(action!.run({
      auth: 'test-key',
      propsValue: {
        endpointUrl: 'http://api.segmind.com/workflows/test',
        payload: {},
      },
    })).rejects.toThrow(/HTTPS/)

    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('rejects private public-source asset URLs before fetching them', async () => {
    globalThis.fetch = vi.fn() as typeof fetch

    const action = await getIntegrationAction('segmind', 'upload_assets')
    await expect(action!.run({
      auth: 'test-key',
      propsValue: {
        sourceUrls: 'https://169.254.169.254/latest/meta-data',
      },
    })).rejects.toThrow(/public hostname/)

    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
