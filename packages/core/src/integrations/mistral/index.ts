import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { aiProviderModelProp } from '../ai-model-catalog'

const BASE_URL = 'https://api.mistral.ai/v1'

type JsonObject = Record<string, unknown>

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    result[key] = value
  }
  return result
}

async function mistralRequest(apiKey: string, path: string, method: string, body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Mistral API error (${response.status}): ${error}`)
  }
  return response.json()
}

const chatAction = createAction({
  name: 'chat',
  displayName: 'Chat',
  description: 'Generate a response using Mistral chat models',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('mistral', 'language', {
      description: 'Mistral chat model to use. Options refresh from the current model catalog when available.',
    }),
    message: Property.LongText({
      displayName: 'Message',
      description: 'The user message to send',
      required: true,
    }),
    system: Property.LongText({
      displayName: 'System Prompt',
      description: 'Optional system prompt',
      required: false,
    }),
    temperature: Property.Number({
      displayName: 'Temperature',
      description: 'Sampling temperature (0-1)',
      required: false,
      defaultValue: 0.7,
    }),
  },
  async run(context) {
    const { model, message, system, temperature } = context.propsValue as unknown as {
      model: string; message: string; system?: string; temperature?: number
    }
    const messages: Array<{ role: string; content: string }> = []
    if (system) messages.push({ role: 'system', content: system })
    messages.push({ role: 'user', content: message })
    return mistralRequest(context.auth as unknown as string, '/chat/completions', 'POST', {
      model,
      messages,
      ...(temperature != null && { temperature }),
    })
  },
})

const embedAction = createAction({
  name: 'embed',
  displayName: 'Create Embeddings',
  description: 'Generate embeddings using Mistral embedding models',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('mistral', 'embedding', {
      description: 'Mistral embedding model to use.',
    }),
    input: Property.Array({
      displayName: 'Input',
      description: 'List of texts to embed',
      required: true,
    }),
  },
  async run(context) {
    const { model, input } = context.propsValue as unknown as { model: string; input: string[] }
    return mistralRequest(context.auth as unknown as string, '/embeddings', 'POST', {
      model,
      input,
    })
  },
})

const ocrProcessAction = createAction({
  name: 'ocr_process',
  displayName: 'Process OCR',
  description: 'Extract markdown, layout, tables, images, and optional document annotations with Mistral OCR.',
  requireAuth: true,
  props: {
    documentType: Property.StaticDropdown({
      displayName: 'Document Type',
      required: true,
      defaultValue: 'document_url',
      options: {
        options: [
          { label: 'Document URL', value: 'document_url' },
          { label: 'Image URL', value: 'image_url' },
          { label: 'File ID', value: 'file_id' },
        ],
      },
    }),
    documentUrl: Property.ShortText({
      displayName: 'Document or Image URL',
      description: 'Public or signed URL for a PDF/document or image. Leave empty when using File ID.',
      required: false,
    }),
    fileId: Property.ShortText({
      displayName: 'File ID',
      description: 'Mistral file ID uploaded with purpose ocr. Leave empty when using a URL.',
      required: false,
    }),
    model: Property.ShortText({
      displayName: 'Model',
      required: false,
      defaultValue: 'mistral-ocr-latest',
    }),
    pages: Property.ShortText({
      displayName: 'Pages',
      description: 'Optional pages such as 0,1,2 or 0-5. Page numbers start from 0.',
      required: false,
    }),
    tableFormat: Property.StaticDropdown({
      displayName: 'Table Format',
      required: false,
      defaultValue: 'markdown',
      options: {
        options: [
          { label: 'Markdown', value: 'markdown' },
          { label: 'HTML', value: 'html' },
        ],
      },
    }),
    includeImageBase64: Property.Checkbox({
      displayName: 'Include Image Base64',
      description: 'Return extracted images inline. This can produce large responses.',
      required: false,
      defaultValue: false,
    }),
    imageLimit: Property.Number({
      displayName: 'Image Limit',
      description: 'Optional maximum number of images to extract.',
      required: false,
    }),
    imageMinSize: Property.Number({
      displayName: 'Image Minimum Size',
      description: 'Optional minimum height and width for extracted images.',
      required: false,
    }),
    extractHeader: Property.Checkbox({
      displayName: 'Extract Header',
      required: false,
      defaultValue: false,
    }),
    extractFooter: Property.Checkbox({
      displayName: 'Extract Footer',
      required: false,
      defaultValue: false,
    }),
    documentAnnotationPrompt: Property.LongText({
      displayName: 'Document Annotation Prompt',
      description: 'Optional prompt for structured document-level extraction. JSON object mode is requested when provided.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      documentType: 'document_url' | 'image_url' | 'file_id'
      documentUrl?: string
      fileId?: string
      model?: string
      pages?: string
      tableFormat?: string
      includeImageBase64?: boolean
      imageLimit?: number
      imageMinSize?: number
      extractHeader?: boolean
      extractFooter?: boolean
      documentAnnotationPrompt?: string
    }
    let document: JsonObject
    if (props.documentType === 'file_id') {
      if (!props.fileId) throw new Error('File ID is required when Document Type is File ID.')
      document = { file_id: props.fileId }
    } else {
      if (!props.documentUrl) throw new Error('Document or Image URL is required when using a URL document type.')
      document = { type: props.documentType, [props.documentType]: props.documentUrl }
    }
    return mistralRequest(context.auth as unknown as string, '/ocr', 'POST', compact({
      model: props.model || 'mistral-ocr-latest',
      document,
      pages: props.pages,
      table_format: props.tableFormat || 'markdown',
      include_image_base64: props.includeImageBase64,
      image_limit: props.imageLimit,
      image_min_size: props.imageMinSize,
      extract_header: props.extractHeader,
      extract_footer: props.extractFooter,
      document_annotation_prompt: props.documentAnnotationPrompt,
      document_annotation_format: props.documentAnnotationPrompt ? { type: 'json_object' } : undefined,
    }))
  },
})

export const mistral = createPiece({
  displayName: 'Mistral AI',
  description: 'Open-weight AI models for text generation, embeddings, and OCR document processing',
  logoUrl: 'https://mistral.ai/',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Mistral AI API key',
    required: true,
  }),
  actions: [chatAction, embedAction, ocrProcessAction],
  triggers: [],
})
