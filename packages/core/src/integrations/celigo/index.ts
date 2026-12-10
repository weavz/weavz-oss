import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const hosts = { US: 'https://api.integrator.io', EU: 'https://api.eu.integrator.io', AU: 'https://api.au.integrator.io', CA: 'https://api.ca.integrator.io' } as const
const getFlow = createAction({
  name: 'get_flow', displayName: 'Get Flow Metadata', description: 'Read basic metadata for a Celigo flow. Detailed configuration is omitted because it can contain sensitive information.', requireAuth: true,
  props: { region: Property.StaticDropdown({ displayName: 'Account Region', required: true, options: { options: Object.keys(hosts).map(value => ({ label: value, value })) } }), flowId: Property.ShortText({ displayName: 'Flow ID', required: true }) },
  async run(c) {
    const { region, flowId } = c.propsValue
    if (!Object.prototype.hasOwnProperty.call(hosts, region) || !/^[A-Za-z0-9_-]{1,100}$/.test(flowId)) throw new Error('Invalid region or flow ID')
    const key = secretTextValue(c.auth)
    const r = await fetch(`${hosts[region as keyof typeof hosts]}/v1/flows/${flowId}`, { redirect: 'manual', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } })
    if (r.status >= 300 && r.status < 400) throw new Error(`Celigo request failed (${r.status})`)
    if (!r.ok) throw new Error(`Celigo request failed (${r.status})`)
    const data = await r.json() as Record<string, unknown>
    if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data._id !== 'string') throw new Error('Invalid Celigo flow response')
    return { id: data._id, name: typeof data.name === 'string' ? data.name : undefined, disabled: typeof data.disabled === 'boolean' ? data.disabled : undefined, integrationId: typeof data._integrationId === 'string' ? data._integrationId : undefined, createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined, lastModified: typeof data.lastModified === 'string' ? data.lastModified : undefined }
  },
})
export const celigo = createPiece({ displayName: 'Celigo', description: 'Read basic metadata for Celigo flows.', logoUrl: 'https://weavz.io/integrations/celigo.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'API Token', description: 'Use an account and environment scoped Celigo API token.', required: true }), actions: [getFlow], triggers: [] })
