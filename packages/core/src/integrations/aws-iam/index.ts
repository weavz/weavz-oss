import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type AwsAuthProps,
  type JsonObject,
  awsCredentialsAuth,
  clampInt,
  csvList,
  formBody,
  getAwsAuth,
  optionalJsonObject,
  signAwsRequest,
  xmlBlocks,
  xmlError,
  xmlValue,
} from '../aws-common'

const API_VERSION = '2010-05-08'
const CONFIRM_CREATE_ACCESS_KEY = 'CREATE_ACCESS_KEY'
const CONFIRM_DELETE_ACCESS_KEY = 'DELETE_ACCESS_KEY'

function iamEndpoint(region: string): { url: string; signingRegion: string } {
  if (region.startsWith('cn-')) {
    return { url: `https://iam.${region}.amazonaws.com.cn/`, signingRegion: region }
  }
  if (region.startsWith('us-gov-')) {
    return { url: 'https://iam.us-gov.amazonaws.com/', signingRegion: 'us-gov-west-1' }
  }
  return { url: 'https://iam.amazonaws.com/', signingRegion: 'us-east-1' }
}

async function iamRequest(auth: AwsAuthProps, action: string, params: Record<string, string | number | boolean | undefined>): Promise<string> {
  const endpoint = iamEndpoint(auth.region)
  const body = formBody({ Version: API_VERSION, Action: action, ...params })
  const headers = await signAwsRequest({
    auth: { ...auth, region: endpoint.signingRegion },
    service: 'iam',
    method: 'POST',
    url: endpoint.url,
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
    body,
  })
  const response = await fetch(endpoint.url, { method: 'POST', headers, body })
  const text = await response.text()
  if (!response.ok) throw new Error(`AWS IAM error (${response.status}): ${xmlError(text)}`)
  return text
}

function requestId(xml: string): string | undefined {
  return xmlValue(xml, 'RequestId')
}

function containerMembers(xml: string, containerTag: string): string[] {
  return xmlBlocks(xmlValue(xml, containerTag) ?? '', 'member')
}

function parseTags(block: string): JsonObject | undefined {
  const tags = containerMembers(block, 'Tags')
  if (tags.length === 0) return undefined
  const parsed: JsonObject = {}
  for (const tag of tags) {
    const key = xmlValue(tag, 'Key')
    if (key) parsed[key] = xmlValue(tag, 'Value') ?? ''
  }
  return parsed
}

function decodeIamDocument(value: string | undefined): unknown {
  if (!value) return undefined
  try {
    return JSON.parse(decodeURIComponent(value))
  } catch {
    return value
  }
}

function parseUser(block: string): JsonObject {
  return {
    path: xmlValue(block, 'Path'),
    userName: xmlValue(block, 'UserName'),
    userId: xmlValue(block, 'UserId'),
    arn: xmlValue(block, 'Arn'),
    createDate: xmlValue(block, 'CreateDate'),
    passwordLastUsed: xmlValue(block, 'PasswordLastUsed'),
    permissionsBoundaryArn: xmlValue(xmlValue(block, 'PermissionsBoundary') ?? '', 'PermissionsBoundaryArn'),
    tags: parseTags(block),
  }
}

function parseRole(block: string): JsonObject {
  return {
    path: xmlValue(block, 'Path'),
    roleName: xmlValue(block, 'RoleName'),
    roleId: xmlValue(block, 'RoleId'),
    arn: xmlValue(block, 'Arn'),
    createDate: xmlValue(block, 'CreateDate'),
    maxSessionDuration: xmlValue(block, 'MaxSessionDuration') ? Number(xmlValue(block, 'MaxSessionDuration')) : undefined,
    assumeRolePolicyDocument: decodeIamDocument(xmlValue(block, 'AssumeRolePolicyDocument')),
    description: xmlValue(block, 'Description'),
    permissionsBoundaryArn: xmlValue(xmlValue(block, 'PermissionsBoundary') ?? '', 'PermissionsBoundaryArn'),
    tags: parseTags(block),
  }
}

function parsePolicy(block: string): JsonObject {
  return {
    policyName: xmlValue(block, 'PolicyName'),
    policyId: xmlValue(block, 'PolicyId'),
    arn: xmlValue(block, 'Arn'),
    path: xmlValue(block, 'Path'),
    defaultVersionId: xmlValue(block, 'DefaultVersionId'),
    attachmentCount: xmlValue(block, 'AttachmentCount') ? Number(xmlValue(block, 'AttachmentCount')) : undefined,
    permissionsBoundaryUsageCount: xmlValue(block, 'PermissionsBoundaryUsageCount') ? Number(xmlValue(block, 'PermissionsBoundaryUsageCount')) : undefined,
    isAttachable: xmlValue(block, 'IsAttachable') === 'true',
    createDate: xmlValue(block, 'CreateDate'),
    updateDate: xmlValue(block, 'UpdateDate'),
    description: xmlValue(block, 'Description'),
    tags: parseTags(block),
  }
}

function parseAccessKey(block: string): JsonObject {
  return {
    userName: xmlValue(block, 'UserName'),
    accessKeyId: xmlValue(block, 'AccessKeyId'),
    status: xmlValue(block, 'Status'),
    createDate: xmlValue(block, 'CreateDate'),
  }
}

function parseListResult(xml: string, resultTag: string, listTag: string, itemParser: (block: string) => JsonObject): JsonObject {
  const result = xmlValue(xml, resultTag) ?? xml
  return {
    items: containerMembers(result, listTag).map(itemParser),
    isTruncated: xmlValue(result, 'IsTruncated') === 'true',
    marker: xmlValue(result, 'Marker'),
    requestId: requestId(xml),
  }
}

function addList(params: Record<string, string | number | boolean | undefined>, prefix: string, values: string[] | undefined): void {
  values?.forEach((value, index) => {
    params[`${prefix}.member.${index + 1}`] = value
  })
}

function addContextEntries(params: Record<string, string | number | boolean | undefined>, value: unknown): void {
  const parsed = optionalJsonObject(value, 'Context Entries JSON')
  if (!parsed) return
  let index = 1
  for (const [key, entryValue] of Object.entries(parsed)) {
    params[`ContextEntries.member.${index}.ContextKeyName`] = key
    if (Array.isArray(entryValue)) {
      entryValue.forEach((item, valueIndex) => {
        params[`ContextEntries.member.${index}.ContextKeyValues.member.${valueIndex + 1}`] = String(item)
      })
      params[`ContextEntries.member.${index}.ContextKeyType`] = 'stringList'
    } else {
      params[`ContextEntries.member.${index}.ContextKeyValues.member.1`] = String(entryValue)
      params[`ContextEntries.member.${index}.ContextKeyType`] = typeof entryValue === 'boolean' ? 'boolean' : 'string'
    }
    index += 1
  }
}

function parseSimulation(xml: string): JsonObject {
  const result = xmlValue(xml, 'SimulatePrincipalPolicyResult') ?? xml
  return {
    evaluations: containerMembers(result, 'EvaluationResults').map(block => ({
      actionName: xmlValue(block, 'EvalActionName'),
      resourceName: xmlValue(block, 'EvalResourceName'),
      decision: xmlValue(block, 'EvalDecision'),
      missingContextValues: containerMembers(block, 'MissingContextValues').map(item => xmlValue(item, 'member') ?? item).filter(Boolean),
      matchedStatements: containerMembers(block, 'MatchedStatements').map(statement => ({
        sourcePolicyId: xmlValue(statement, 'SourcePolicyId'),
        sourcePolicyType: xmlValue(statement, 'SourcePolicyType'),
        startPosition: xmlValue(statement, 'StartPosition'),
        endPosition: xmlValue(statement, 'EndPosition'),
      })),
    })),
    isTruncated: xmlValue(result, 'IsTruncated') === 'true',
    marker: xmlValue(result, 'Marker'),
    requestId: requestId(xml),
  }
}

const listUsersAction = createAction({
  name: 'list_users',
  displayName: 'List Users',
  description: 'List IAM users with optional path filtering and pagination.',
  requireAuth: true,
  props: {
    pathPrefix: Property.ShortText({ displayName: 'Path Prefix', required: false }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    maxItems: Property.Number({ displayName: 'Max Items', description: '1 to 1000 users per call.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { pathPrefix?: string; marker?: string; maxItems?: number }
    return parseListResult(await iamRequest(auth, 'ListUsers', {
      PathPrefix: props.pathPrefix,
      Marker: props.marker,
      MaxItems: clampInt(props.maxItems, 100, 1, 1000),
    }), 'ListUsersResult', 'Users', parseUser)
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get IAM user details. Leave User Name empty to inspect the current IAM user when supported by AWS.',
  requireAuth: true,
  props: {
    userName: Property.ShortText({ displayName: 'User Name', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const { userName } = context.propsValue as unknown as { userName?: string }
    const xml = await iamRequest(auth, 'GetUser', { UserName: userName })
    return { user: parseUser(xmlValue(xml, 'User') ?? xml), requestId: requestId(xml) }
  },
})

const listRolesAction = createAction({
  name: 'list_roles',
  displayName: 'List Roles',
  description: 'List IAM roles with optional path filtering and pagination.',
  requireAuth: true,
  props: {
    pathPrefix: Property.ShortText({ displayName: 'Path Prefix', required: false }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    maxItems: Property.Number({ displayName: 'Max Items', description: '1 to 1000 roles per call.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { pathPrefix?: string; marker?: string; maxItems?: number }
    return parseListResult(await iamRequest(auth, 'ListRoles', {
      PathPrefix: props.pathPrefix,
      Marker: props.marker,
      MaxItems: clampInt(props.maxItems, 100, 1, 1000),
    }), 'ListRolesResult', 'Roles', parseRole)
  },
})

const getRoleAction = createAction({
  name: 'get_role',
  displayName: 'Get Role',
  description: 'Get IAM role details including the assume-role policy document.',
  requireAuth: true,
  props: {
    roleName: Property.ShortText({ displayName: 'Role Name', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const { roleName } = context.propsValue as unknown as { roleName: string }
    const xml = await iamRequest(auth, 'GetRole', { RoleName: roleName })
    return { role: parseRole(xmlValue(xml, 'Role') ?? xml), requestId: requestId(xml) }
  },
})

const listPoliciesAction = createAction({
  name: 'list_policies',
  displayName: 'List Policies',
  description: 'List IAM managed policies with optional scope, attachment, path, and usage filters.',
  requireAuth: true,
  props: {
    scope: Property.StaticDropdown({
      displayName: 'Scope',
      required: false,
      defaultValue: 'Local',
      options: {
        disabled: false,
        options: [
          { label: 'Local account', value: 'Local' },
          { label: 'AWS managed', value: 'AWS' },
          { label: 'All', value: 'All' },
        ],
      },
    }),
    onlyAttached: Property.Checkbox({ displayName: 'Only Attached', required: false, defaultValue: false }),
    pathPrefix: Property.ShortText({ displayName: 'Path Prefix', required: false }),
    policyUsageFilter: Property.StaticDropdown({
      displayName: 'Policy Usage Filter',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Any', value: '' },
          { label: 'Permissions Policy', value: 'PermissionsPolicy' },
          { label: 'Permissions Boundary', value: 'PermissionsBoundary' },
        ],
      },
    }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    maxItems: Property.Number({ displayName: 'Max Items', description: '1 to 1000 policies per call.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      scope?: string
      onlyAttached?: boolean
      pathPrefix?: string
      policyUsageFilter?: string
      marker?: string
      maxItems?: number
    }
    return parseListResult(await iamRequest(auth, 'ListPolicies', {
      Scope: props.scope || 'Local',
      OnlyAttached: props.onlyAttached === true,
      PathPrefix: props.pathPrefix,
      PolicyUsageFilter: props.policyUsageFilter || undefined,
      Marker: props.marker,
      MaxItems: clampInt(props.maxItems, 100, 1, 1000),
    }), 'ListPoliciesResult', 'Policies', parsePolicy)
  },
})

const getPolicyAction = createAction({
  name: 'get_policy',
  displayName: 'Get Policy',
  description: 'Get IAM managed policy metadata, including the default version ID.',
  requireAuth: true,
  props: {
    policyArn: Property.ShortText({ displayName: 'Policy ARN', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const { policyArn } = context.propsValue as unknown as { policyArn: string }
    const xml = await iamRequest(auth, 'GetPolicy', { PolicyArn: policyArn })
    return { policy: parsePolicy(xmlValue(xml, 'Policy') ?? xml), requestId: requestId(xml) }
  },
})

const getPolicyVersionAction = createAction({
  name: 'get_policy_version',
  displayName: 'Get Policy Version',
  description: 'Get one IAM managed policy version and decode its policy document when it is JSON.',
  requireAuth: true,
  props: {
    policyArn: Property.ShortText({ displayName: 'Policy ARN', required: true }),
    versionId: Property.ShortText({ displayName: 'Version ID', description: 'For example v1.', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { policyArn: string; versionId: string }
    const xml = await iamRequest(auth, 'GetPolicyVersion', { PolicyArn: props.policyArn, VersionId: props.versionId })
    const version = xmlValue(xml, 'PolicyVersion') ?? xml
    return {
      version: {
        document: decodeIamDocument(xmlValue(version, 'Document')),
        versionId: xmlValue(version, 'VersionId'),
        isDefaultVersion: xmlValue(version, 'IsDefaultVersion') === 'true',
        createDate: xmlValue(version, 'CreateDate'),
      },
      requestId: requestId(xml),
    }
  },
})

const simulatePrincipalPolicyAction = createAction({
  name: 'simulate_principal_policy',
  displayName: 'Simulate Principal Policy',
  description: 'Evaluate effective IAM permissions for one user, group, or role ARN without performing the actions.',
  requireAuth: true,
  props: {
    policySourceArn: Property.ShortText({ displayName: 'Policy Source ARN', required: true }),
    actionNames: Property.LongText({ displayName: 'Action Names', description: 'Comma- or newline-separated actions such as s3:GetObject.', required: true }),
    resourceArns: Property.LongText({ displayName: 'Resource ARNs', description: 'Optional comma- or newline-separated resource ARNs.', required: false }),
    contextEntriesJson: Property.Json({ displayName: 'Context Entries JSON', description: 'Optional object of context key values.', required: false }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    maxItems: Property.Number({ displayName: 'Max Items', description: '1 to 1000 simulation results per call.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      policySourceArn: string
      actionNames: string
      resourceArns?: string
      contextEntriesJson?: JsonObject
      marker?: string
      maxItems?: number
    }
    const params: Record<string, string | number | boolean | undefined> = {
      PolicySourceArn: props.policySourceArn,
      Marker: props.marker,
      MaxItems: clampInt(props.maxItems, 100, 1, 1000),
    }
    addList(params, 'ActionNames', csvList(props.actionNames))
    addList(params, 'ResourceArns', csvList(props.resourceArns))
    addContextEntries(params, props.contextEntriesJson)
    return parseSimulation(await iamRequest(auth, 'SimulatePrincipalPolicy', params))
  },
})

const listAccessKeysAction = createAction({
  name: 'list_access_keys',
  displayName: 'List Access Keys',
  description: 'List access key metadata for one IAM user without returning secret access keys.',
  requireAuth: true,
  props: {
    userName: Property.ShortText({ displayName: 'User Name', required: false }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    maxItems: Property.Number({ displayName: 'Max Items', description: '1 to 1000 access keys per call.', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { userName?: string; marker?: string; maxItems?: number }
    return parseListResult(await iamRequest(auth, 'ListAccessKeys', {
      UserName: props.userName,
      Marker: props.marker,
      MaxItems: clampInt(props.maxItems, 100, 1, 1000),
    }), 'ListAccessKeysResult', 'AccessKeyMetadata', parseAccessKey)
  },
})

const createAccessKeyAction = createAction({
  name: 'create_access_key',
  displayName: 'Create Access Key',
  description: 'Create an IAM access key and return its secret once. Requires exact confirmation.',
  requireAuth: true,
  props: {
    userName: Property.ShortText({ displayName: 'User Name', description: 'Leave empty to create a key for the current IAM user when supported by AWS.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_CREATE_ACCESS_KEY} to create and return a secret access key.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { userName?: string; confirmation: string }
    if (props.confirmation !== CONFIRM_CREATE_ACCESS_KEY) throw new Error(`Type ${CONFIRM_CREATE_ACCESS_KEY} to create an access key.`)
    const xml = await iamRequest(auth, 'CreateAccessKey', { UserName: props.userName })
    const key = xmlValue(xml, 'AccessKey') ?? xml
    return {
      accessKey: {
        ...parseAccessKey(key),
        secretAccessKey: xmlValue(key, 'SecretAccessKey'),
      },
      requestId: requestId(xml),
    }
  },
})

const deleteAccessKeyAction = createAction({
  name: 'delete_access_key',
  displayName: 'Delete Access Key',
  description: 'Delete one exact IAM access key ID. Requires exact confirmation.',
  requireAuth: true,
  props: {
    accessKeyId: Property.ShortText({ displayName: 'Access Key ID', required: true }),
    userName: Property.ShortText({ displayName: 'User Name', description: 'Required when deleting another user key.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_ACCESS_KEY} to delete this key.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { accessKeyId: string; userName?: string; confirmation: string }
    if (props.confirmation !== CONFIRM_DELETE_ACCESS_KEY) throw new Error(`Type ${CONFIRM_DELETE_ACCESS_KEY} to delete this access key.`)
    await iamRequest(auth, 'DeleteAccessKey', { AccessKeyId: props.accessKeyId, UserName: props.userName })
    return { accessKeyId: props.accessKeyId, deleted: true }
  },
})

export const awsIam = createPiece({
  displayName: 'AWS IAM',
  description: 'Inspect IAM users, roles, policies, access keys, and policy simulations.',
  logoUrl: 'https://aws.amazon.com/iam/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for IAM API version ${API_VERSION}. IAM uses a global endpoint for standard AWS partitions; use least-privilege permissions for the actions you enable.`),
  actions: [
    listUsersAction,
    getUserAction,
    listRolesAction,
    getRoleAction,
    listPoliciesAction,
    getPolicyAction,
    getPolicyVersionAction,
    simulatePrincipalPolicyAction,
    listAccessKeysAction,
    createAccessKeyAction,
    deleteAccessKeyAction,
  ],
  triggers: [],
})
