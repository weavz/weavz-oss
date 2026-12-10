import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationAction,
  getIntegrationMetadata,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import { huggingface } from '../../../packages/core/src/integrations/hugging-face'

const originalFetch = globalThis.fetch

describe('Hugging Face embedded integration', () => {
  beforeEach(() => {
    registerEmbeddedIntegrations({ 'hugging-face': huggingface })
  })

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it('registers the full action surface as an embedded integration', async () => {
    const metadata = await getIntegrationMetadata('hugging-face')
    expect(metadata).not.toBeNull()
    expect(metadata!.displayName).toBe('Hugging Face')
    expect(Object.keys(metadata!.actions)).toEqual([
      'document_question_answering',
      'language_translation',
      'text_classification',
      'text_summarization',
      'chat_completion',
      'create_image',
      'object_detection',
      'image_classification',
    ])
    expect(Object.keys(metadata!.triggers)).toEqual([])

    const source = readFileSync(new URL('../../../packages/core/src/integrations/hugging-face/index.ts', import.meta.url), 'utf8')
    expect(source).not.toContain('node:buffer')
    expect(source).not.toContain('Buffer.from')
  })

  it('translates text through the Hugging Face router endpoint', async () => {
    let requestUrl = ''
    let requestInit: RequestInit | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      requestInit = init
      return Response.json([{ translation_text: 'hello' }])
    }) as typeof fetch

    const action = await getIntegrationAction('hugging-face', 'language_translation')
    const result = await action!.run({
      auth: { secret_text: 'hf_token' },
      propsValue: {
        model: 'Helsinki-NLP/opus-mt-fr-en',
        text: 'bonjour',
        cleanUpSpaces: true,
        useCache: false,
        waitForModel: true,
      },
    })

    expect(result).toMatchObject({ translatedText: 'hello', originalText: 'bonjour' })
    expect(requestUrl).toBe('https://router.huggingface.co/hf-inference/models/Helsinki-NLP/opus-mt-fr-en')
    expect((requestInit!.headers as Record<string, string>).Authorization).toBe('Bearer hf_token')
    expect(JSON.parse(String(requestInit!.body))).toMatchObject({
      inputs: 'bonjour',
      parameters: { clean_up_tokenization_spaces: true },
      options: { use_cache: false, wait_for_model: true },
    })
  })

  it('normalizes zero-shot text classification responses', async () => {
    globalThis.fetch = vi.fn(async () => Response.json({
      labels: ['billing', 'support'],
      scores: [0.8, 0.2],
    })) as typeof fetch

    const action = await getIntegrationAction('hugging-face', 'text_classification')
    const result = await action!.run({
      auth: 'hf_token',
      propsValue: {
        classificationMode: 'zero-shot',
        zeroShotModel: 'facebook/bart-large-mnli',
        customLabels: 'billing, support',
        text: 'I need help with an invoice',
        topK: 2,
      },
    }) as { predictions: Array<{ label: string; score: number }> }

    expect(result.predictions).toEqual([
      { label: 'billing', score: 0.8 },
      { label: 'support', score: 0.2 },
    ])
  })

  it('summarizes text and returns statistics', async () => {
    globalThis.fetch = vi.fn(async () => Response.json([{ summary_text: 'Short summary.' }])) as typeof fetch

    const action = await getIntegrationAction('hugging-face', 'text_summarization')
    const result = await action!.run({
      auth: 'hf_token',
      propsValue: {
        contentType: 'news',
        model: 'facebook/bart-large-cnn',
        text: 'This is a longer article with several words that should become shorter.',
        summaryLength: 'brief',
      },
    }) as { summary: string; statistics: { originalWords: number; summaryWords: number } }

    expect(result.summary).toBe('Short summary.')
    expect(result.statistics.originalWords).toBeGreaterThan(result.statistics.summaryWords)
  })

  it('calls chat completions with built messages', async () => {
    let requestUrl = ''
    let body: Record<string, unknown> | undefined
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input)
      body = JSON.parse(String(init?.body))
      return Response.json({
        choices: [{ message: { content: 'Assistant reply' }, finish_reason: 'stop' }],
        usage: { total_tokens: 9, prompt_tokens: 4, completion_tokens: 5 },
      })
    }) as typeof fetch

    const action = await getIntegrationAction('hugging-face', 'chat_completion')
    const result = await action!.run({
      auth: 'hf_token',
      propsValue: {
        useCase: 'chat',
        model: 'Qwen/Qwen2.5-7B-Instruct',
        conversationMode: 'single',
        userMessage: 'Hello',
        responseLength: 'brief',
      },
    }) as { response: string; metrics: { tokensUsed: number } }

    expect(requestUrl).toBe('https://router.huggingface.co/hf-inference/models/Qwen/Qwen2.5-7B-Instruct/v1/chat/completions')
    expect(body!.messages).toEqual([
      { role: 'system', content: 'You are a helpful AI assistant.' },
      { role: 'user', content: 'Hello' },
    ])
    expect(result.response).toBe('Assistant reply')
    expect(result.metrics.tokensUsed).toBe(9)
  })

  it('returns generated image data without Buffer usage in the integration code', async () => {
    globalThis.fetch = vi.fn(async () => Response.json({ data: [{ b64_json: 'aW1hZ2UtYnl0ZXM=' }] })) as typeof fetch

    const action = await getIntegrationAction('hugging-face', 'create_image')
    const result = await action!.run({
      auth: 'hf_token',
      propsValue: {
        model: 'black-forest-labs/FLUX.1-schnell',
        prompt: 'A clean product photo',
        aspectRatio: 'wide',
        qualitySettings: 'fast',
      },
    }) as { image: string; imageData: { width: number; height: number } }

    expect(result.image).toBe('aW1hZ2UtYnl0ZXM=')
    expect(result.imageData).toMatchObject({ width: 1024, height: 576 })
  })

  it('answers document questions with base64 file inputs', async () => {
    let body: Record<string, any> | undefined
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      return Response.json([{ answer: '$42.00', score: 0.91, start: 1, end: 2 }])
    }) as typeof fetch

    const action = await getIntegrationAction('hugging-face', 'document_question_answering')
    const result = await action!.run({
      auth: 'hf_token',
      propsValue: {
        model: 'impira/layoutlm-document-qa',
        image: { filename: 'invoice.png', data: Buffer.from('png-bytes') },
        question: 'What is the total?',
        top_k: 1,
      },
    })

    expect(body!.inputs).toEqual({ image: 'cG5nLWJ5dGVz', question: 'What is the total?' })
    expect(result).toMatchObject({ answer: '$42.00', score: 0.91 })
  })

  it('detects objects from file inputs', async () => {
    globalThis.fetch = vi.fn(async () => Response.json([
      { label: 'table', score: 0.9, box: { xmin: 0, ymin: 0, xmax: 10, ymax: 20 } },
      { label: 'chair', score: 0.6, box: { xmin: 20, ymin: 20, xmax: 30, ymax: 40 } },
    ])) as typeof fetch

    const action = await getIntegrationAction('hugging-face', 'object_detection')
    const result = await action!.run({
      auth: 'hf_token',
      propsValue: {
        useCase: 'general',
        model: 'facebook/detr-resnet-50',
        image: { filename: 'room.jpg', data: Buffer.from('jpeg-bytes') },
        filterSettings: 'high_confidence',
        maxDetections: 1,
      },
    }) as { detections: Array<{ label: string }>; summary: { averageConfidence: number } }

    expect(result.detections).toHaveLength(1)
    expect(result.detections[0].label).toBe('table')
    expect(result.summary.averageConfidence).toBe(90)
  })

  it('classifies image URLs and zero-shot image categories', async () => {
    const calls: string[] = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input))
      if (String(input) === 'https://example.com/image.jpg') {
        return new Response(Buffer.from('remote-image'), { status: 200, headers: { 'content-type': 'image/jpeg' } })
      }
      return Response.json([
        { label: 'receipt', score: 0.88 },
        { label: 'invoice', score: 0.77 },
      ])
    }) as typeof fetch

    const action = await getIntegrationAction('hugging-face', 'image_classification')
    const result = await action!.run({
      auth: { props: { secret_text: 'hf_token' } },
      propsValue: {
        classificationMode: 'zero_shot',
        useCase: 'business',
        model: 'openai/clip-vit-base-patch32',
        imageSource: 'url',
        imageUrl: 'https://example.com/image.jpg',
        customCategories: ['receipt', 'invoice'],
        topK: 2,
        confidenceThreshold: 0.1,
      },
    }) as { classifications: Array<{ label: string; confidencePercent: number }> }

    expect(calls).toEqual([
      'https://example.com/image.jpg',
      'https://router.huggingface.co/hf-inference/models/openai/clip-vit-base-patch32',
    ])
    expect(result.classifications[0]).toMatchObject({ label: 'receipt', confidencePercent: 88 })
  })
})
