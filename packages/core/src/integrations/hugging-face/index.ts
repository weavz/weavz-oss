import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const HF_ROUTER_BASE_URL = 'https://router.huggingface.co/hf-inference'
const HF_HUB_API_URL = 'https://huggingface.co/api'

type HuggingFaceAuthValue = string | {
  secret_text?: string
  apiKey?: string
  accessToken?: string
  props?: HuggingFaceAuthValue
}

type SelectOption = { label: string; value: string; description?: string }

type HfRequestOptions = {
  pathSuffix?: string
  body?: unknown
  responseType?: 'json' | 'arrayBuffer'
}

function getAuthToken(auth: unknown): string {
  const value = ((auth as { props?: HuggingFaceAuthValue } | undefined)?.props ?? auth) as HuggingFaceAuthValue | undefined
  if (typeof value === 'string') return value
  const token = value?.secret_text ?? value?.apiKey ?? value?.accessToken
  if (!token) throw new Error('A Hugging Face API token is required.')
  return token
}

function modelPath(model: unknown): string {
  const value = String(model ?? '').trim()
  if (!value) throw new Error('A Hugging Face model is required.')
  if (value.startsWith('http://') || value.startsWith('https://')) return value.replace(/\/+$/, '')
  return value.split('/').map(encodeURIComponent).join('/')
}

function hfModelUrl(model: unknown, pathSuffix = ''): string {
  const path = modelPath(model)
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return `${path}${pathSuffix}`
  }
  return `${HF_ROUTER_BASE_URL}/models/${path}${pathSuffix}`
}

function removeEmpty(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue
    if (Array.isArray(entry) && entry.length === 0) continue
    result[key] = entry
  }
  return result
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(entry => String(entry).trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map(entry => entry.trim()).filter(Boolean)
  if (value === undefined || value === null) return []
  return [String(value).trim()].filter(Boolean)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

async function fileBase64(file: unknown): Promise<string> {
  return (await resolveFileInput(file)).base64
}

async function arrayBufferToBase64(buffer: ArrayBuffer): Promise<string> {
  return bytesToBase64(new Uint8Array(buffer))
}

async function fetchImageBase64(url: string): Promise<string> {
  const response = await fetch(url)
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Failed to fetch image (${response.status}): ${text || response.statusText}`)
  }
  return arrayBufferToBase64(await response.arrayBuffer())
}

async function hfRequest(auth: unknown, model: unknown, options: HfRequestOptions = {}) {
  const response = await fetch(hfModelUrl(model, options.pathSuffix), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${getAuthToken(auth)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(options.body ?? {}),
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Hugging Face API error (${response.status}): ${text || response.statusText}`)
  }

  if (options.responseType === 'arrayBuffer') return response.arrayBuffer()
  if (options.responseType === 'json') {
    const text = await response.text()
    return text ? JSON.parse(text) : {}
  }
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) return response.arrayBuffer()
  return response.json()
}

async function hfJson(auth: unknown, model: unknown, body: unknown, pathSuffix = '') {
  return hfRequest(auth, model, { body, pathSuffix, responseType: 'json' })
}

async function hfModels(pipelineTag: string, fallback: SelectOption[], minimumDownloads = 0): Promise<SelectOption[]> {
  try {
    const response = await fetch(`${HF_HUB_API_URL}/models?pipeline_tag=${encodeURIComponent(pipelineTag)}&sort=downloads&direction=-1&limit=50`)
    if (!response.ok) return fallback
    const models = await response.json() as Array<{ id?: string; downloads?: number }>
    const dynamicOptions = models
      .filter(model => model.id && (model.downloads ?? 0) >= minimumDownloads)
      .slice(0, 25)
      .map(model => ({
        label: `${model.id} (${(model.downloads ?? 0).toLocaleString()} downloads)`,
        value: model.id!,
      }))
    return dynamicOptions.length > 0 ? dynamicOptions : fallback
  } catch {
    return fallback
  }
}

function staticOptions(options: SelectOption[]) {
  return { disabled: false, options }
}

function dropdown(displayName: string, description: string, options: SelectOption[], defaultValue?: string) {
  return Property.StaticDropdown({
    displayName,
    description,
    required: true,
    defaultValue: defaultValue ?? options[0]?.value,
    options: staticOptions(options),
  })
}

function optionalDropdown(displayName: string, description: string, options: SelectOption[], defaultValue?: string) {
  return Property.StaticDropdown({
    displayName,
    description,
    required: false,
    defaultValue,
    options: staticOptions(options),
  })
}

const huggingFaceAuth = PieceAuth.SecretText({
  displayName: 'API Token',
  description: 'Your Hugging Face API token from https://huggingface.co/settings/tokens',
  required: true,
  async validate({ auth }) {
    if (!auth) return { valid: false, error: 'A Hugging Face API token is required.' }
    try {
      const response = await fetch(`${HF_HUB_API_URL}/whoami-v2`, {
        headers: { Authorization: `Bearer ${getAuthToken(auth)}` },
      })
      return response.ok ? { valid: true } : { valid: false, error: 'The Hugging Face API token is invalid.' }
    } catch {
      return { valid: false, error: 'The Hugging Face API token could not be validated.' }
    }
  },
})

const chatModels: SelectOption[] = [
  { label: 'Qwen2.5-7B Instruct', value: 'Qwen/Qwen2.5-7B-Instruct' },
  { label: 'Llama-3.2-1B Instruct', value: 'meta-llama/Llama-3.2-1B-Instruct' },
  { label: 'Qwen2.5-1.5B Instruct', value: 'Qwen/Qwen2.5-1.5B-Instruct' },
  { label: 'Gemma 3 1B IT', value: 'google/gemma-3-1b-it' },
]

const imageModels: SelectOption[] = [
  { label: 'FLUX.1 Schnell', value: 'black-forest-labs/FLUX.1-schnell' },
  { label: 'Stable Diffusion XL', value: 'stabilityai/stable-diffusion-xl-base-1.0' },
  { label: 'SDXL Turbo', value: 'stabilityai/sdxl-turbo' },
]

const translationModels: SelectOption[] = [
  { label: 'French to English', value: 'Helsinki-NLP/opus-mt-fr-en' },
  { label: 'German to English', value: 'Helsinki-NLP/opus-mt-de-en' },
  { label: 'English to German', value: 'Helsinki-NLP/opus-mt-en-de' },
  { label: 'English to French', value: 'Helsinki-NLP/opus-mt-en-fr' },
  { label: 'English to Spanish', value: 'Helsinki-NLP/opus-mt-en-es' },
]

const textClassificationModels: SelectOption[] = [
  { label: 'Twitter RoBERTa Sentiment', value: 'cardiffnlp/twitter-roberta-base-sentiment-latest' },
  { label: 'DistilBERT SST-2 Sentiment', value: 'distilbert/distilbert-base-uncased-finetuned-sst-2-english' },
  { label: 'FinBERT Sentiment', value: 'ProsusAI/finbert' },
]

const summarizationModels: SelectOption[] = [
  { label: 'Facebook BART CNN', value: 'facebook/bart-large-cnn' },
  { label: 'DistilBART CNN', value: 'sshleifer/distilbart-cnn-12-6' },
  { label: 'Google Pegasus XSum', value: 'google/pegasus-xsum' },
]

const objectDetectionModels: SelectOption[] = [
  { label: 'DETR ResNet-50', value: 'facebook/detr-resnet-50' },
  { label: 'YOLOS Small', value: 'hustvl/yolos-small' },
  { label: 'Table Transformer Detection', value: 'microsoft/table-transformer-detection' },
]

const imageClassificationModels: SelectOption[] = [
  { label: 'ViT Base Patch16', value: 'google/vit-base-patch16-224' },
  { label: 'ResNet-50', value: 'timm/resnet50.a1_in1k' },
  { label: 'NSFW Detection', value: 'Falconsai/nsfw_image_detection' },
]

const zeroShotImageModels: SelectOption[] = [
  { label: 'CLIP ViT Base', value: 'openai/clip-vit-base-patch32' },
  { label: 'CLIP ViT Large', value: 'openai/clip-vit-large-patch14' },
  { label: 'CLIP ViT Large 336', value: 'openai/clip-vit-large-patch14-336' },
]

const documentQuestionAnswering = createAction({
  name: 'document_question_answering',
  auth: huggingFaceAuth,
  displayName: 'Document Question Answering',
  description: 'Answer questions from document images using Hugging Face models',
  props: {
    model: dropdown('Model', 'Hugging Face document question answering model', [
      { label: 'impira/layoutlm-document-qa', value: 'impira/layoutlm-document-qa' },
      { label: 'microsoft/layoutlmv3-base', value: 'microsoft/layoutlmv3-base' },
      { label: 'nielsr/layoutlmv2-finetuned-docvqa', value: 'nielsr/layoutlmv2-finetuned-docvqa' },
    ], 'impira/layoutlm-document-qa'),
    image: Property.File({ displayName: 'Document Image', description: 'Image of the document to analyze.', required: true }),
    question: Property.ShortText({ displayName: 'Question', description: 'Question to ask about the document.', required: true }),
    top_k: Property.Number({ displayName: 'Number of Answers', required: false, defaultValue: 1 }),
    max_answer_len: Property.Number({ displayName: 'Max Answer Length', required: false }),
    handle_impossible_answer: Property.Checkbox({ displayName: 'Handle Impossible Answers', required: false, defaultValue: true }),
    lang: optionalDropdown('OCR Language', 'Language to use for OCR text extraction', [
      { label: 'English', value: 'en' },
      { label: 'Spanish', value: 'es' },
      { label: 'French', value: 'fr' },
      { label: 'German', value: 'de' },
      { label: 'Italian', value: 'it' },
      { label: 'Portuguese', value: 'pt' },
    ], 'en'),
    use_cache: Property.Checkbox({ displayName: 'Use Cache', required: false, defaultValue: true }),
    wait_for_model: Property.Checkbox({ displayName: 'Wait for Model', required: false, defaultValue: false }),
  },
  async run(context) {
    const { model, image, question, top_k, max_answer_len, handle_impossible_answer, lang, use_cache, wait_for_model } = context.propsValue as Record<string, unknown>
    const raw = await hfJson(context.auth, model, {
      inputs: { image: await fileBase64(image), question },
      parameters: removeEmpty({ top_k, max_answer_len, handle_impossible_answer, lang }),
      options: { use_cache: use_cache ?? true, wait_for_model: wait_for_model ?? false },
    })
    const result = Array.isArray(raw) ? raw[0] : raw
    return {
      answer: (result as { answer?: string }).answer,
      score: (result as { score?: number }).score,
      start: (result as { start?: number }).start,
      end: (result as { end?: number }).end,
      raw_result: result,
    }
  },
})

const languageTranslation = createAction({
  name: 'language_translation',
  auth: huggingFaceAuth,
  displayName: 'Language Translation',
  description: 'Translate text between languages using Hugging Face translation models',
  props: {
    model: Property.Dropdown({
      auth: huggingFaceAuth,
      displayName: 'Translation Model',
      description: 'Select a translation model.',
      required: true,
      defaultValue: 'Helsinki-NLP/opus-mt-fr-en',
      refreshers: [],
      options: async () => staticOptions(await hfModels('translation', translationModels)),
    }),
    customModel: Property.ShortText({ displayName: 'Or Enter Custom Model ID', required: false }),
    text: Property.LongText({ displayName: 'Text to Translate', required: true }),
    sourceLanguage: Property.ShortText({ displayName: 'Source Language (Optional)', required: false }),
    targetLanguage: Property.ShortText({ displayName: 'Target Language (Optional)', required: false }),
    cleanUpSpaces: Property.Checkbox({ displayName: 'Clean Up Extra Spaces', required: false, defaultValue: true }),
    maxLength: Property.Number({ displayName: 'Max Translation Length', required: false }),
    useCache: Property.Checkbox({ displayName: 'Use Cache', required: false, defaultValue: true }),
    waitForModel: Property.Checkbox({ displayName: 'Wait for Model', required: false, defaultValue: false }),
  },
  async run(context) {
    const { model, customModel, text, sourceLanguage, targetLanguage, cleanUpSpaces, maxLength, useCache, waitForModel } = context.propsValue as Record<string, unknown>
    const modelToUse = String(customModel || model || '').trim()
    const parameters = removeEmpty({
      clean_up_tokenization_spaces: cleanUpSpaces,
      src_lang: sourceLanguage,
      tgt_lang: targetLanguage,
      generate_parameters: maxLength ? { max_length: maxLength } : undefined,
    })
    const raw = await hfJson(context.auth, modelToUse, {
      inputs: text,
      parameters,
      options: { use_cache: useCache ?? true, wait_for_model: waitForModel ?? false },
    })
    const result = Array.isArray(raw) ? raw[0] : raw
    return {
      translatedText: (result as { translation_text?: string }).translation_text,
      originalText: text,
      model: modelToUse,
      sourceLanguage: sourceLanguage || 'auto-detected',
      targetLanguage: targetLanguage || 'model-default',
      parameters,
      rawResult: result,
    }
  },
})

const textClassification = createAction({
  name: 'text_classification',
  auth: huggingFaceAuth,
  displayName: 'Text Classification',
  description: 'Classify text into categories using Hugging Face models',
  props: {
    classificationMode: dropdown('Classification Type', 'Choose your classification approach', [
      { label: 'Zero-Shot (Custom Categories)', value: 'zero-shot' },
      { label: 'Pre-trained Models', value: 'pretrained' },
      { label: 'Search All Models', value: 'search' },
    ], 'zero-shot'),
    zeroShotModel: optionalDropdown('Zero-Shot Model', 'Model for custom categories', [
      { label: 'Facebook BART Large MNLI', value: 'facebook/bart-large-mnli' },
      { label: 'DeBERTa TaskSource', value: 'sileod/deberta-v3-base-tasksource-nli' },
      { label: 'DeBERTa MNLI FEVER', value: 'MoritzLaurer/DeBERTa-v3-base-mnli-fever-anli' },
    ], 'facebook/bart-large-mnli'),
    customLabels: Property.LongText({ displayName: 'Custom Categories', description: 'Enter categories separated by commas.', required: false }),
    pretrainedModel: optionalDropdown('Pre-trained Model', 'Specialized pre-trained classification model', textClassificationModels, 'cardiffnlp/twitter-roberta-base-sentiment-latest'),
    searchModel: Property.Dropdown({
      auth: huggingFaceAuth,
      displayName: 'Search Models',
      description: 'Search from text classification models.',
      required: false,
      refreshers: [],
      options: async () => staticOptions(await hfModels('text-classification', textClassificationModels)),
    }),
    text: Property.LongText({ displayName: 'Text to Classify', required: true }),
    topK: Property.Number({ displayName: 'Number of Results', required: false, defaultValue: 3 }),
    functionToApply: optionalDropdown('Output Function', 'How to calculate confidence scores', [
      { label: 'Softmax', value: 'softmax' },
      { label: 'Sigmoid', value: 'sigmoid' },
      { label: 'None', value: 'none' },
    ], 'softmax'),
    useCache: Property.Checkbox({ displayName: 'Use Cache', required: false, defaultValue: true }),
    waitForModel: Property.Checkbox({ displayName: 'Wait for Model', required: false, defaultValue: false }),
  },
  async run(context) {
    const { classificationMode, zeroShotModel, customLabels, pretrainedModel, searchModel, text, topK, functionToApply, useCache, waitForModel } = context.propsValue as Record<string, unknown>
    const options = { use_cache: useCache ?? true, wait_for_model: waitForModel ?? false }

    if (classificationMode === 'zero-shot') {
      const labels = toStringArray(customLabels)
      if (labels.length === 0) throw new Error('Please provide at least one category for zero-shot classification.')
      const model = zeroShotModel || 'facebook/bart-large-mnli'
      const raw = await hfJson(context.auth, model, {
        inputs: text,
        parameters: { candidate_labels: labels },
        options,
      })
      const predictions = normalizeZeroShot(raw).slice(0, Number(topK || 3))
      return {
        predictions,
        topPrediction: predictions[0],
        text,
        model,
        classificationMode: 'zero-shot',
        customCategories: labels,
        highConfidencePredictions: predictions.filter(result => result.score > 0.5),
        rawResult: raw,
      }
    }

    const model = classificationMode === 'search' ? searchModel : pretrainedModel
    if (!model) throw new Error('Please select a text classification model.')
    const raw = await hfJson(context.auth, model, {
      inputs: text,
      parameters: removeEmpty({ top_k: topK, function_to_apply: functionToApply }),
      options,
    })
    const predictions = normalizeClassificationList(raw)
    return {
      predictions,
      topPrediction: predictions[0],
      text,
      model,
      classificationMode: 'pretrained',
      highConfidencePredictions: predictions.filter(result => result.score > 0.5),
      rawResult: raw,
    }
  },
})

const textSummarization = createAction({
  name: 'text_summarization',
  auth: huggingFaceAuth,
  displayName: 'Text Summarization',
  description: 'Generate summaries of long text using Hugging Face models',
  props: {
    contentType: dropdown('Content Type', 'What type of content are you summarizing?', [
      { label: 'News Articles and Blog Posts', value: 'news' },
      { label: 'Emails and Support Tickets', value: 'email' },
      { label: 'Meetings and Conversations', value: 'meeting' },
      { label: 'General Text and Documents', value: 'general' },
      { label: 'Medical and Scientific', value: 'medical' },
      { label: 'Multilingual Content', value: 'multilingual' },
      { label: 'Search All Models', value: 'search' },
    ], 'news'),
    model: Property.Dropdown({
      auth: huggingFaceAuth,
      displayName: 'Summarization Model',
      description: 'Select a summarization model.',
      required: true,
      defaultValue: 'facebook/bart-large-cnn',
      refreshers: ['contentType'],
      options: async () => staticOptions(await hfModels('summarization', summarizationModels)),
    }),
    text: Property.LongText({ displayName: 'Text to Summarize', required: true }),
    summaryLength: optionalDropdown('Summary Length', 'How long should the summary be?', [
      { label: 'Brief', value: 'brief' },
      { label: 'Medium', value: 'medium' },
      { label: 'Detailed', value: 'detailed' },
      { label: 'Custom Length', value: 'custom' },
    ], 'medium'),
    customMinLength: Property.Number({ displayName: 'Custom Min Length', required: false }),
    customMaxLength: Property.Number({ displayName: 'Custom Max Length', required: false }),
    cleanUpSpaces: Property.Checkbox({ displayName: 'Clean Up Extra Spaces', required: false, defaultValue: true }),
    truncationStrategy: optionalDropdown('Truncation Strategy', 'How to handle text that exceeds model limits', [
      { label: 'Do Not Truncate', value: 'do_not_truncate' },
      { label: 'Longest First', value: 'longest_first' },
      { label: 'Only First', value: 'only_first' },
      { label: 'Only Second', value: 'only_second' },
    ], 'longest_first'),
    useCache: Property.Checkbox({ displayName: 'Use Cache', required: false, defaultValue: true }),
    waitForModel: Property.Checkbox({ displayName: 'Wait for Model', required: false, defaultValue: false }),
  },
  async run(context) {
    const { contentType, model, text, summaryLength, customMinLength, customMaxLength, cleanUpSpaces, truncationStrategy, useCache, waitForModel } = context.propsValue as Record<string, unknown>
    const [minLength, maxLength] = summaryBounds(String(summaryLength || 'medium'), Number(customMinLength || 0), Number(customMaxLength || 0))
    const raw = await hfJson(context.auth, model, {
      inputs: text,
      parameters: removeEmpty({
        clean_up_tokenization_spaces: cleanUpSpaces,
        truncation: truncationStrategy,
        generate_parameters: { min_length: minLength, max_length: maxLength, do_sample: false },
      }),
      options: { use_cache: useCache ?? true, wait_for_model: waitForModel ?? false },
    })
    const result = Array.isArray(raw) ? raw[0] : raw
    const summary = String((result as { summary_text?: string }).summary_text ?? '')
    const originalWords = String(text ?? '').trim().split(/\s+/).filter(Boolean).length
    const summaryWords = summary.trim().split(/\s+/).filter(Boolean).length
    return {
      summary,
      originalText: text,
      statistics: {
        originalLength: String(text ?? '').length,
        originalWords,
        summaryLength: summary.length,
        summaryWords,
        compressionRatio: originalWords ? `${(((originalWords - summaryWords) / originalWords) * 100).toFixed(1)}%` : '0.0%',
        lengthCategory: summaryLength,
      },
      model,
      contentType,
      rawResult: result,
    }
  },
})

const chatCompletion = createAction({
  name: 'chat_completion',
  auth: huggingFaceAuth,
  displayName: 'Chat Completion',
  description: 'Generate assistant replies using chat-style LLMs',
  props: {
    useCase: dropdown('Use Case', 'What type of chat assistant are you building?', [
      { label: 'FAQ and Customer Support', value: 'faq' },
      { label: 'Content Generation and Writing', value: 'content' },
      { label: 'General Conversation', value: 'chat' },
      { label: 'Search All Models', value: 'search' },
    ], 'faq'),
    model: Property.Dropdown({
      auth: huggingFaceAuth,
      displayName: 'Chat Model',
      description: 'Select a chat model.',
      required: true,
      defaultValue: 'meta-llama/Llama-3.2-1B-Instruct',
      refreshers: ['useCase'],
      options: async () => staticOptions(await hfModels('text-generation', chatModels)),
    }),
    conversationMode: dropdown('Conversation Mode', 'How do you want to build the conversation?', [
      { label: 'Single Message', value: 'single' },
      { label: 'Multi-turn Conversation', value: 'multi' },
      { label: 'Template-based Response', value: 'template' },
    ], 'single'),
    userMessage: Property.LongText({ displayName: 'User Message', required: false }),
    systemPrompt: Property.LongText({ displayName: 'System Prompt (Optional)', required: false }),
    conversationHistory: Property.Array({ displayName: 'Conversation History', required: false }),
    template: optionalDropdown('Response Template', 'Pre-built templates for common scenarios', [
      { label: 'Customer Support Agent', value: 'support' },
      { label: 'FAQ Assistant', value: 'faq' },
      { label: 'Content Writer', value: 'writer' },
      { label: 'Email Responder', value: 'email' },
      { label: 'E-commerce Assistant', value: 'ecommerce' },
    ]),
    responseLength: optionalDropdown('Response Length', 'How long should the response be?', [
      { label: 'Brief', value: 'brief' },
      { label: 'Normal', value: 'normal' },
      { label: 'Detailed', value: 'detailed' },
      { label: 'Custom', value: 'custom' },
    ], 'normal'),
    customMaxTokens: Property.Number({ displayName: 'Custom Max Tokens', required: false }),
    temperature: Property.Number({ displayName: 'Creativity Level', required: false, defaultValue: 0.7 }),
    topP: Property.Number({ displayName: 'Response Variety', required: false, defaultValue: 0.9 }),
    stopSequences: Property.Array({ displayName: 'Stop Sequences (Optional)', required: false }),
    frequencyPenalty: Property.Number({ displayName: 'Repetition Penalty', required: false, defaultValue: 0 }),
    presencePenalty: Property.Number({ displayName: 'Topic Diversity', required: false, defaultValue: 0 }),
    useCache: Property.Checkbox({ displayName: 'Use Cache', required: false, defaultValue: true }),
    waitForModel: Property.Checkbox({ displayName: 'Wait for Model', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const messages = buildMessages(props)
    const raw = await hfJson(context.auth, props.model, removeEmpty({
      model: props.model,
      messages,
      max_tokens: maxTokens(String(props.responseLength || 'normal'), Number(props.customMaxTokens || 0)),
      temperature: props.temperature ?? 0.7,
      top_p: props.topP ?? 0.9,
      stream: false,
      stop: toStringArray(props.stopSequences),
      frequency_penalty: props.frequencyPenalty,
      presence_penalty: props.presencePenalty,
    }), '/v1/chat/completions')
    const choice = (raw as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }>; usage?: Record<string, number> }).choices?.[0]
    const response = choice?.message?.content ?? ''
    return {
      response,
      conversation: {
        userMessage: props.userMessage || '',
        assistantMessage: response,
        fullConversation: [...messages, { role: 'assistant', content: response }],
      },
      metadata: {
        model: props.model,
        useCase: props.useCase,
        conversationMode: props.conversationMode,
        template: props.template || 'none',
        finishReason: choice?.finish_reason || 'unknown',
      },
      metrics: {
        responseLength: response.length,
        tokensUsed: (raw as { usage?: { total_tokens?: number } }).usage?.total_tokens ?? 0,
        promptTokens: (raw as { usage?: { prompt_tokens?: number } }).usage?.prompt_tokens ?? 0,
        completionTokens: (raw as { usage?: { completion_tokens?: number } }).usage?.completion_tokens ?? 0,
      },
      rawResult: raw,
    }
  },
})

const createImage = createAction({
  name: 'create_image',
  auth: huggingFaceAuth,
  displayName: 'Create Image',
  description: 'Generate images from text prompts using Hugging Face diffusion models',
  props: {
    useCase: dropdown('Use Case', 'What type of image generation do you need?', [
      { label: 'Fast Generation', value: 'speed' },
      { label: 'High Quality', value: 'quality' },
      { label: 'Business Content', value: 'business' },
      { label: 'Search All Models', value: 'search' },
    ], 'quality'),
    model: Property.Dropdown({
      auth: huggingFaceAuth,
      displayName: 'Image Generation Model',
      description: 'Select an image generation model.',
      required: true,
      refreshers: ['useCase'],
      options: async () => staticOptions(await hfModels('text-to-image', imageModels)),
    }),
    prompt: Property.LongText({ displayName: 'Text Prompt', required: true, defaultValue: '' }),
    aspectRatio: optionalDropdown('Aspect Ratio', 'Choose image dimensions', [
      { label: 'Portrait (512x768)', value: 'portrait' },
      { label: 'Landscape (768x512)', value: 'landscape' },
      { label: 'Square (512x512)', value: 'square' },
      { label: 'Wide (1024x576)', value: 'wide' },
      { label: 'Custom Dimensions', value: 'custom' },
    ], 'square'),
    customWidth: Property.Number({ displayName: 'Custom Width', required: false }),
    customHeight: Property.Number({ displayName: 'Custom Height', required: false }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    qualitySettings: optionalDropdown('Quality vs Speed', 'Balance image quality and generation time', [
      { label: 'Fast', value: 'fast' },
      { label: 'Balanced', value: 'balanced' },
      { label: 'High Quality', value: 'quality' },
      { label: 'Maximum Quality', value: 'maximum' },
      { label: 'Custom Steps', value: 'custom' },
    ], 'balanced'),
    customSteps: Property.Number({ displayName: 'Custom Inference Steps', required: false }),
    guidanceScale: Property.Number({ displayName: 'Guidance Scale', required: false, defaultValue: 7.5 }),
    seed: Property.Number({ displayName: 'Seed (Optional)', required: false }),
    scheduler: optionalDropdown('Scheduler', 'Advanced scheduler', [
      { label: 'DPM++ 2M Karras', value: 'DPM++2MKarras' },
      { label: 'Euler A', value: 'EulerA' },
      { label: 'DDIM', value: 'DDIM' },
      { label: 'LMS', value: 'LMS' },
    ]),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const prompt = String(props.prompt ?? '').trim()
    if (!prompt) throw new Error('Please provide a text prompt for image generation.')
    const { width, height } = imageDimensions(String(props.aspectRatio || 'square'), Number(props.customWidth || 0), Number(props.customHeight || 0))
    const steps = inferenceSteps(String(props.qualitySettings || 'balanced'), Number(props.customSteps || 0))
    const response = await hfRequest(context.auth, props.model, {
      body: {
        inputs: prompt,
        parameters: removeEmpty({
          guidance_scale: props.guidanceScale ?? 7.5,
          num_inference_steps: steps,
          width,
          height,
          negative_prompt: props.negativePrompt,
          seed: props.seed === undefined ? undefined : Math.floor(Number(props.seed)),
          scheduler: props.scheduler,
        }),
      },
    })
    const base64Image = await normalizeImageResponse(response)
    return {
      image: base64Image,
      imageData: {
        format: 'PNG',
        width,
        height,
        base64: `data:image/png;base64,${base64Image}`,
      },
      generation: {
        prompt,
        negativePrompt: props.negativePrompt || '',
        model: props.model,
        useCase: props.useCase,
      },
      parameters: {
        width,
        height,
        aspectRatio: props.aspectRatio,
        guidanceScale: props.guidanceScale ?? 7.5,
        inferenceSteps: steps,
        scheduler: props.scheduler || 'auto',
        seed: props.seed || 'random',
      },
      rawResult: response instanceof ArrayBuffer ? { imageBytes: response.byteLength } : response,
    }
  },
})

const objectDetection = createAction({
  name: 'object_detection',
  auth: huggingFaceAuth,
  displayName: 'Object Detection',
  description: 'Detect and locate objects in images with bounding boxes',
  props: {
    useCase: dropdown('Use Case', 'What type of object detection do you need?', [
      { label: 'General Objects', value: 'general' },
      { label: 'Documents and Tables', value: 'documents' },
      { label: 'Security and Monitoring', value: 'security' },
      { label: 'Business and Commerce', value: 'business' },
      { label: 'Search All Models', value: 'search' },
    ], 'general'),
    model: Property.Dropdown({
      auth: huggingFaceAuth,
      displayName: 'Detection Model',
      description: 'Select an object detection model.',
      required: true,
      refreshers: ['useCase'],
      options: async () => staticOptions(await hfModels('object-detection', objectDetectionModels)),
    }),
    image: Property.File({ displayName: 'Image to Analyze', required: true }),
    confidenceThreshold: Property.Number({ displayName: 'Confidence Threshold', required: false, defaultValue: 0.5 }),
    maxDetections: Property.Number({ displayName: 'Max Detections', required: false, defaultValue: 50 }),
    filterSettings: optionalDropdown('Detection Filter', 'How to handle detection results', [
      { label: 'High Confidence Only', value: 'high_confidence' },
      { label: 'Balanced Results', value: 'balanced' },
      { label: 'All Detections', value: 'all_results' },
      { label: 'Custom Threshold', value: 'custom' },
    ], 'balanced'),
    outputFormat: optionalDropdown('Output Format', 'How to structure detection results', [
      { label: 'Business Summary', value: 'business' },
      { label: 'Technical Details', value: 'technical' },
      { label: 'Statistical Analysis', value: 'analytics' },
      { label: 'All Information', value: 'comprehensive' },
    ], 'business'),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const threshold = detectionThreshold(String(props.filterSettings || 'balanced'), Number(props.confidenceThreshold || 0.5))
    const raw = await hfJson(context.auth, props.model, {
      inputs: await fileBase64(props.image),
      parameters: { threshold },
    })
    const results = normalizeDetectionList(raw).slice(0, Number(props.maxDetections || 50))
    const detections = results.map((detection, index) => ({
      id: index + 1,
      label: detection.label,
      confidence: Math.round(detection.score * 100) / 100,
      confidencePercent: Math.round(detection.score * 100),
      boundingBox: detection.box,
    }))
    return {
      detections,
      summary: {
        totalObjectsDetected: detections.length,
        objectCategories: new Set(detections.map(detection => detection.label)).size,
        averageConfidence: averagePercent(results.map(result => result.score)),
      },
      detection: {
        useCase: props.useCase,
        model: props.model,
        threshold,
        maxDetections: props.maxDetections || 50,
      },
      rawResults: raw,
    }
  },
})

const imageClassification = createAction({
  name: 'image_classification',
  auth: huggingFaceAuth,
  displayName: 'Image Classification',
  description: 'Classify images with pre-trained or custom categories',
  props: {
    classificationMode: dropdown('Classification Mode', 'How do you want to classify images?', [
      { label: 'Pre-trained Categories', value: 'standard' },
      { label: 'Custom Categories (Zero-shot)', value: 'zero_shot' },
    ], 'standard'),
    useCase: dropdown('Use Case', 'What type of image classification do you need?', [
      { label: 'Content Moderation and Safety', value: 'moderation' },
      { label: 'General Image Tagging', value: 'general' },
      { label: 'People and Demographics', value: 'people' },
      { label: 'Creative and Media', value: 'creative' },
      { label: 'Business and Commerce', value: 'business' },
      { label: 'Search All Models', value: 'search' },
    ], 'general'),
    model: Property.Dropdown({
      auth: huggingFaceAuth,
      displayName: 'Classification Model',
      description: 'Select an image classification model.',
      required: true,
      refreshers: ['classificationMode', 'useCase'],
      options: async ({ classificationMode }) => {
        const mode = String(classificationMode || 'standard')
        return staticOptions(await hfModels(mode === 'zero_shot' ? 'zero-shot-image-classification' : 'image-classification', mode === 'zero_shot' ? zeroShotImageModels : imageClassificationModels))
      },
    }),
    imageSource: dropdown('Image Source', 'How do you want to provide the image?', [
      { label: 'Upload File', value: 'upload' },
      { label: 'Image URL', value: 'url' },
    ], 'upload'),
    imageFile: Property.File({ displayName: 'Image File', required: true }),
    imageUrl: Property.ShortText({ displayName: 'Image URL', required: false }),
    customCategories: Property.Array({ displayName: 'Custom Categories', required: false }),
    hypothesisTemplate: Property.ShortText({ displayName: 'Classification Template', required: false, defaultValue: 'This image shows {}' }),
    topK: Property.Number({ displayName: 'Number of Results', required: false, defaultValue: 5 }),
    confidenceThreshold: Property.Number({ displayName: 'Confidence Threshold', required: false, defaultValue: 0.1 }),
    outputFormat: optionalDropdown('Output Format', 'How to structure classification results', [
      { label: 'Business Summary', value: 'business' },
      { label: 'Technical Details', value: 'technical' },
      { label: 'Statistical Analysis', value: 'analytics' },
      { label: 'Comprehensive Report', value: 'comprehensive' },
    ], 'business'),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const imageBase64 = props.imageSource === 'url'
      ? await fetchImageBase64(String(props.imageUrl || '').trim())
      : await fileBase64(props.imageFile)

    if (props.classificationMode === 'zero_shot') {
      const categories = toStringArray(props.customCategories)
      if (categories.length === 0) throw new Error('Please provide custom categories for zero-shot classification.')
      const raw = await hfJson(context.auth, props.model, {
        inputs: { image: imageBase64 },
        parameters: {
          candidate_labels: categories,
          hypothesis_template: props.hypothesisTemplate || 'This image shows {}',
        },
      })
      return imageClassificationResponse(raw, props)
    }

    const raw = await hfJson(context.auth, props.model, {
      inputs: imageBase64,
      parameters: { top_k: props.topK || 5 },
    })
    return imageClassificationResponse(raw, props)
  },
})

function imageClassificationResponse(raw: unknown, props: Record<string, unknown>) {
  const threshold = Number(props.confidenceThreshold ?? 0.1)
  const topK = Number(props.topK || 5)
  const results = normalizeClassificationList(raw)
    .filter(result => result.score >= threshold)
    .slice(0, topK)
  const classifications = results.map((result, index) => ({
    rank: index + 1,
    label: result.label,
    confidence: Math.round(result.score * 100) / 100,
    confidencePercent: Math.round(result.score * 100),
    category: result.label,
    isHighConfidence: result.score > 0.7,
    isMediumConfidence: result.score > 0.4 && result.score <= 0.7,
    isLowConfidence: result.score <= 0.4,
  }))
  return {
    classifications,
    summary: {
      topCategory: classifications[0]?.label || 'unknown',
      topConfidence: Math.round((classifications[0]?.confidence || 0) * 100),
      totalCategories: classifications.length,
      highConfidenceResults: classifications.filter(result => result.isHighConfidence).length,
    },
    classification: {
      mode: props.classificationMode,
      useCase: props.useCase,
      model: props.model,
      topCategory: classifications[0]?.label || 'unknown',
      confidence: classifications[0]?.confidence || 0,
    },
    rawResults: raw,
  }
}

type ClassificationResult = { label: string; score: number }
type DetectionResult = { label: string; score: number; box: { xmin: number; ymin: number; xmax: number; ymax: number } }

function normalizeClassificationList(raw: unknown): ClassificationResult[] {
  const value = Array.isArray(raw) && Array.isArray(raw[0]) ? raw[0] : raw
  if (!Array.isArray(value)) return []
  return value
    .filter(entry => entry && typeof entry === 'object' && 'label' in entry && 'score' in entry)
    .map(entry => ({ label: String((entry as { label: unknown }).label), score: Number((entry as { score: unknown }).score) }))
    .filter(entry => Number.isFinite(entry.score))
}

function normalizeZeroShot(raw: unknown): ClassificationResult[] {
  if (raw && typeof raw === 'object' && 'labels' in raw && 'scores' in raw) {
    const labels = (raw as { labels: unknown[] }).labels ?? []
    const scores = (raw as { scores: unknown[] }).scores ?? []
    return labels.map((label, index) => ({ label: String(label), score: Number(scores[index] ?? 0) }))
  }
  return normalizeClassificationList(raw)
}

function normalizeDetectionList(raw: unknown): DetectionResult[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(entry => entry && typeof entry === 'object' && 'label' in entry && 'score' in entry && 'box' in entry)
    .map(entry => entry as DetectionResult)
}

function summaryBounds(mode: string, customMin: number, customMax: number): [number, number] {
  if (mode === 'brief') return [30, 80]
  if (mode === 'detailed') return [150, 300]
  if (mode === 'custom') return [customMin || 50, customMax || 150]
  return [80, 150]
}

function maxTokens(mode: string, customMax: number): number {
  if (mode === 'brief') return 100
  if (mode === 'detailed') return 400
  if (mode === 'custom') return customMax || 200
  return 200
}

function buildMessages(props: Record<string, unknown>): Array<{ role: string; content: string }> {
  const messages: Array<{ role: string; content: string }> = []
  const systemPrompt = String(props.systemPrompt || defaultSystemPrompt(String(props.template || ''), String(props.useCase || 'chat'))).trim()
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt })

  if (props.conversationMode === 'multi' && Array.isArray(props.conversationHistory)) {
    for (const entry of props.conversationHistory) {
      if (entry && typeof entry === 'object' && 'role' in entry && 'content' in entry) {
        messages.push({ role: String((entry as { role: unknown }).role), content: String((entry as { content: unknown }).content) })
      }
    }
  }

  const userMessage = String(props.userMessage || '').trim()
  if (!userMessage && props.conversationMode !== 'multi') throw new Error('Please provide a user message.')
  if (userMessage) messages.push({ role: 'user', content: userMessage })
  if (messages.length === 0) throw new Error('No messages provided for the conversation.')
  return messages
}

function defaultSystemPrompt(template: string, useCase: string): string {
  const templates: Record<string, string> = {
    support: 'You are a helpful customer support agent. Be empathetic, professional, and solution-focused.',
    faq: 'You are an FAQ assistant. Provide concise, accurate answers.',
    writer: 'You are a professional content writer. Create clear and useful content.',
    email: 'You are an email response assistant. Write professional and concise emails.',
    ecommerce: 'You are an e-commerce assistant. Help customers with product information, shipping, and returns.',
  }
  if (templates[template]) return templates[template]
  if (useCase === 'content') return 'You are a professional content creator.'
  if (useCase === 'faq') return 'You are a helpful FAQ assistant.'
  return 'You are a helpful AI assistant.'
}

function imageDimensions(mode: string, customWidth: number, customHeight: number): { width: number; height: number } {
  if (mode === 'portrait') return { width: 512, height: 768 }
  if (mode === 'landscape') return { width: 768, height: 512 }
  if (mode === 'wide') return { width: 1024, height: 576 }
  if (mode === 'custom') return { width: customWidth || 512, height: customHeight || 512 }
  return { width: 512, height: 512 }
}

function inferenceSteps(mode: string, customSteps: number): number {
  if (mode === 'fast') return 15
  if (mode === 'quality') return 40
  if (mode === 'maximum') return 60
  if (mode === 'custom') return customSteps || 25
  return 25
}

async function normalizeImageResponse(response: unknown): Promise<string> {
  if (response instanceof ArrayBuffer) return arrayBufferToBase64(response)
  if (response && typeof response === 'object') {
    const body = response as { data?: Array<{ b64_json?: string }>; output?: string[]; image?: string }
    if (body.data?.[0]?.b64_json) return body.data[0].b64_json
    if (body.image) return body.image.includes(',') ? body.image.slice(body.image.indexOf(',') + 1) : body.image
    if (body.output?.[0]) {
      if (body.output[0].startsWith('data:')) return body.output[0].slice(body.output[0].indexOf(',') + 1)
      return fetchImageBase64(body.output[0])
    }
  }
  throw new Error('Hugging Face did not return an image payload.')
}

function detectionThreshold(mode: string, customThreshold: number): number {
  if (mode === 'high_confidence') return 0.7
  if (mode === 'all_results') return 0.1
  if (mode === 'custom') return customThreshold
  return 0.5
}

function averagePercent(values: number[]): number {
  if (values.length === 0) return 0
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100)
}

export const huggingface = createPiece({
  displayName: 'Hugging Face',
  description: 'Run inference on 100,000+ open ML models for NLP, vision, and audio tasks',
  auth: huggingFaceAuth,
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/huggingface.svg',
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  authors: ['Ani-4x'],
  actions: [
    documentQuestionAnswering,
    languageTranslation,
    textClassification,
    textSummarization,
    chatCompletion,
    createImage,
    objectDetection,
    imageClassification,
  ],
  triggers: [],
})
