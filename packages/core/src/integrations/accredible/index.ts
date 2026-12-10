import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type AccredibleAuth = { apiKey: string; baseUrl?: string }

const pageProps = {
  page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  search: Property.ShortText({ displayName: 'Search', required: false }),
}

function apiBase(auth: AccredibleAuth): string {
  return (auth.baseUrl || 'https://api.accredible.com').replace(/\/+$/, '')
}

function jsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const parsed = JSON.parse(value) as unknown
    if (Array.isArray(parsed)) return parsed
  }
  throw new Error(`${label} must be a JSON array.`)
}

async function accredibleRequest(auth: AccredibleAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${apiBase(auth)}${path}`, {
    method,
    headers: {
      Authorization: `Token token=${auth.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok && response.status !== 207) throw new Error(`Accredible API error (${response.status}): ${text}`)
  return data
}

function pageQuery(props: { page?: number; pageSize?: number; search?: string }) {
  const params = new URLSearchParams()
  if (props.page) params.set('page', String(props.page))
  if (props.pageSize) params.set('page_size', String(props.pageSize))
  if (props.search) params.set('q', props.search)
  return params.toString() ? `?${params}` : ''
}

const listCredentialsAction = createAction({
  name: 'list_credentials',
  displayName: 'List Credentials',
  description: 'List Accredible credentials with narrow pagination.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    return accredibleRequest(context.auth as unknown as AccredibleAuth, `/v1/credentials${pageQuery(context.propsValue as any)}`)
  },
})

const getCredentialAction = createAction({
  name: 'get_credential',
  displayName: 'Get Credential',
  description: 'Get one Accredible credential by ID.',
  requireAuth: true,
  props: { credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }) },
  async run(context) {
    const { credentialId } = context.propsValue as { credentialId: string }
    return accredibleRequest(context.auth as unknown as AccredibleAuth, `/v1/credentials/${credentialId}`)
  },
})

const createCredentialAction = createAction({
  name: 'create_credential',
  displayName: 'Create Credential',
  description: 'Create and optionally publish an Accredible certificate or badge credential.',
  requireAuth: true,
  props: {
    groupId: Property.Number({ displayName: 'Group ID', required: true }),
    recipientName: Property.ShortText({ displayName: 'Recipient Name', required: true }),
    recipientEmail: Property.ShortText({ displayName: 'Recipient Email', required: true }),
    recipientId: Property.ShortText({ displayName: 'Recipient External ID', required: false }),
    name: Property.ShortText({ displayName: 'Credential Name', required: false }),
    description: Property.LongText({ displayName: 'Credential Description', required: false }),
    issuedOn: Property.ShortText({ displayName: 'Issued On', description: 'YYYY-MM-DD.', required: false }),
    expiredOn: Property.ShortText({ displayName: 'Expired On', description: 'YYYY-MM-DD.', required: false }),
    approve: Property.Checkbox({ displayName: 'Publish Credential', required: false, defaultValue: true }),
    privateCredential: Property.Checkbox({ displayName: 'Private Credential', required: false }),
    customAttributes: Property.Json({ displayName: 'Custom Attributes', required: false }),
    metaData: Property.Json({ displayName: 'Meta Data', required: false }),
    evidenceItems: Property.Json({ displayName: 'Evidence Items', description: 'Array of Accredible evidence item objects.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const recipient: Record<string, unknown> = { name: props.recipientName, email: props.recipientEmail }
    if (props.recipientId) recipient.id = props.recipientId
    const credential: Record<string, unknown> = { recipient, group_id: props.groupId }
    for (const [from, to] of [['name', 'name'], ['description', 'description'], ['issuedOn', 'issued_on'], ['expiredOn', 'expired_on']] as const) {
      if (props[from]) credential[to] = props[from]
    }
    if (props.approve !== undefined) credential.approve = props.approve
    if (props.privateCredential !== undefined) credential.private = props.privateCredential
    if (props.customAttributes) credential.custom_attributes = jsonObject(props.customAttributes, 'Custom Attributes')
    if (props.metaData) credential.meta_data = jsonObject(props.metaData, 'Meta Data')
    if (props.evidenceItems) credential.evidence_items = jsonArray(props.evidenceItems, 'Evidence Items')
    return accredibleRequest(context.auth as unknown as AccredibleAuth, '/v1/credentials', 'POST', { credential })
  },
})

const bulkCreateCredentialsAction = createAction({
  name: 'bulk_create_credentials',
  displayName: 'Bulk Create Credentials',
  description: 'Create a batch of Accredible credentials. Keep batches within Accredible API limits.',
  requireAuth: true,
  props: {
    credentials: Property.Json({ displayName: 'Credentials', description: 'Array of credential payloads.', required: true }),
    apiVersion: Property.StaticDropdown({ displayName: 'API Version', required: true, defaultValue: 'v2', options: { options: [{ label: 'v2', value: 'v2' }, { label: 'v1', value: 'v1' }] } }),
  },
  async run(context) {
    const { credentials, apiVersion } = context.propsValue as { credentials: unknown; apiVersion: string }
    return accredibleRequest(context.auth as unknown as AccredibleAuth, `/${apiVersion}/credentials/bulk_create`, 'POST', { credentials: jsonArray(credentials, 'Credentials') })
  },
})

const updateCredentialAction = createAction({
  name: 'update_credential',
  displayName: 'Update Credential',
  description: 'Update Accredible credential fields.',
  requireAuth: true,
  props: { credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }), credential: Property.Json({ displayName: 'Credential Fields', required: true }) },
  async run(context) {
    const { credentialId, credential } = context.propsValue as { credentialId: string; credential: unknown }
    return accredibleRequest(context.auth as unknown as AccredibleAuth, `/v1/credentials/${credentialId}`, 'PUT', { credential: jsonObject(credential, 'Credential Fields') })
  },
})

const deleteCredentialAction = createAction({
  name: 'delete_credential',
  displayName: 'Delete Credential',
  description: 'Delete or revoke an Accredible credential.',
  requireAuth: true,
  props: { credentialId: Property.ShortText({ displayName: 'Credential ID', required: true }) },
  async run(context) {
    const { credentialId } = context.propsValue as { credentialId: string }
    return accredibleRequest(context.auth as unknown as AccredibleAuth, `/v1/credentials/${credentialId}`, 'DELETE')
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Accredible groups, which represent courses or qualifications.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    return accredibleRequest(context.auth as unknown as AccredibleAuth, `/v1/groups${pageQuery(context.propsValue as any)}`)
  },
})

const listDesignsAction = createAction({
  name: 'list_designs',
  displayName: 'List Designs',
  description: 'List Accredible credential designs.',
  requireAuth: true,
  props: pageProps,
  async run(context) {
    return accredibleRequest(context.auth as unknown as AccredibleAuth, `/v1/designs${pageQuery(context.propsValue as any)}`)
  },
})

const newCredentialTrigger = createTrigger({
  name: 'new_credential',
  displayName: 'New Credential',
  description: 'Poll for newly created Accredible credentials. The first run stores a baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: { pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }) },
  sampleData: { credential: { id: '10000005', recipient: { email: 'student@example.com' }, issued_on: '2026-06-22' } },
  async onEnable(context) {
    const result = await accredibleRequest(context.auth as unknown as AccredibleAuth, `/v1/credentials${pageQuery({ page: 1, pageSize: 1 })}`) as any
    const latest = Array.isArray(result?.credentials) ? result.credentials[0]?.id : result?.credential?.id
    if (latest) await context.store.put('lastCredentialId', latest)
  },
  async onDisable(context) {
    await context.store.delete('lastCredentialId')
  },
  async run(context) {
    const { pageSize } = context.propsValue as { pageSize?: number }
    const result = await accredibleRequest(context.auth as unknown as AccredibleAuth, `/v1/credentials${pageQuery({ page: 1, pageSize: pageSize ?? 20 })}`) as any
    const credentials = Array.isArray(result?.credentials) ? result.credentials : Array.isArray(result?.data) ? result.data : []
    const lastCredentialId = await context.store.get<string>('lastCredentialId')
    if (!credentials.length) return []
    await context.store.put('lastCredentialId', credentials[0].id)
    if (!lastCredentialId) return []
    const index = credentials.findIndex((credential: any) => String(credential.id) === String(lastCredentialId))
    return (index === -1 ? credentials : credentials.slice(0, index)).reverse()
  },
})

export const accredible = createPiece({
  displayName: 'Accredible',
  description: 'Digital certificates, badges, groups, and credential engagement',
  logoUrl: 'https://weavz.io/integrations/accredible.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Accredible API key and region.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }),
      baseUrl: Property.StaticDropdown({ displayName: 'API Region', required: false, defaultValue: 'https://api.accredible.com', options: { options: [
        { label: 'US', value: 'https://api.accredible.com' },
        { label: 'EU', value: 'https://eu.api.accredible.com' },
        { label: 'Sandbox', value: 'https://sandbox.api.accredible.com' },
      ] } }),
    },
  }),
  actions: [listCredentialsAction, getCredentialAction, createCredentialAction, bulkCreateCredentialsAction, updateCredentialAction, deleteCredentialAction, listGroupsAction, listDesignsAction],
  triggers: [newCredentialTrigger],
})
