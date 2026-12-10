import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.turso.tech/v1'

async function tursoRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Turso API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createDatabaseAction = createAction({
  name: 'create_database',
  displayName: 'Create Database',
  description: 'Create a new Turso database',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', description: 'Organization slug', required: true }),
    name: Property.ShortText({ displayName: 'Database Name', required: true }),
    group: Property.ShortText({ displayName: 'Group', required: false, defaultValue: 'default' }),
  },
  async run(context) {
    const { organization, name, group } = context.propsValue as unknown as {
      organization: string; name: string; group?: string
    }
    return tursoRequest(context.auth as unknown as string, `/organizations/${organization}/databases`, 'POST', {
      name,
      group: group ?? 'default',
    })
  },
})

const listDatabasesAction = createAction({
  name: 'list_databases',
  displayName: 'List Databases',
  description: 'List all databases in an organization',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', description: 'Organization slug', required: true }),
  },
  async run(context) {
    const { organization } = context.propsValue as unknown as { organization: string }
    return tursoRequest(context.auth as unknown as string, `/organizations/${organization}/databases`)
  },
})

const executeQueryAction = createAction({
  name: 'execute_query',
  displayName: 'Execute Query',
  description: 'Execute a SQL query against a database',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', description: 'Organization slug', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Database name', required: true }),
    sql: Property.LongText({ displayName: 'SQL Query', description: 'SQL statement to execute', required: true }),
  },
  async run(context) {
    const { organization, database, sql } = context.propsValue as unknown as {
      organization: string; database: string; sql: string
    }
    return tursoRequest(context.auth as unknown as string, `/organizations/${organization}/databases/${database}/query`, 'POST', {
      statements: [sql],
    })
  },
})

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List all tables in a database',
  requireAuth: true,
  props: {
    organization: Property.ShortText({ displayName: 'Organization', description: 'Organization slug', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Database name', required: true }),
  },
  async run(context) {
    const { organization, database } = context.propsValue as unknown as { organization: string; database: string }
    return tursoRequest(context.auth as unknown as string, `/organizations/${organization}/databases/${database}/query`, 'POST', {
      statements: ['SELECT name FROM sqlite_master WHERE type=\'table\''],
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Turso API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /organizations/{org}/databases)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return tursoRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const turso = createPiece({
  displayName: 'Turso',
  description: 'Edge-hosted distributed SQLite database',
  logoUrl: 'https://weavz.io/integrations/turso.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Turso API token',
    required: true,
  }),
  actions: [createDatabaseAction, listDatabasesAction, executeQueryAction, listTablesAction, customApiCallAction],
  triggers: [],
})
