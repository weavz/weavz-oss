import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

async function request(auth: unknown, path: string) {
  const response = await fetch(`https://api.mezmo.com/v3/pipeline${path}`, { redirect: 'manual', headers: { Authorization: `Token ${secretTextValue(auth)}`, Accept: 'application/json' } })
  if (!response.ok) throw new Error(`Mezmo request failed (${response.status})`)
  return response.json()
}
const list = createAction({ name: 'list_pipelines', displayName: 'List Pipelines', description: 'List telemetry pipelines.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '') } })
const get = createAction({ name: 'get_pipeline', displayName: 'Get Pipeline', description: 'Get a telemetry pipeline by ID.', requireAuth: true, props: { pipelineId: Property.ShortText({ displayName: 'Pipeline ID', required: true }) }, async run(c) { const id = c.propsValue.pipelineId?.trim(); if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid pipeline ID'); return request(c.auth, `/${id}`) } })
export const mezmo = createPiece({ displayName: 'Mezmo', description: 'List and inspect telemetry pipelines using a Pipeline service key.', logoUrl: 'https://weavz.io/integrations/mezmo.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'Pipeline Service Key', required: true }), actions: [list, get], triggers: [] })
