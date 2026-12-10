import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const INPUT_API_URL = 'https://europe-west1-tagr-prod.cloudfunctions.net/addToNodeV2'

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (!value) return {}
  if (typeof value === 'object') return value as Record<string, unknown>
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>
  throw new Error('Expected a JSON object.')
}

async function tanaRequest(token: string, body: Record<string, unknown>): Promise<any> {
  const response = await fetch(INPUT_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Tana Input API error (${response.status}): ${text}`)
  return data
}

const targetNodeId = Property.ShortText({ displayName: 'Target Node ID', description: 'Destination node ID from Tana.', required: true })

const addNodes = createAction({
  name: 'add_nodes',
  displayName: 'Add Nodes',
  description: 'Send a raw addToNodeV2 payload to Tana Input API.',
  requireAuth: true,
  props: {
    targetNodeId,
    nodes: Property.Array({ displayName: 'Nodes', description: 'Array of Tana node JSON objects.', required: true }),
  },
  async run(context) {
    const { targetNodeId, nodes } = context.propsValue as unknown as { targetNodeId: string; nodes: unknown[] }
    return tanaRequest(context.auth as unknown as string, { targetNodeId, nodes })
  },
})

const addReadingNote = createAction({
  name: 'add_reading_note',
  displayName: 'Add Reading Note',
  description: 'Create a Tana node for a saved article, source, or research note.',
  requireAuth: true,
  props: {
    targetNodeId,
    title: Property.ShortText({ displayName: 'Title', required: true }),
    url: Property.ShortText({ displayName: 'URL', required: false }),
    note: Property.LongText({ displayName: 'Note', required: false }),
    supertags: Property.Array({ displayName: 'Supertags', required: false }),
    children: Property.Array({ displayName: 'Children', description: 'Optional child node objects.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { targetNodeId: string; title: string; url?: string; note?: string; supertags?: string[]; children?: unknown[] }
    const children = [...(props.children ?? [])]
    if (props.url) children.push({ name: 'URL', dataType: 'url', value: props.url })
    if (props.note) children.push({ name: 'Note', description: props.note })
    return tanaRequest(context.auth as unknown as string, {
      targetNodeId: props.targetNodeId,
      nodes: [{ name: props.title, supertags: props.supertags, children }],
    })
  },
})

const createField = createAction({
  name: 'create_field',
  displayName: 'Create Field',
  description: 'Create a Tana field node through the Input API.',
  requireAuth: true,
  props: {
    targetNodeId,
    name: Property.ShortText({ displayName: 'Field Name', required: true }),
    dataType: Property.ShortText({ displayName: 'Data Type', description: 'For example url, date, boolean, or plain.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { targetNodeId: string; name: string; dataType?: string }
    return tanaRequest(context.auth as unknown as string, {
      targetNodeId: props.targetNodeId,
      nodes: [{ name: props.name, type: 'field', dataType: props.dataType }],
    })
  },
})

const createSupertag = createAction({
  name: 'create_supertag',
  displayName: 'Create Supertag',
  description: 'Create a Tana supertag node with optional schema JSON.',
  requireAuth: true,
  props: {
    targetNodeId,
    name: Property.ShortText({ displayName: 'Supertag Name', required: true }),
    schema: Property.Json({ displayName: 'Schema', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { targetNodeId: string; name: string; schema?: unknown }
    return tanaRequest(context.auth as unknown as string, {
      targetNodeId: props.targetNodeId,
      nodes: [{ name: props.name, supertags: ['supertag'], ...parseJsonObject(props.schema) }],
    })
  },
})

export const tana = createPiece({
  displayName: 'Tana',
  description: 'Capture reading notes and structured nodes into Tana through the official Input API.',
  logoUrl: 'https://weavz.io/integrations/tana.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'Input API Token',
    description: 'Tana Input API token.',
    required: true,
  }),
  actions: [addNodes, addReadingNote, createField, createSupertag],
  triggers: [],
})
