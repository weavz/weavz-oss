import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AI_PROVIDER_OPTIONS,
  FALLBACK_MODEL_OPTIONS,
  defaultModel,
  getAiSdkModel,
  providerModelOptions,
} from '../../../packages/core/src/integrations/ai-model-catalog'
import { getIntegrationMetadata } from '@weavz/core/integrations'

describe('AI model catalog', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('exposes the supported BYO model providers', () => {
    expect(AI_PROVIDER_OPTIONS.map((option) => option.value)).toEqual([
      'openai',
      'anthropic',
      'google',
      'xai',
    ])
  })

  it('uses the same provider/model picker across first-party BYO model integrations', async () => {
    const slugs = [
      'ai-toolkit',
      'agent-browser-ai',
      'agent-browser-stealth-ai',
      'local-computer-control-agent',
    ]

    for (const slug of slugs) {
      const metadata = await getIntegrationMetadata(slug)
      const props = metadata?.auth?.props as Record<string, any>
      expect(props.provider.type, slug).toBe('STATIC_DROPDOWN')
      expect(props.provider.options.options.map((option: { value: string }) => option.value), slug)
        .toEqual(AI_PROVIDER_OPTIONS.map((option) => option.value))
      expect(props.model.type, slug).toBe('DROPDOWN')
      expect(props.model.refreshers, slug).toEqual(['provider'])
    }
  })

  it('retains main defaults and both branches’ fallback models', () => {
    expect(defaultModel('openai')).toBe('gpt-4o')
    expect(defaultModel('google')).toBe('gemini-2.0-flash')
    expect(FALLBACK_MODEL_OPTIONS.google.map(model => model.value)).toEqual(expect.arrayContaining(['gemini-1.5-pro', 'gemini-2.5-pro']))
    expect(FALLBACK_MODEL_OPTIONS.xai.map(model => model.value)).toEqual(expect.arrayContaining(['grok-4.20-reasoning', 'grok-3-mini']))
  })

  it('supports xAI runtime models and fallback options', () => {
    expect(defaultModel('xai')).toBe('grok-4.20-non-reasoning')
    expect(() => getAiSdkModel('xai', 'xai-test-key', 'grok-4.20-non-reasoning')).not.toThrow()
  })

  it('filters dynamic provider options to language models', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      xai: {
        models: {
          'grok-4.20-non-reasoning': {
            id: 'grok-4.20-non-reasoning',
            name: 'Grok 4.20 Non-Reasoning',
            modalities: { input: ['text'], output: ['text'] },
          },
          'grok-imagine-image': {
            id: 'grok-imagine-image',
            name: 'Grok Imagine Image',
            modalities: { input: ['text'], output: ['image'] },
          },
          'text-embedding-test': {
            id: 'text-embedding-test',
            name: 'Text Embedding Test',
            modalities: { input: ['text'], output: ['text'] },
          },
        },
      },
    })))

    await expect(providerModelOptions('xai')).resolves.toEqual([
      { label: 'Grok 4.20 Non-Reasoning', value: 'grok-4.20-non-reasoning' },
    ])
  })
})
