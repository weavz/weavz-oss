import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type JsonObject,
  asArray,
  awsCredentialsAuth,
  awsJsonRequest,
  clampInt,
  compact,
  csvList,
  getAwsAuth,
  optionalJsonObject,
} from '../aws-common'

const API_VERSION = '2017-05-18'
const TARGET_PREFIX = 'AmazonAthena'
const CONFIRM_START_QUERY = 'START_QUERY'
const CONFIRM_STOP_QUERY = 'STOP_QUERY'

function randomToken(): string {
  const randomUUID = (crypto as Crypto & { randomUUID?: () => string }).randomUUID
  if (typeof randomUUID === 'function') return randomUUID.call(crypto)
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function isReadOnlyQuery(query: string): boolean {
  return /^\s*(select|show|describe|desc|explain|with)\b/i.test(query)
}

function assertQueryAllowed(query: string, allowMutation?: boolean, confirmation?: string): void {
  if (isReadOnlyQuery(query)) return
  if (allowMutation !== true) {
    throw new Error('This Athena query does not look read-only. Enable Allow Mutation and provide confirmation to start it.')
  }
  if (confirmation !== CONFIRM_START_QUERY) {
    throw new Error(`Type ${CONFIRM_START_QUERY} to start this mutating query.`)
  }
}

async function athenaRequest(auth: AwsAuth, action: string, body: JsonObject): Promise<JsonObject> {
  return awsJsonRequest<JsonObject>(getAwsAuth(auth), {
    service: 'athena',
    target: `${TARGET_PREFIX}.${action}`,
    body,
  })
}

function queryExecutionContext(database?: string, catalog?: string): JsonObject | undefined {
  if (!database && !catalog) return undefined
  return compact({ Database: database, Catalog: catalog })
}

function resultConfiguration(outputLocation?: string, value?: unknown): JsonObject | undefined {
  const parsed = optionalJsonObject(value, 'Result Configuration JSON')
  if (!outputLocation) return parsed
  return compact({ ...(parsed ?? {}), OutputLocation: outputLocation })
}

function resultReuseConfiguration(enabled?: boolean, maxAgeMinutes?: number): JsonObject | undefined {
  if (enabled === undefined && maxAgeMinutes === undefined) return undefined
  return {
    ResultReuseByAgeConfiguration: compact({
      Enabled: enabled === true,
      MaxAgeInMinutes: maxAgeMinutes === undefined ? undefined : clampInt(maxAgeMinutes, 60, 1, 10080),
    }),
  }
}

function normalizeQueryResults(response: JsonObject): JsonObject {
  const resultSet = response.ResultSet as JsonObject | undefined
  const metadata = resultSet?.ResultSetMetadata as JsonObject | undefined
  const columnInfo = asArray<JsonObject>(metadata?.ColumnInfo)
  const columns = columnInfo.map((column, index) => String(column.Label ?? column.Name ?? `column_${index + 1}`))
  const rawRows = asArray<JsonObject>(resultSet?.Rows)
  const values = rawRows.map(row => asArray<JsonObject>(row.Data).map(field => field.VarCharValue ?? null))
  const dataRows = values.length > 0 && columns.length > 0 && values[0].every((value, index) => value === columns[index])
    ? values.slice(1)
    : values
  return {
    ...response,
    rows: dataRows.map(row => Object.fromEntries(columns.map((column, index) => [column, row[index] ?? null]))),
  }
}

const startQueryExecutionAction = createAction({
  name: 'start_query_execution',
  displayName: 'Start Query Execution',
  description: 'Start an Athena query. Mutating or DDL queries require explicit confirmation.',
  requireAuth: true,
  props: {
    queryString: Property.LongText({ displayName: 'Query String', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: false }),
    catalog: Property.ShortText({ displayName: 'Catalog', required: false }),
    workGroup: Property.ShortText({ displayName: 'WorkGroup', required: false }),
    outputLocation: Property.ShortText({ displayName: 'Output Location', description: 'Optional S3 output location such as s3://bucket/prefix/.', required: false }),
    resultConfigurationJson: Property.Json({ displayName: 'Result Configuration JSON', description: 'Optional official Athena ResultConfiguration object.', required: false }),
    executionParameters: Property.LongText({ displayName: 'Execution Parameters', description: 'Optional comma- or newline-separated prepared statement parameters.', required: false }),
    clientRequestToken: Property.ShortText({ displayName: 'Client Request Token', description: 'Generated automatically when omitted.', required: false }),
    resultReuseEnabled: Property.Checkbox({ displayName: 'Result Reuse Enabled', required: false, defaultValue: false }),
    resultReuseMaxAgeMinutes: Property.Number({ displayName: 'Result Reuse Max Age Minutes', required: false }),
    allowMutation: Property.Checkbox({ displayName: 'Allow Mutation', description: 'Required for DDL, CTAS, INSERT, UNLOAD, or other non-read-only queries.', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Required as ${CONFIRM_START_QUERY} for mutating queries.`, required: false }),
  },
  async run(context) {
    const auth = context.auth as AwsAuth
    const props = context.propsValue as unknown as {
      queryString: string
      database?: string
      catalog?: string
      workGroup?: string
      outputLocation?: string
      resultConfigurationJson?: JsonObject
      executionParameters?: string
      clientRequestToken?: string
      resultReuseEnabled?: boolean
      resultReuseMaxAgeMinutes?: number
      allowMutation?: boolean
      confirmation?: string
    }
    assertQueryAllowed(props.queryString, props.allowMutation, props.confirmation)
    return athenaRequest(auth, 'StartQueryExecution', compact({
      QueryString: props.queryString,
      QueryExecutionContext: queryExecutionContext(props.database, props.catalog),
      ResultConfiguration: resultConfiguration(props.outputLocation, props.resultConfigurationJson),
      WorkGroup: props.workGroup,
      ExecutionParameters: csvList(props.executionParameters),
      ClientRequestToken: props.clientRequestToken || randomToken(),
      ResultReuseConfiguration: resultReuseConfiguration(props.resultReuseEnabled, props.resultReuseMaxAgeMinutes),
    }))
  },
})

const getQueryExecutionAction = createAction({
  name: 'get_query_execution',
  displayName: 'Get Query Execution',
  description: 'Get Athena query execution status and statistics.',
  requireAuth: true,
  props: {
    queryExecutionId: Property.ShortText({ displayName: 'Query Execution ID', required: true }),
  },
  async run(context) {
    const auth = context.auth as AwsAuth
    const { queryExecutionId } = context.propsValue as unknown as { queryExecutionId: string }
    return athenaRequest(auth, 'GetQueryExecution', { QueryExecutionId: queryExecutionId })
  },
})

const getQueryResultsAction = createAction({
  name: 'get_query_results',
  displayName: 'Get Query Results',
  description: 'Fetch one page of Athena query results and include normalized row objects.',
  requireAuth: true,
  props: {
    queryExecutionId: Property.ShortText({ displayName: 'Query Execution ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 1000 rows per call.', required: false, defaultValue: 100 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    queryResultType: Property.StaticDropdown({
      displayName: 'Query Result Type',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Data rows', value: 'DATA_ROWS' },
          { label: 'Manifest', value: 'DATA_MANIFEST' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = context.auth as AwsAuth
    const props = context.propsValue as unknown as { queryExecutionId: string; maxResults?: number; nextToken?: string; queryResultType?: string }
    return normalizeQueryResults(await athenaRequest(auth, 'GetQueryResults', compact({
      QueryExecutionId: props.queryExecutionId,
      MaxResults: clampInt(props.maxResults, 100, 1, 1000),
      NextToken: props.nextToken,
      QueryResultType: props.queryResultType,
    })))
  },
})

const stopQueryExecutionAction = createAction({
  name: 'stop_query_execution',
  displayName: 'Stop Query Execution',
  description: 'Stop a running Athena query execution. Requires exact confirmation.',
  requireAuth: true,
  props: {
    queryExecutionId: Property.ShortText({ displayName: 'Query Execution ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_STOP_QUERY} to stop this query.`, required: true }),
  },
  async run(context) {
    const auth = context.auth as AwsAuth
    const props = context.propsValue as unknown as { queryExecutionId: string; confirmation: string }
    if (props.confirmation !== CONFIRM_STOP_QUERY) throw new Error(`Type ${CONFIRM_STOP_QUERY} to stop this query.`)
    return athenaRequest(auth, 'StopQueryExecution', { QueryExecutionId: props.queryExecutionId })
  },
})

const listWorkGroupsAction = createAction({
  name: 'list_work_groups',
  displayName: 'List WorkGroups',
  description: 'List Athena workgroups with pagination.',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 50 workgroups per call.', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = context.auth as AwsAuth
    const props = context.propsValue as unknown as { maxResults?: number; nextToken?: string }
    return athenaRequest(auth, 'ListWorkGroups', compact({
      MaxResults: clampInt(props.maxResults, 25, 1, 50),
      NextToken: props.nextToken,
    }))
  },
})

const getWorkGroupAction = createAction({
  name: 'get_work_group',
  displayName: 'Get WorkGroup',
  description: 'Get Athena workgroup configuration.',
  requireAuth: true,
  props: {
    workGroup: Property.ShortText({ displayName: 'WorkGroup', required: true }),
  },
  async run(context) {
    const auth = context.auth as AwsAuth
    const { workGroup } = context.propsValue as unknown as { workGroup: string }
    return athenaRequest(auth, 'GetWorkGroup', { WorkGroup: workGroup })
  },
})

const listDataCatalogsAction = createAction({
  name: 'list_data_catalogs',
  displayName: 'List Data Catalogs',
  description: 'List Athena data catalogs with pagination.',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 50 catalogs per call.', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = context.auth as AwsAuth
    const props = context.propsValue as unknown as { maxResults?: number; nextToken?: string }
    return athenaRequest(auth, 'ListDataCatalogs', compact({
      MaxResults: clampInt(props.maxResults, 25, 1, 50),
      NextToken: props.nextToken,
    }))
  },
})

const listDatabasesAction = createAction({
  name: 'list_databases',
  displayName: 'List Databases',
  description: 'List databases in one Athena data catalog.',
  requireAuth: true,
  props: {
    catalogName: Property.ShortText({ displayName: 'Catalog Name', required: true, defaultValue: 'AwsDataCatalog' }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 50 databases per call.', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = context.auth as AwsAuth
    const props = context.propsValue as unknown as { catalogName: string; maxResults?: number; nextToken?: string }
    return athenaRequest(auth, 'ListDatabases', compact({
      CatalogName: props.catalogName,
      MaxResults: clampInt(props.maxResults, 25, 1, 50),
      NextToken: props.nextToken,
    }))
  },
})

export const awsAthena = createPiece({
  displayName: 'AWS Athena',
  description: 'Start, inspect, stop, and fetch results from Amazon Athena queries.',
  logoUrl: 'https://aws.amazon.com/athena/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for Athena API version ${API_VERSION}. Query output usually requires S3 permissions in addition to Athena permissions.`),
  actions: [
    startQueryExecutionAction,
    getQueryExecutionAction,
    getQueryResultsAction,
    stopQueryExecutionAction,
    listWorkGroupsAction,
    getWorkGroupAction,
    listDataCatalogsAction,
    listDatabasesAction,
  ],
  triggers: [],
})
