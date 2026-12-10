import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const DEFAULT_BASE_URL = 'https://libretranslate.com'

async function libreRequest(
  apiKey: string | undefined,
  baseUrl: string,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`LibreTranslate API error (${response.status}): ${error}`)
  }
  return response.json()
}

const translateTextAction = createAction({
  name: 'translate_text',
  displayName: 'Translate Text',
  description: 'Translate text from one language to another',
  requireAuth: false,
  props: {
    text: Property.LongText({ displayName: 'Text', description: 'Text to translate', required: true }),
    source: Property.ShortText({
      displayName: 'Source Language',
      description: 'Source language code (e.g. "en", "fr") or "auto" for auto-detection',
      required: true,
      defaultValue: 'auto',
    }),
    target: Property.ShortText({
      displayName: 'Target Language',
      description: 'Target language code (e.g. "es", "de")',
      required: true,
    }),
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'LibreTranslate instance URL (default: https://libretranslate.com)',
      required: false,
      defaultValue: DEFAULT_BASE_URL,
    }),
  },
  async run(context) {
    const { text, source, target, baseUrl } = context.propsValue as unknown as {
      text: string
      source: string
      target: string
      baseUrl?: string
    }
    const apiKey = context.auth as unknown as string | undefined
    return libreRequest(apiKey, baseUrl ?? DEFAULT_BASE_URL, '/translate', 'POST', {
      q: text,
      source,
      target,
      ...(apiKey && { api_key: apiKey }),
    })
  },
})

const detectLanguageAction = createAction({
  name: 'detect_language',
  displayName: 'Detect Language',
  description: 'Detect the language of a given text',
  requireAuth: false,
  props: {
    text: Property.LongText({ displayName: 'Text', description: 'Text to detect language of', required: true }),
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'LibreTranslate instance URL (default: https://libretranslate.com)',
      required: false,
      defaultValue: DEFAULT_BASE_URL,
    }),
  },
  async run(context) {
    const { text, baseUrl } = context.propsValue as unknown as { text: string; baseUrl?: string }
    const apiKey = context.auth as unknown as string | undefined
    return libreRequest(apiKey, baseUrl ?? DEFAULT_BASE_URL, '/detect', 'POST', {
      q: text,
      ...(apiKey && { api_key: apiKey }),
    })
  },
})

const listLanguagesAction = createAction({
  name: 'list_languages',
  displayName: 'List Languages',
  description: 'List all supported languages',
  requireAuth: false,
  props: {
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'LibreTranslate instance URL (default: https://libretranslate.com)',
      required: false,
      defaultValue: DEFAULT_BASE_URL,
    }),
  },
  async run(context) {
    const { baseUrl } = context.propsValue as unknown as { baseUrl?: string }
    const apiKey = context.auth as unknown as string | undefined
    return libreRequest(apiKey, baseUrl ?? DEFAULT_BASE_URL, '/languages', 'GET')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to a LibreTranslate instance',
  requireAuth: false,
  props: {
    baseUrl: Property.ShortText({
      displayName: 'Base URL',
      description: 'LibreTranslate instance URL (default: https://libretranslate.com)',
      required: false,
      defaultValue: DEFAULT_BASE_URL,
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { baseUrl, method, path, body } = context.propsValue as unknown as {
      baseUrl?: string
      method: string
      path: string
      body?: Record<string, unknown>
    }
    const apiKey = context.auth as unknown as string | undefined
    return libreRequest(apiKey, baseUrl ?? DEFAULT_BASE_URL, path, method, body ?? undefined)
  },
})

export const libretranslate = createPiece({
  displayName: 'LibreTranslate',
  description: 'Free and open source machine translation API',
  logoUrl: 'https://weavz.io/integrations/libretranslate.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your LibreTranslate API key (optional for public instances)',
    required: false,
  }),
  actions: [translateTextAction, detectLanguageAction, listLanguagesAction, customApiCallAction],
  triggers: [],
})
