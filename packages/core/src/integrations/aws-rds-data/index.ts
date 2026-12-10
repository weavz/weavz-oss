import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type AwsAuthProps,
  type JsonObject,
  awsCredentialsAuth,
  awsRestRequest,
  compact,
  getAwsAuth,
  optionalJsonArray,
  optionalJsonObject,
  parseJson,
} from '../aws-common'

const API_VERSION = '2018-08-01'
const CONFIRM_EXECUTE_SQL = 'EXECUTE_SQL'
const CONFIRM_BATCH_SQL = 'BATCH_EXECUTE_SQL'
const CONFIRM_COMMIT_TRANSACTION = 'COMMIT_TRANSACTION'

type StatementProps = {
  resourceArn: string
  secretArn: string
  database?: string
  sql: string
  parametersJson?: unknown[]
  transactionId?: string
  schema?: string
}

async function rdsDataRequest(auth: AwsAuthProps, path: string, body: JsonObject): Promise<JsonObject> {
  const response = await awsRestRequest(auth, {
    service: 'rds-data',
    method: 'POST',
    path,
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
  return (response.json ?? {}) as JsonObject
}

function isReadOnlySql(sql: string): boolean {
  return /^\s*(select|show|describe|desc|explain)\b/i.test(sql)
}

function assertSqlAllowed(sql: string, allowMutation?: boolean, confirmation?: string): void {
  if (isReadOnlySql(sql)) return
  if (allowMutation !== true) {
    throw new Error('This SQL does not look read-only. Enable Allow Mutation and provide confirmation to execute it.')
  }
  if (confirmation !== CONFIRM_EXECUTE_SQL) {
    throw new Error(`Type ${CONFIRM_EXECUTE_SQL} to execute mutating SQL.`)
  }
}

function normalizeStatementResult(result: JsonObject): JsonObject {
  if (typeof result.formattedRecords === 'string') {
    try {
      return { ...result, formattedRecordsJson: parseJson(result.formattedRecords, 'Formatted Records') }
    } catch {
      return result
    }
  }
  return result
}

function statementBody(props: StatementProps & {
  continueAfterTimeout?: boolean
  includeResultMetadata?: boolean
  formatRecordsAs?: string
  resultSetOptionsJson?: JsonObject
}): JsonObject {
  return compact({
    resourceArn: props.resourceArn,
    secretArn: props.secretArn,
    database: props.database,
    sql: props.sql,
    parameters: props.parametersJson,
    transactionId: props.transactionId,
    schema: props.schema,
    continueAfterTimeout: props.continueAfterTimeout === true ? true : undefined,
    includeResultMetadata: props.includeResultMetadata !== false,
    formatRecordsAs: props.formatRecordsAs || 'JSON',
    resultSetOptions: optionalJsonObject(props.resultSetOptionsJson, 'Result Set Options JSON'),
  })
}

const executeStatementAction = createAction({
  name: 'execute_statement',
  displayName: 'Execute Statement',
  description: 'Run one SQL statement through RDS Data API. Mutating SQL requires explicit confirmation and may auto-commit when no transaction ID is provided.',
  requireAuth: true,
  props: {
    resourceArn: Property.ShortText({ displayName: 'Resource ARN', description: 'Aurora DB cluster or DB instance ARN with Data API enabled.', required: true }),
    secretArn: Property.ShortText({ displayName: 'Secret ARN', description: 'Secrets Manager ARN containing database credentials.', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: false }),
    sql: Property.LongText({ displayName: 'SQL', description: 'Do not include a trailing semicolon for batch-compatible statements.', required: true }),
    parametersJson: Property.Json({ displayName: 'Parameters JSON', description: 'Optional official RDS Data API SqlParameter array.', required: false }),
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: false }),
    formatRecordsAs: Property.StaticDropdown({
      displayName: 'Format Records As',
      required: false,
      defaultValue: 'JSON',
      options: {
        disabled: false,
        options: [
          { label: 'JSON string', value: 'JSON' },
          { label: 'Record fields', value: 'NONE' },
        ],
      },
    }),
    includeResultMetadata: Property.Checkbox({ displayName: 'Include Result Metadata', required: false, defaultValue: true }),
    continueAfterTimeout: Property.Checkbox({ displayName: 'Continue After Timeout', description: 'Recommended by AWS for DDL statements that might continue after the HTTP call times out.', required: false, defaultValue: false }),
    resultSetOptionsJson: Property.Json({ displayName: 'Result Set Options JSON', required: false }),
    allowMutation: Property.Checkbox({ displayName: 'Allow Mutation', description: 'Required when SQL is not clearly read-only.', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Required as ${CONFIRM_EXECUTE_SQL} for mutating SQL.`, required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as StatementProps & {
      continueAfterTimeout?: boolean
      includeResultMetadata?: boolean
      formatRecordsAs?: string
      resultSetOptionsJson?: JsonObject
      allowMutation?: boolean
      confirmation?: string
    }
    assertSqlAllowed(props.sql, props.allowMutation, props.confirmation)
    return normalizeStatementResult(await rdsDataRequest(auth, '/Execute', statementBody({
      ...props,
      parametersJson: optionalJsonArray(props.parametersJson, 'Parameters JSON'),
    })))
  },
})

const batchExecuteStatementAction = createAction({
  name: 'batch_execute_statement',
  displayName: 'Batch Execute Statement',
  description: 'Run one DML SQL statement against multiple parameter sets. Requires exact confirmation.',
  requireAuth: true,
  props: {
    resourceArn: Property.ShortText({ displayName: 'Resource ARN', required: true }),
    secretArn: Property.ShortText({ displayName: 'Secret ARN', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: false }),
    sql: Property.LongText({ displayName: 'SQL', description: 'DML SQL without a trailing semicolon.', required: true }),
    parameterSetsJson: Property.Json({ displayName: 'Parameter Sets JSON', description: 'Official RDS Data API array of SqlParameter arrays. Request size must stay under 4 MiB.', required: true }),
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: false }),
    schema: Property.ShortText({ displayName: 'Schema', description: 'Included for API completeness; AWS currently marks schema unsupported.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_BATCH_SQL} to run this batch.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as StatementProps & { parameterSetsJson?: unknown[]; confirmation: string }
    if (props.confirmation !== CONFIRM_BATCH_SQL) throw new Error(`Type ${CONFIRM_BATCH_SQL} to run this batch statement.`)
    return rdsDataRequest(auth, '/BatchExecute', compact({
      resourceArn: props.resourceArn,
      secretArn: props.secretArn,
      database: props.database,
      sql: props.sql,
      parameterSets: optionalJsonArray(props.parameterSetsJson, 'Parameter Sets JSON'),
      transactionId: props.transactionId,
      schema: props.schema,
    }))
  },
})

const beginTransactionAction = createAction({
  name: 'begin_transaction',
  displayName: 'Begin Transaction',
  description: 'Start a Data API transaction and return its transaction ID.',
  requireAuth: true,
  props: {
    resourceArn: Property.ShortText({ displayName: 'Resource ARN', required: true }),
    secretArn: Property.ShortText({ displayName: 'Secret ARN', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: false }),
    schema: Property.ShortText({ displayName: 'Schema', description: 'Included for API completeness; AWS currently marks schema unsupported.', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { resourceArn: string; secretArn: string; database?: string; schema?: string }
    return rdsDataRequest(auth, '/BeginTransaction', compact({
      resourceArn: props.resourceArn,
      secretArn: props.secretArn,
      database: props.database,
      schema: props.schema,
    }))
  },
})

const commitTransactionAction = createAction({
  name: 'commit_transaction',
  displayName: 'Commit Transaction',
  description: 'Commit an existing Data API transaction by exact transaction ID.',
  requireAuth: true,
  props: {
    resourceArn: Property.ShortText({ displayName: 'Resource ARN', required: true }),
    secretArn: Property.ShortText({ displayName: 'Secret ARN', required: true }),
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_COMMIT_TRANSACTION} to commit transaction changes.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { resourceArn: string; secretArn: string; transactionId: string; confirmation: string }
    if (props.confirmation !== CONFIRM_COMMIT_TRANSACTION) throw new Error(`Type ${CONFIRM_COMMIT_TRANSACTION} to commit this transaction.`)
    return rdsDataRequest(auth, '/CommitTransaction', {
      resourceArn: props.resourceArn,
      secretArn: props.secretArn,
      transactionId: props.transactionId,
    })
  },
})

const rollbackTransactionAction = createAction({
  name: 'rollback_transaction',
  displayName: 'Rollback Transaction',
  description: 'Roll back an existing Data API transaction by exact transaction ID.',
  requireAuth: true,
  props: {
    resourceArn: Property.ShortText({ displayName: 'Resource ARN', required: true }),
    secretArn: Property.ShortText({ displayName: 'Secret ARN', required: true }),
    transactionId: Property.ShortText({ displayName: 'Transaction ID', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { resourceArn: string; secretArn: string; transactionId: string }
    return rdsDataRequest(auth, '/RollbackTransaction', props)
  },
})

export const awsRdsData = createPiece({
  displayName: 'AWS RDS Data API',
  description: 'Run SQL statements and manage transactions through the Amazon RDS Data API.',
  logoUrl: 'https://docs.aws.amazon.com/rdsdataservice/latest/APIReference/Welcome.html',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for RDS Data API. Checked against Data API documentation published for ${API_VERSION}-era operations; use least-privilege rds-data and Secrets Manager permissions.`),
  actions: [
    executeStatementAction,
    batchExecuteStatementAction,
    beginTransactionAction,
    commitTransactionAction,
    rollbackTransactionAction,
  ],
  triggers: [],
})
