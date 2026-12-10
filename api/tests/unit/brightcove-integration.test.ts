import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { brightcove } from '../../../packages/core/src/integrations/brightcove'

const originalFetch = globalThis.fetch

describe('Brightcove embedded integration', () => {
  beforeAll(() => {
    registerEmbeddedIntegrations({ brightcove })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ brightcove })
  })

  it('requires confirmation for mutating custom API calls before using credentials', async () => {
    globalThis.fetch = vi.fn() as typeof fetch

    const action = await getIntegrationAction('brightcove', 'custom_api_call')
    await expect(action!.run({
      auth: { access_token: 'token', props: { accountId: 'account-1' } },
      propsValue: {
        api: 'cms',
        method: 'DELETE',
        path: '/videos/video-1',
      },
    })).rejects.toThrow(/Confirm Mutation/)

    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
