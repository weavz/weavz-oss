import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type SnowflakeAuth = {
  accountIdentifier: string
  username: string
  password: string
  warehouse: string
  database: string
  schema: string
  role: string
}

async function getSnowflakeToken(auth: SnowflakeAuth): Promise<string> {
  const loginUrl = `https://${auth.accountIdentifier}.snowflakecomputing.com/session/v1/login-request`
  const response = await fetch(loginUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify({
      data: {
        CLIENT_APP_ID: 'weavz',
        CLIENT_APP_VERSION: '1.0',
        ACCOUNT_NAME: auth.accountIdentifier.split('.')[0],
        LOGIN_NAME: auth.username,
        PASSWORD: auth.password,
      },
    }),
  })
  const result = await response.json() as { success: boolean; message?: string; data?: { token: string } }
  if (!result.success) throw new Error(`Snowflake login failed: ${result.message ?? 'Unknown error'}`)
  return result.data!.token
}

async function snowflakeStatementRequest(auth: SnowflakeAuth, body: Record<string, unknown>) {
  const token = await getSnowflakeToken(auth)
  const response = await fetch(
    `https://${auth.accountIdentifier}.snowflakecomputing.com/api/v2/statements`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Snowflake Token="${token}"`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'X-Snowflake-Authorization-Token-Type': 'SNOWFLAKE',
      },
      body: JSON.stringify(body),
    },
  )
  const data = await response.json()
  if (!response.ok) throw new Error(`Snowflake API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

async function snowflakeRequest(auth: SnowflakeAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const token = await getSnowflakeToken(auth)
  const response = await fetch(
    `https://${auth.accountIdentifier}.snowflakecomputing.com/api/v2${path}`,
    {
      method,
      headers: {
        'Authorization': `Snowflake Token="${token}"`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'X-Snowflake-Authorization-Token-Type': 'SNOWFLAKE',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  )
  const data = await response.json()
  if (!response.ok) throw new Error(`Snowflake API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const executeQueryAction = createAction({
  name: 'execute_query',
  displayName: 'Execute Query',
  description: 'Execute a SQL statement on Snowflake',
  requireAuth: true,
  props: {
    statement: Property.LongText({ displayName: 'SQL Statement', description: 'The SQL query to execute', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Override default database', required: false }),
    schema: Property.ShortText({ displayName: 'Schema', description: 'Override default schema', required: false }),
    warehouse: Property.ShortText({ displayName: 'Warehouse', description: 'Override default warehouse', required: false }),
    role: Property.ShortText({ displayName: 'Role', description: 'Override default role', required: false }),
    timeout: Property.Number({ displayName: 'Timeout (seconds)', description: 'Query timeout in seconds', required: false, defaultValue: 60 }),
  },
  async run(context) {
    const auth = context.auth as unknown as SnowflakeAuth
    const { statement, database, schema, warehouse, role, timeout } = context.propsValue as unknown as {
      statement: string; database?: string; schema?: string; warehouse?: string; role?: string; timeout?: number
    }
    const body: Record<string, unknown> = {
      statement,
      warehouse: warehouse || auth.warehouse,
      database: database || auth.database,
      schema: schema || auth.schema || 'PUBLIC',
      timeout: timeout || 60,
    }
    if (role || auth.role) body.role = role || auth.role
    return snowflakeStatementRequest(auth, body)
  },
})

const checkStatusAction = createAction({
  name: 'check_status',
  displayName: 'Check Query Status',
  description: 'Check the status of a previously submitted SQL statement',
  requireAuth: true,
  props: {
    statementHandle: Property.ShortText({ displayName: 'Statement Handle', description: 'The handle returned from execute_query', required: true }),
  },
  async run(context) {
    const auth = context.auth as unknown as SnowflakeAuth
    const { statementHandle } = context.propsValue as unknown as { statementHandle: string }
    return snowflakeRequest(auth, `/statements/${statementHandle}`)
  },
})

const getResultsAction = createAction({
  name: 'get_results',
  displayName: 'Get Query Results',
  description: 'Get results for a completed SQL statement by partition',
  requireAuth: true,
  props: {
    statementHandle: Property.ShortText({ displayName: 'Statement Handle', required: true }),
    partition: Property.Number({ displayName: 'Partition', description: 'Result partition index (0-based)', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const auth = context.auth as unknown as SnowflakeAuth
    const { statementHandle, partition } = context.propsValue as unknown as { statementHandle: string; partition?: number }
    return snowflakeRequest(auth, `/statements/${statementHandle}?partition=${partition ?? 0}`)
  },
})

const listDatabasesAction = createAction({
  name: 'list_databases',
  displayName: 'List Databases',
  description: 'List all databases in the Snowflake account',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as SnowflakeAuth
    return snowflakeStatementRequest(auth, {
      statement: 'SHOW DATABASES',
      warehouse: auth.warehouse,
      database: auth.database,
      schema: auth.schema || 'PUBLIC',
    })
  },
})

const listSchemasAction = createAction({
  name: 'list_schemas',
  displayName: 'List Schemas',
  description: 'List all schemas in a database',
  requireAuth: true,
  props: {
    database: Property.ShortText({ displayName: 'Database', description: 'Database name (uses default if empty)', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as SnowflakeAuth
    const { database } = context.propsValue as unknown as { database?: string }
    const db = database || auth.database
    return snowflakeStatementRequest(auth, {
      statement: `SHOW SCHEMAS IN DATABASE "${db}"`,
      warehouse: auth.warehouse,
      database: db,
      schema: auth.schema || 'PUBLIC',
    })
  },
})

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List all tables in a schema',
  requireAuth: true,
  props: {
    database: Property.ShortText({ displayName: 'Database', description: 'Database name (uses default if empty)', required: false }),
    schema: Property.ShortText({ displayName: 'Schema', description: 'Schema name (uses default if empty)', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as SnowflakeAuth
    const { database, schema } = context.propsValue as unknown as { database?: string; schema?: string }
    const db = database || auth.database
    const sc = schema || auth.schema || 'PUBLIC'
    return snowflakeStatementRequest(auth, {
      statement: `SHOW TABLES IN SCHEMA "${db}"."${sc}"`,
      warehouse: auth.warehouse,
      database: db,
      schema: sc,
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Snowflake SQL REST API',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g., /statements)', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'POST',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as SnowflakeAuth
    const { path, method, body } = context.propsValue as unknown as { path: string; method: string; body?: unknown }
    return snowflakeRequest(auth, path, method, body as Record<string, unknown> | undefined)
  },
})

export const snowflake = createPiece({
  displayName: 'Snowflake',
  description: 'Cloud data warehouse — execute SQL queries, manage databases, schemas, and tables via the SQL REST API',
  logoUrl: 'https://weavz.io/integrations/snowflake.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Snowflake account credentials',
    required: true,
    props: {
      accountIdentifier: Property.ShortText({
        displayName: 'Account Identifier',
        description: 'Snowflake account identifier (e.g., xy12345.us-east-1)',
        required: true,
      }),
      username: Property.ShortText({
        displayName: 'Username',
        description: 'Snowflake login username',
        required: true,
      }),
      password: PieceAuth.SecretText({
        displayName: 'Password',
        description: 'Snowflake login password',
        required: true,
      }),
      warehouse: Property.ShortText({
        displayName: 'Warehouse',
        description: 'Default warehouse name',
        required: true,
      }),
      database: Property.ShortText({
        displayName: 'Database',
        description: 'Default database name',
        required: true,
      }),
      schema: Property.ShortText({
        displayName: 'Schema',
        description: 'Default schema name',
        required: false,
        defaultValue: 'PUBLIC',
      }),
      role: Property.ShortText({
        displayName: 'Role',
        description: 'Snowflake role to use (optional)',
        required: false,
      }),
    },
  }),
  actions: [
    executeQueryAction,
    checkStatusAction,
    getResultsAction,
    listDatabasesAction,
    listSchemasAction,
    listTablesAction,
    customApiCallAction,
  ],
  triggers: [],
})
