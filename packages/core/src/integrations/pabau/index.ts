import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

const BASE_URL = 'https://api.pabau.com'

function parseJson(value: unknown, label: string): JsonObject {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
  }
  throw new Error(`${label} must be a JSON object.`)
}

async function request(apiKey: string, path: string, method: Method = 'GET', body?: JsonObject) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Pabau API error (${response.status}): ${text || response.statusText}`)
  return data
}

function resourceActions(resource: string, singular: string, display: string) {
  const idProp = `${singular}Id`
  const path = `/${resource}`
  return [
    createAction({
      name: `get_${singular}`,
      displayName: `Get ${display}`,
      description: `Get one Pabau ${display.toLowerCase()} by ID. Use only when detail is needed.`,
      requireAuth: true,
      props: { [idProp]: Property.ShortText({ displayName: `${display} ID`, required: true }) },
      async run(context) {
        const id = (context.propsValue as Record<string, string>)[idProp]
        return request(context.auth as unknown as string, `${path}/${encodeURIComponent(id)}`)
      },
    }),
    createAction({
      name: `create_${singular}`,
      displayName: `Create ${display}`,
      description: `Create a Pabau ${display.toLowerCase()} using the documented request body.`,
      requireAuth: true,
      props: { body: Property.Json({ displayName: `${display} Body`, required: true }) },
      async run(context) {
        return request(context.auth as unknown as string, path, 'POST', parseJson((context.propsValue as { body: unknown }).body, `${display} Body`))
      },
    }),
    createAction({
      name: `update_${singular}`,
      displayName: `Update ${display}`,
      description: `Patch a Pabau ${display.toLowerCase()} by ID using only fields that should change.`,
      requireAuth: true,
      props: {
        [idProp]: Property.ShortText({ displayName: `${display} ID`, required: true }),
        body: Property.Json({ displayName: `${display} Update`, required: true }),
      },
      async run(context) {
        const props = context.propsValue as Record<string, unknown>
        return request(context.auth as unknown as string, `${path}/${encodeURIComponent(String(props[idProp]))}`, 'PATCH', parseJson(props.body, `${display} Update`))
      },
    }),
    createAction({
      name: `delete_${singular}`,
      displayName: `Delete ${display}`,
      description: `Delete a Pabau ${display.toLowerCase()} by ID.`,
      requireAuth: true,
      props: { [idProp]: Property.ShortText({ displayName: `${display} ID`, required: true }) },
      async run(context) {
        const id = (context.propsValue as Record<string, string>)[idProp]
        return request(context.auth as unknown as string, `${path}/${encodeURIComponent(id)}`, 'DELETE')
      },
    }),
  ]
}

export const pabau = createPiece({
  displayName: 'Pabau',
  description: 'Clinic and medical-spa practice management API for patients, appointments, treatments, and invoices.',
  auth: PieceAuth.SecretText({ displayName: 'API Key', description: 'Pabau private app API key.', required: true }),
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://cdn.activepieces.com/pieces/pabau.png',
  categories: [PieceCategory.PRODUCTIVITY],
  authors: ['weavz'],
  actions: [
    ...resourceActions('patients', 'patient', 'Patient'),
    ...resourceActions('appointments', 'appointment', 'Appointment'),
    ...resourceActions('treatments', 'treatment', 'Treatment'),
    ...resourceActions('invoices', 'invoice', 'Invoice'),
  ],
  triggers: [],
})
