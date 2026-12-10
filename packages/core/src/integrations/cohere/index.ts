import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { aiProviderModelProp } from '../ai-model-catalog'

const BASE_URL = 'https://api.cohere.com/v2'

async function cohereRequest(apiKey: string, path: string, body: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Cohere API error (${response.status}): ${error}`)
  }
  return response.json()
}

const chatAction = createAction({
  name: 'chat',
  displayName: 'Chat',
  description: 'Generate a response using Cohere chat models',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('cohere', 'language', {
      description: 'Cohere chat model to use. Options refresh from the current model catalog when available.',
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
      defaultValue: 0.3,
    }),
  },
  async run(context) {
    const { model, message, system, temperature } = context.propsValue as unknown as {
      model: string; message: string; system?: string; temperature?: number
    }
    const messages: Array<{ role: string; content: string }> = []
    if (system) messages.push({ role: 'system', content: system })
    messages.push({ role: 'user', content: message })
    return cohereRequest(context.auth as unknown as string, '/chat', {
      model,
      messages,
      ...(temperature != null && { temperature }),
    })
  },
})

const embedAction = createAction({
  name: 'embed',
  displayName: 'Create Embeddings',
  description: 'Generate embeddings for text using Cohere embed models',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('cohere', 'embedding', {
      description: 'Cohere embedding model to use.',
    }),
    texts: Property.Array({
      displayName: 'Texts',
      description: 'List of texts to embed',
      required: true,
    }),
    inputType: Property.StaticDropdown({
      displayName: 'Input Type',
      description: 'Type of input text',
      required: true,
      defaultValue: 'search_document',
      options: {
        options: [
          { label: 'Search Document', value: 'search_document' },
          { label: 'Search Query', value: 'search_query' },
          { label: 'Classification', value: 'classification' },
          { label: 'Clustering', value: 'clustering' },
        ],
      },
    }),
  },
  async run(context) {
    const { model, texts, inputType } = context.propsValue as unknown as {
      model: string; texts: string[]; inputType: string
    }
    return cohereRequest(context.auth as unknown as string, '/embed', {
      model,
      texts,
      input_type: inputType,
      embedding_types: ['float'],
    })
  },
})

const rerankAction = createAction({
  name: 'rerank',
  displayName: 'Rerank',
  description: 'Rerank documents by relevance to a query',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('cohere', 'rerank', {
      description: 'Cohere rerank model to use.',
    }),
    query: Property.ShortText({
      displayName: 'Query',
      description: 'The search query',
      required: true,
    }),
    documents: Property.Array({
      displayName: 'Documents',
      description: 'List of documents to rerank',
      required: true,
    }),
    topN: Property.Number({
      displayName: 'Top N',
      description: 'Number of results to return',
      required: false,
      defaultValue: 3,
    }),
  },
  async run(context) {
    const { model, query, documents, topN } = context.propsValue as unknown as {
      model: string; query: string; documents: string[]; topN?: number
    }
    return cohereRequest(context.auth as unknown as string, '/rerank', {
      model,
      query,
      documents,
      ...(topN != null && { top_n: topN }),
    })
  },
})

export const cohere = createPiece({
  displayName: 'Cohere',
  description: 'AI platform for enterprise text generation, embeddings, and reranking',
  logoUrl: 'https://cdn.activepieces.com/pieces/cohere.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Cohere API key',
    required: true,
  }),
  actions: [chatAction, embedAction, rerankAction],
  triggers: [],
})
