import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type JsonObject,
  awsCredentialsAuth,
  awsJsonRequest,
  clampInt,
  compact,
  csvList,
  getAwsAuth,
  hasValue,
  optionalJsonObject,
} from '../aws-common'

const API_VERSION = '2017-10-17'
const CONFIRM_ACCESS = 'ACCESS_SECRET'
const CONFIRM_DELETE = 'DELETE'
const CONFIRM_WRITE = 'WRITE_SECRET'

async function secretsRequest<T>(auth: AwsAuth, action: string, body: JsonObject): Promise<T> {
  return awsJsonRequest<T>(getAwsAuth(auth), {
    service: 'secretsmanager',
    target: `secretsmanager.${action}`,
    body,
  })
}

function tagList(value: unknown): Array<{ Key: string; Value: string }> | undefined {
  const parsed = optionalJsonObject(value, 'Tags JSON')
  if (!parsed) return undefined
  return Object.entries(parsed).map(([Key, tagValue]) => ({ Key, Value: String(tagValue) }))
}

const listSecretsAction = createAction({
  name: 'list_secrets',
  displayName: 'List Secrets',
  description: 'List Secrets Manager secrets without returning secret values.',
  requireAuth: true,
  props: {
    nameFilter: Property.ShortText({ displayName: 'Name Filter', description: 'Optional value for a name filter.', required: false }),
    tagKey: Property.ShortText({ displayName: 'Tag Key Filter', required: false }),
    tagValue: Property.ShortText({ displayName: 'Tag Value Filter', required: false }),
    includePlannedDeletion: Property.Checkbox({ displayName: 'Include Planned Deletion', required: false, defaultValue: false }),
    sortBy: Property.StaticDropdown({
      displayName: 'Sort By',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Created Date', value: 'created-date' },
          { label: 'Last Accessed Date', value: 'last-accessed-date' },
          { label: 'Last Changed Date', value: 'last-changed-date' },
          { label: 'Name', value: 'name' },
        ],
      },
    }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Descending', value: 'desc' },
          { label: 'Ascending', value: 'asc' },
        ],
      },
    }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      nameFilter?: string
      tagKey?: string
      tagValue?: string
      includePlannedDeletion?: boolean
      sortBy?: string
      sortOrder?: string
      maxResults?: number
      nextToken?: string
    }
    const filters: Array<{ Key: string; Values: string[] }> = []
    if (props.nameFilter) filters.push({ Key: 'name', Values: [props.nameFilter] })
    if (props.tagKey) filters.push({ Key: 'tag-key', Values: [props.tagKey] })
    if (props.tagValue) filters.push({ Key: 'tag-value', Values: [props.tagValue] })
    return secretsRequest(context.auth as AwsAuth, 'ListSecrets', compact({
      Filters: filters,
      IncludePlannedDeletion: props.includePlannedDeletion === true ? true : undefined,
      SortBy: props.sortBy,
      SortOrder: props.sortOrder,
      MaxResults: clampInt(props.maxResults, 25, 1, 100),
      NextToken: props.nextToken,
    }))
  },
})

const describeSecretAction = createAction({
  name: 'describe_secret',
  displayName: 'Describe Secret',
  description: 'Retrieve metadata for one secret without returning its value.',
  requireAuth: true,
  props: {
    secretId: Property.ShortText({ displayName: 'Secret ID', description: 'Secret name or ARN.', required: true }),
  },
  async run(context) {
    const { secretId } = context.propsValue as unknown as { secretId: string }
    return secretsRequest(context.auth as AwsAuth, 'DescribeSecret', { SecretId: secretId })
  },
})

const getSecretValueAction = createAction({
  name: 'get_secret_value',
  displayName: 'Get Secret Value',
  description: 'Retrieve sensitive secret material. Requires exact confirmation.',
  requireAuth: true,
  props: {
    secretId: Property.ShortText({ displayName: 'Secret ID', description: 'Secret name or ARN.', required: true }),
    versionId: Property.ShortText({ displayName: 'Version ID', required: false }),
    versionStage: Property.ShortText({ displayName: 'Version Stage', description: 'For example AWSCURRENT or AWSPREVIOUS.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_ACCESS} to return the secret value.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { secretId: string; versionId?: string; versionStage?: string; confirmation: string }
    if (props.confirmation !== CONFIRM_ACCESS) throw new Error(`Type ${CONFIRM_ACCESS} to retrieve this secret value.`)
    return secretsRequest(context.auth as AwsAuth, 'GetSecretValue', compact({
      SecretId: props.secretId,
      VersionId: props.versionId,
      VersionStage: props.versionStage,
    }))
  },
})

const listSecretVersionIdsAction = createAction({
  name: 'list_secret_version_ids',
  displayName: 'List Secret Version IDs',
  description: 'List version IDs and staging labels for a secret.',
  requireAuth: true,
  props: {
    secretId: Property.ShortText({ displayName: 'Secret ID', required: true }),
    includeDeprecated: Property.Checkbox({ displayName: 'Include Deprecated', required: false, defaultValue: false }),
    maxResults: Property.Number({ displayName: 'Max Results', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { secretId: string; includeDeprecated?: boolean; maxResults?: number; nextToken?: string }
    return secretsRequest(context.auth as AwsAuth, 'ListSecretVersionIds', compact({
      SecretId: props.secretId,
      IncludeDeprecated: props.includeDeprecated === true ? true : undefined,
      MaxResults: clampInt(props.maxResults, 25, 1, 100),
      NextToken: props.nextToken,
    }))
  },
})

const createSecretAction = createAction({
  name: 'create_secret',
  displayName: 'Create Secret',
  description: 'Create a new secret with a string value. Requires exact confirmation.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    secretString: Property.LongText({ displayName: 'Secret String', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    kmsKeyId: Property.ShortText({ displayName: 'KMS Key ID', required: false }),
    clientRequestToken: Property.ShortText({ displayName: 'Client Request Token', required: false }),
    tagsJson: Property.Json({ displayName: 'Tags JSON', description: 'Optional object such as {"env":"prod"}.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_WRITE} to create this secret value.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      name: string
      secretString: string
      description?: string
      kmsKeyId?: string
      clientRequestToken?: string
      tagsJson?: JsonObject
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_WRITE) throw new Error(`Type ${CONFIRM_WRITE} to create this secret.`)
    return secretsRequest(context.auth as AwsAuth, 'CreateSecret', compact({
      Name: props.name,
      SecretString: props.secretString,
      Description: props.description,
      KmsKeyId: props.kmsKeyId,
      ClientRequestToken: props.clientRequestToken,
      Tags: tagList(props.tagsJson),
    }))
  },
})

const putSecretValueAction = createAction({
  name: 'put_secret_value',
  displayName: 'Put Secret Value',
  description: 'Store a new version of a secret value. Requires exact confirmation.',
  requireAuth: true,
  props: {
    secretId: Property.ShortText({ displayName: 'Secret ID', required: true }),
    secretString: Property.LongText({ displayName: 'Secret String', required: true }),
    clientRequestToken: Property.ShortText({ displayName: 'Client Request Token', required: false }),
    versionStages: Property.LongText({ displayName: 'Version Stages', description: 'Optional comma- or newline-separated staging labels.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_WRITE} to write this secret value.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      secretId: string
      secretString: string
      clientRequestToken?: string
      versionStages?: string
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_WRITE) throw new Error(`Type ${CONFIRM_WRITE} to write this secret value.`)
    return secretsRequest(context.auth as AwsAuth, 'PutSecretValue', compact({
      SecretId: props.secretId,
      SecretString: props.secretString,
      ClientRequestToken: props.clientRequestToken,
      VersionStages: csvList(props.versionStages),
    }))
  },
})

const updateSecretAction = createAction({
  name: 'update_secret',
  displayName: 'Update Secret',
  description: 'Update secret metadata and optionally replace its secret string. Requires confirmation when writing secret material.',
  requireAuth: true,
  props: {
    secretId: Property.ShortText({ displayName: 'Secret ID', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    kmsKeyId: Property.ShortText({ displayName: 'KMS Key ID', required: false }),
    secretString: Property.LongText({ displayName: 'Secret String', required: false }),
    clientRequestToken: Property.ShortText({ displayName: 'Client Request Token', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Required as ${CONFIRM_WRITE} when Secret String is provided.`, required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      secretId: string
      description?: string
      kmsKeyId?: string
      secretString?: string
      clientRequestToken?: string
      confirmation?: string
    }
    if (hasValue(props.secretString) && props.confirmation !== CONFIRM_WRITE) {
      throw new Error(`Type ${CONFIRM_WRITE} to update this secret value.`)
    }
    return secretsRequest(context.auth as AwsAuth, 'UpdateSecret', compact({
      SecretId: props.secretId,
      Description: props.description,
      KmsKeyId: props.kmsKeyId,
      SecretString: props.secretString,
      ClientRequestToken: props.clientRequestToken,
    }))
  },
})

const deleteSecretAction = createAction({
  name: 'delete_secret',
  displayName: 'Delete Secret',
  description: 'Schedule a secret for deletion or force delete it. Requires exact confirmation.',
  requireAuth: true,
  props: {
    secretId: Property.ShortText({ displayName: 'Secret ID', required: true }),
    recoveryWindowInDays: Property.Number({ displayName: 'Recovery Window In Days', description: '7 to 30 days. Leave empty when force deleting.', required: false }),
    forceDeleteWithoutRecovery: Property.Checkbox({ displayName: 'Force Delete Without Recovery', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE} to delete this secret.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      secretId: string
      recoveryWindowInDays?: number
      forceDeleteWithoutRecovery?: boolean
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_DELETE) throw new Error(`Type ${CONFIRM_DELETE} to delete this secret.`)
    if (props.forceDeleteWithoutRecovery && props.recoveryWindowInDays) {
      throw new Error('Use either Force Delete Without Recovery or Recovery Window In Days, not both.')
    }
    return secretsRequest(context.auth as AwsAuth, 'DeleteSecret', compact({
      SecretId: props.secretId,
      RecoveryWindowInDays: props.recoveryWindowInDays,
      ForceDeleteWithoutRecovery: props.forceDeleteWithoutRecovery === true ? true : undefined,
    }))
  },
})

const restoreSecretAction = createAction({
  name: 'restore_secret',
  displayName: 'Restore Secret',
  description: 'Cancel scheduled deletion and restore access to a secret.',
  requireAuth: true,
  props: {
    secretId: Property.ShortText({ displayName: 'Secret ID', required: true }),
  },
  async run(context) {
    const { secretId } = context.propsValue as unknown as { secretId: string }
    return secretsRequest(context.auth as AwsAuth, 'RestoreSecret', { SecretId: secretId })
  },
})

export const awsSecretsManager = createPiece({
  displayName: 'AWS Secrets Manager',
  description: 'List, inspect, retrieve, and manage AWS Secrets Manager secrets.',
  logoUrl: 'https://aws.amazon.com/secrets-manager/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for Secrets Manager API version ${API_VERSION}. Use least-privilege IAM permissions for the actions you enable.`),
  actions: [
    listSecretsAction,
    describeSecretAction,
    getSecretValueAction,
    listSecretVersionIdsAction,
    createSecretAction,
    putSecretValueAction,
    updateSecretAction,
    deleteSecretAction,
    restoreSecretAction,
  ],
  triggers: [],
})
