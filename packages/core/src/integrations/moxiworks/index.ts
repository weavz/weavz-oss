import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type MoxiWorksAuth = {
  platformIdentifier: string
  platformSecret: string
  environment?: 'production' | 'qa'
  apiVersion?: string
}

type JsonObject = Record<string, unknown>

function moxiAuth(auth: unknown): Required<MoxiWorksAuth> {
  const props = customAuthProps<MoxiWorksAuth>(auth, 'MoxiWorks API authentication')
  const platformIdentifier = props.platformIdentifier?.trim()
  const platformSecret = props.platformSecret?.trim()
  if (!platformIdentifier || !platformSecret) throw new Error('MoxiWorks platform identifier and secret are required.')
  return {
    platformIdentifier,
    platformSecret,
    environment: props.environment === 'qa' ? 'qa' : 'production',
    apiVersion: props.apiVersion?.trim() || '1',
  }
}

function moxiBaseUrl(auth: unknown) {
  return moxiAuth(auth).environment === 'qa' ? 'https://api-qa.moxiworks.com' : 'https://api.moxiworks.com'
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function moxiRequest(auth: unknown, path: string, options: { method?: string; body?: JsonObject; query?: Record<string, string | number | boolean | undefined> } = {}) {
  const credentials = moxiAuth(auth)
  const url = new URL(`${moxiBaseUrl(auth)}${path}`)
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method: options.method || 'GET',
    headers: {
      Authorization: `Basic ${btoa(`${credentials.platformIdentifier}:${credentials.platformSecret}`)}`,
      Accept: `application/vnd.moxi-platform+json;version=${credentials.apiVersion}`,
      'Content-Type': 'application/json',
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`MoxiWorks API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function listAction(name: string, displayName: string, description: string, path: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      moxiWorksCompanyId: Property.ShortText({ displayName: 'MoxiWorks Company ID', required: false }),
      moxiWorksAgentId: Property.ShortText({ displayName: 'MoxiWorks Agent ID', required: false }),
      pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 1 }),
      pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
      ...extraProps,
    },
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      return moxiRequest(context.auth, path, {
        query: {
          moxi_works_company_id: props.moxiWorksCompanyId as string | undefined,
          moxi_works_agent_id: props.moxiWorksAgentId as string | undefined,
          page_number: props.pageNumber as number | undefined,
          page_size: props.pageSize as number | undefined,
          source_agent_id: props.sourceAgentId as string | undefined,
          updated_since: props.updatedSince as string | undefined,
        },
      })
    },
  })
}

function bodyAction(name: string, displayName: string, description: string, path: string, method: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: 'Body', description: 'MoxiWorks request body for this endpoint.', required: true }),
    },
    async run(context) {
      const { body } = context.propsValue as { body: JsonObject }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Body must be a JSON object.')
      return moxiRequest(context.auth, path, { method, body })
    },
  })
}

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get a MoxiWorks contact by ID.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as { contactId: string }
    return moxiRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}`)
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update a MoxiWorks contact using the official contact payload.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
    body: Property.Json({ displayName: 'Body', required: true }),
  },
  async run(context) {
    const { contactId, body } = context.propsValue as { contactId: string; body: JsonObject }
    return moxiRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}`, { method: 'PUT', body })
  },
})

const deleteContactAction = createAction({
  name: 'delete_contact',
  displayName: 'Delete Contact',
  description: 'Delete a MoxiWorks contact by ID when permitted for the connected platform credentials.',
  requireAuth: true,
  props: {
    contactId: Property.ShortText({ displayName: 'Contact ID', required: true }),
  },
  async run(context) {
    const { contactId } = context.propsValue as { contactId: string }
    return moxiRequest(context.auth, `/contacts/${encodeURIComponent(contactId)}`, { method: 'DELETE' })
  },
})

export const moxiworks = createPiece({
  displayName: 'MoxiWorks',
  description: 'Automate MoxiWorks real-estate contacts, agents, offices, companies, listings, and action logs.',
  logoUrl: 'https://weavz.io/integrations/moxiworks.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.CustomAuth({
    displayName: 'MoxiWorks Platform Credentials',
    description: 'Use the Platform Identifier and Platform Secret issued by MoxiWorks.',
    required: true,
    props: {
      platformIdentifier: Property.ShortText({ displayName: 'Platform Identifier', required: true }),
      platformSecret: PieceAuth.SecretText({ displayName: 'Platform Secret', required: true }),
      environment: Property.StaticDropdown({
        displayName: 'Environment',
        required: true,
        defaultValue: 'production',
        options: { options: [{ label: 'Production', value: 'production' }, { label: 'QA', value: 'qa' }] },
      }),
      apiVersion: Property.ShortText({ displayName: 'API Version', required: false, defaultValue: '1' }),
    },
  }),
  actions: [
    listAction('list_contacts', 'List Contacts', 'List MoxiWorks contacts with optional company, agent, and update filters.', '/contacts', {
      sourceAgentId: Property.ShortText({ displayName: 'Source Agent ID', required: false }),
      updatedSince: Property.ShortText({ displayName: 'Updated Since', description: 'ISO timestamp filter when supported.', required: false }),
    }),
    getContactAction,
    bodyAction('create_contact', 'Create Contact', 'Create a MoxiWorks contact.', '/contacts', 'POST'),
    updateContactAction,
    deleteContactAction,
    listAction('list_agents', 'List Agents', 'List MoxiWorks agents.', '/agents'),
    listAction('list_offices', 'List Offices', 'List MoxiWorks offices.', '/offices'),
    listAction('list_companies', 'List Companies', 'List MoxiWorks companies.', '/companies'),
    listAction('list_listings', 'List Listings', 'List MoxiWorks listings.', '/listings'),
    bodyAction('create_action_log', 'Create Action Log', 'Create a MoxiWorks ActionLog entry for a contact or agent workflow.', '/action_logs', 'POST'),
  ],
  triggers: [],
})
