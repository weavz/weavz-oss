import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type AwsAuthProps,
  type JsonObject,
  awsCredentialsAuth,
  awsJsonRequest,
  clampInt,
  compact,
  getAwsAuth,
  hasValue,
  optionalJsonObject,
  requiredJsonObject,
} from '../aws-common'

const API_VERSION = '2012-08-10'
const TARGET_PREFIX = 'DynamoDB_20120810'
const CONFIRM_DELETE_ITEM = 'DELETE_ITEM'

const ATTRIBUTE_KEYS = new Set(['S', 'N', 'B', 'BOOL', 'NULL', 'M', 'L', 'SS', 'NS', 'BS'])

function isAttributeValue(value: unknown): value is JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = Object.keys(value as JsonObject)
  return keys.length === 1 && ATTRIBUTE_KEYS.has(keys[0])
}

function toAttributeValue(value: unknown): JsonObject {
  if (isAttributeValue(value)) return value
  if (value === null) return { NULL: true }
  if (typeof value === 'string') return { S: value }
  if (typeof value === 'number') return { N: String(value) }
  if (typeof value === 'boolean') return { BOOL: value }
  if (Array.isArray(value)) return { L: value.map(toAttributeValue) }
  if (typeof value === 'object') {
    const map: JsonObject = {}
    for (const [key, itemValue] of Object.entries(value as JsonObject)) {
      map[key] = toAttributeValue(itemValue)
    }
    return { M: map }
  }
  throw new Error('DynamoDB values must be JSON strings, numbers, booleans, nulls, arrays, or objects.')
}

function toAttributeMap(value: unknown, fieldName: string): JsonObject {
  const parsed = requiredJsonObject(value, fieldName)
  const mapped: JsonObject = {}
  for (const [key, itemValue] of Object.entries(parsed)) {
    mapped[key] = toAttributeValue(itemValue)
  }
  return mapped
}

function optionalAttributeMap(value: unknown, fieldName: string): JsonObject | undefined {
  const parsed = optionalJsonObject(value, fieldName)
  if (!parsed) return undefined
  const mapped: JsonObject = {}
  for (const [key, itemValue] of Object.entries(parsed)) {
    mapped[key] = toAttributeValue(itemValue)
  }
  return mapped
}

function fromAttributeValue(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const attr = value as JsonObject
  if ('S' in attr) return attr.S
  if ('N' in attr) return Number(attr.N)
  if ('BOOL' in attr) return attr.BOOL
  if ('NULL' in attr) return null
  if ('SS' in attr) return attr.SS
  if ('NS' in attr && Array.isArray(attr.NS)) return attr.NS.map(item => Number(item))
  if ('L' in attr && Array.isArray(attr.L)) return attr.L.map(fromAttributeValue)
  if ('M' in attr && attr.M && typeof attr.M === 'object') return fromItem(attr.M as JsonObject)
  return attr
}

function fromItem(item: JsonObject | undefined): JsonObject | undefined {
  if (!item) return undefined
  const parsed: JsonObject = {}
  for (const [key, value] of Object.entries(item)) {
    parsed[key] = fromAttributeValue(value)
  }
  return parsed
}

function normalizeItems(response: JsonObject): JsonObject {
  return {
    ...response,
    item: fromItem(response.Item as JsonObject | undefined),
    items: Array.isArray(response.Items) ? response.Items.map(item => fromItem(item as JsonObject)) : undefined,
    lastEvaluatedKey: fromItem(response.LastEvaluatedKey as JsonObject | undefined),
    attributes: fromItem(response.Attributes as JsonObject | undefined),
  }
}

async function dynamodb(auth: AwsAuthProps, action: string, body: JsonObject): Promise<JsonObject> {
  return awsJsonRequest<JsonObject>(auth, {
    service: 'dynamodb',
    target: `${TARGET_PREFIX}.${action}`,
    contentType: 'application/x-amz-json-1.0',
    body,
  })
}

const listTablesAction = createAction({
  name: 'list_tables',
  displayName: 'List Tables',
  description: 'List DynamoDB table names with an explicit page size.',
  requireAuth: true,
  props: {
    exclusiveStartTableName: Property.ShortText({ displayName: 'Exclusive Start Table Name', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 table names per call.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { exclusiveStartTableName?: string; limit?: number }
    return dynamodb(auth, 'ListTables', compact({
      ExclusiveStartTableName: props.exclusiveStartTableName,
      Limit: clampInt(props.limit, 25, 1, 100),
    }))
  },
})

const describeTableAction = createAction({
  name: 'describe_table',
  displayName: 'Describe Table',
  description: 'Get metadata for one DynamoDB table.',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const { tableName } = context.propsValue as unknown as { tableName: string }
    return dynamodb(auth, 'DescribeTable', { TableName: tableName })
  },
})

const getItemAction = createAction({
  name: 'get_item',
  displayName: 'Get Item',
  description: 'Get one DynamoDB item by exact key.',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
    keyJson: Property.Json({ displayName: 'Key JSON', description: 'Normal JSON key object, for example {"pk":"USER#1","sk":"PROFILE"}.', required: true }),
    projectionExpression: Property.ShortText({ displayName: 'Projection Expression', required: false }),
    expressionAttributeNamesJson: Property.Json({ displayName: 'Expression Attribute Names JSON', required: false }),
    consistentRead: Property.Checkbox({ displayName: 'Consistent Read', required: false, defaultValue: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      tableName: string
      keyJson: JsonObject
      projectionExpression?: string
      expressionAttributeNamesJson?: JsonObject
      consistentRead?: boolean
    }
    return normalizeItems(await dynamodb(auth, 'GetItem', compact({
      TableName: props.tableName,
      Key: toAttributeMap(props.keyJson, 'Key JSON'),
      ProjectionExpression: props.projectionExpression,
      ExpressionAttributeNames: optionalJsonObject(props.expressionAttributeNamesJson, 'Expression Attribute Names JSON'),
      ConsistentRead: props.consistentRead === true ? true : undefined,
    })))
  },
})

const putItemAction = createAction({
  name: 'put_item',
  displayName: 'Put Item',
  description: 'Create or replace one DynamoDB item.',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
    itemJson: Property.Json({ displayName: 'Item JSON', description: 'Normal JSON item object. Existing items with the same key may be replaced unless you provide a condition.', required: true }),
    conditionExpression: Property.ShortText({ displayName: 'Condition Expression', required: false }),
    expressionAttributeNamesJson: Property.Json({ displayName: 'Expression Attribute Names JSON', required: false }),
    expressionAttributeValuesJson: Property.Json({ displayName: 'Expression Attribute Values JSON', required: false }),
    returnValues: Property.StaticDropdown({
      displayName: 'Return Values',
      required: false,
      defaultValue: 'NONE',
      options: {
        disabled: false,
        options: [
          { label: 'None', value: 'NONE' },
          { label: 'All Old', value: 'ALL_OLD' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      tableName: string
      itemJson: JsonObject
      conditionExpression?: string
      expressionAttributeNamesJson?: JsonObject
      expressionAttributeValuesJson?: JsonObject
      returnValues?: string
    }
    return normalizeItems(await dynamodb(auth, 'PutItem', compact({
      TableName: props.tableName,
      Item: toAttributeMap(props.itemJson, 'Item JSON'),
      ConditionExpression: props.conditionExpression,
      ExpressionAttributeNames: optionalJsonObject(props.expressionAttributeNamesJson, 'Expression Attribute Names JSON'),
      ExpressionAttributeValues: optionalAttributeMap(props.expressionAttributeValuesJson, 'Expression Attribute Values JSON'),
      ReturnValues: props.returnValues ?? 'NONE',
    })))
  },
})

const updateItemAction = createAction({
  name: 'update_item',
  displayName: 'Update Item',
  description: 'Update one DynamoDB item by exact key and update expression.',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
    keyJson: Property.Json({ displayName: 'Key JSON', required: true }),
    updateExpression: Property.LongText({ displayName: 'Update Expression', description: 'For example SET #name = :name.', required: true }),
    expressionAttributeValuesJson: Property.Json({ displayName: 'Expression Attribute Values JSON', required: false }),
    expressionAttributeNamesJson: Property.Json({ displayName: 'Expression Attribute Names JSON', required: false }),
    conditionExpression: Property.ShortText({ displayName: 'Condition Expression', required: false }),
    returnValues: Property.StaticDropdown({
      displayName: 'Return Values',
      required: false,
      defaultValue: 'UPDATED_NEW',
      options: {
        disabled: false,
        options: [
          { label: 'None', value: 'NONE' },
          { label: 'All Old', value: 'ALL_OLD' },
          { label: 'Updated Old', value: 'UPDATED_OLD' },
          { label: 'All New', value: 'ALL_NEW' },
          { label: 'Updated New', value: 'UPDATED_NEW' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      tableName: string
      keyJson: JsonObject
      updateExpression: string
      expressionAttributeValuesJson?: JsonObject
      expressionAttributeNamesJson?: JsonObject
      conditionExpression?: string
      returnValues?: string
    }
    return normalizeItems(await dynamodb(auth, 'UpdateItem', compact({
      TableName: props.tableName,
      Key: toAttributeMap(props.keyJson, 'Key JSON'),
      UpdateExpression: props.updateExpression,
      ExpressionAttributeValues: optionalAttributeMap(props.expressionAttributeValuesJson, 'Expression Attribute Values JSON'),
      ExpressionAttributeNames: optionalJsonObject(props.expressionAttributeNamesJson, 'Expression Attribute Names JSON'),
      ConditionExpression: props.conditionExpression,
      ReturnValues: props.returnValues ?? 'UPDATED_NEW',
    })))
  },
})

const deleteItemAction = createAction({
  name: 'delete_item',
  displayName: 'Delete Item',
  description: 'Delete one DynamoDB item by exact key. Requires exact confirmation.',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
    keyJson: Property.Json({ displayName: 'Key JSON', required: true }),
    conditionExpression: Property.ShortText({ displayName: 'Condition Expression', required: false }),
    expressionAttributeNamesJson: Property.Json({ displayName: 'Expression Attribute Names JSON', required: false }),
    expressionAttributeValuesJson: Property.Json({ displayName: 'Expression Attribute Values JSON', required: false }),
    returnValues: Property.StaticDropdown({
      displayName: 'Return Values',
      required: false,
      defaultValue: 'ALL_OLD',
      options: { disabled: false, options: [{ label: 'None', value: 'NONE' }, { label: 'All Old', value: 'ALL_OLD' }] },
    }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_ITEM} to delete this item.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      tableName: string
      keyJson: JsonObject
      conditionExpression?: string
      expressionAttributeNamesJson?: JsonObject
      expressionAttributeValuesJson?: JsonObject
      returnValues?: string
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_DELETE_ITEM) throw new Error(`Type ${CONFIRM_DELETE_ITEM} to delete this item.`)
    return normalizeItems(await dynamodb(auth, 'DeleteItem', compact({
      TableName: props.tableName,
      Key: toAttributeMap(props.keyJson, 'Key JSON'),
      ConditionExpression: props.conditionExpression,
      ExpressionAttributeNames: optionalJsonObject(props.expressionAttributeNamesJson, 'Expression Attribute Names JSON'),
      ExpressionAttributeValues: optionalAttributeMap(props.expressionAttributeValuesJson, 'Expression Attribute Values JSON'),
      ReturnValues: props.returnValues ?? 'ALL_OLD',
    })))
  },
})

const queryAction = createAction({
  name: 'query',
  displayName: 'Query',
  description: 'Query a DynamoDB table or index with an explicit item limit.',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
    keyConditionExpression: Property.LongText({ displayName: 'Key Condition Expression', required: true }),
    expressionAttributeValuesJson: Property.Json({ displayName: 'Expression Attribute Values JSON', required: true }),
    expressionAttributeNamesJson: Property.Json({ displayName: 'Expression Attribute Names JSON', required: false }),
    indexName: Property.ShortText({ displayName: 'Index Name', required: false }),
    filterExpression: Property.LongText({ displayName: 'Filter Expression', required: false }),
    projectionExpression: Property.ShortText({ displayName: 'Projection Expression', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 items evaluated per call.', required: false, defaultValue: 25 }),
    exclusiveStartKeyJson: Property.Json({ displayName: 'Exclusive Start Key JSON', required: false }),
    scanIndexForward: Property.Checkbox({ displayName: 'Scan Index Forward', required: false, defaultValue: true }),
    consistentRead: Property.Checkbox({ displayName: 'Consistent Read', required: false, defaultValue: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      tableName: string
      keyConditionExpression: string
      expressionAttributeValuesJson: JsonObject
      expressionAttributeNamesJson?: JsonObject
      indexName?: string
      filterExpression?: string
      projectionExpression?: string
      limit?: number
      exclusiveStartKeyJson?: JsonObject
      scanIndexForward?: boolean
      consistentRead?: boolean
    }
    return normalizeItems(await dynamodb(auth, 'Query', compact({
      TableName: props.tableName,
      KeyConditionExpression: props.keyConditionExpression,
      ExpressionAttributeValues: toAttributeMap(props.expressionAttributeValuesJson, 'Expression Attribute Values JSON'),
      ExpressionAttributeNames: optionalJsonObject(props.expressionAttributeNamesJson, 'Expression Attribute Names JSON'),
      IndexName: props.indexName,
      FilterExpression: props.filterExpression,
      ProjectionExpression: props.projectionExpression,
      Limit: clampInt(props.limit, 25, 1, 100),
      ExclusiveStartKey: optionalAttributeMap(props.exclusiveStartKeyJson, 'Exclusive Start Key JSON'),
      ScanIndexForward: props.scanIndexForward === false ? false : undefined,
      ConsistentRead: props.consistentRead === true ? true : undefined,
    })))
  },
})

const scanAction = createAction({
  name: 'scan',
  displayName: 'Scan',
  description: 'Scan a DynamoDB table or index with an explicit item limit.',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({ displayName: 'Table Name', required: true }),
    indexName: Property.ShortText({ displayName: 'Index Name', required: false }),
    filterExpression: Property.LongText({ displayName: 'Filter Expression', required: false }),
    expressionAttributeValuesJson: Property.Json({ displayName: 'Expression Attribute Values JSON', required: false }),
    expressionAttributeNamesJson: Property.Json({ displayName: 'Expression Attribute Names JSON', required: false }),
    projectionExpression: Property.ShortText({ displayName: 'Projection Expression', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 items evaluated per call.', required: false, defaultValue: 25 }),
    exclusiveStartKeyJson: Property.Json({ displayName: 'Exclusive Start Key JSON', required: false }),
    consistentRead: Property.Checkbox({ displayName: 'Consistent Read', required: false, defaultValue: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      tableName: string
      indexName?: string
      filterExpression?: string
      expressionAttributeValuesJson?: JsonObject
      expressionAttributeNamesJson?: JsonObject
      projectionExpression?: string
      limit?: number
      exclusiveStartKeyJson?: JsonObject
      consistentRead?: boolean
    }
    return normalizeItems(await dynamodb(auth, 'Scan', compact({
      TableName: props.tableName,
      IndexName: props.indexName,
      FilterExpression: props.filterExpression,
      ExpressionAttributeValues: optionalAttributeMap(props.expressionAttributeValuesJson, 'Expression Attribute Values JSON'),
      ExpressionAttributeNames: optionalJsonObject(props.expressionAttributeNamesJson, 'Expression Attribute Names JSON'),
      ProjectionExpression: props.projectionExpression,
      Limit: clampInt(props.limit, 25, 1, 100),
      ExclusiveStartKey: optionalAttributeMap(props.exclusiveStartKeyJson, 'Exclusive Start Key JSON'),
      ConsistentRead: props.consistentRead === true ? true : undefined,
    })))
  },
})

export const awsDynamodb = createPiece({
  displayName: 'AWS DynamoDB',
  description: 'List tables and read, write, update, delete, query, and scan DynamoDB items with bounded limits.',
  logoUrl: 'https://aws.amazon.com/dynamodb/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for DynamoDB API version ${API_VERSION}. Use least-privilege IAM permissions for the actions you enable.`),
  actions: [
    listTablesAction,
    describeTableAction,
    getItemAction,
    putItemAction,
    updateItemAction,
    deleteItemAction,
    queryAction,
    scanAction,
  ],
  triggers: [],
})
