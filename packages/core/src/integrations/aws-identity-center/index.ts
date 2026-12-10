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
} from '../aws-common'

const SSO_ADMIN_API_VERSION = '2020-07-20'
const IDENTITY_STORE_API_VERSION = '2020-06-15'
const SSO_TARGET_PREFIX = 'SWBExternalService'
const IDENTITY_STORE_TARGET_PREFIX = 'AWSIdentityStore'
const CONFIRM_CREATE_ASSIGNMENT = 'CREATE_ASSIGNMENT'
const CONFIRM_DELETE_ASSIGNMENT = 'DELETE_ASSIGNMENT'
const CONFIRM_PROVISION_PERMISSION_SET = 'PROVISION_PERMISSION_SET'

function assertConfirmation(actual: string | undefined, expected: string): void {
  if (actual !== expected) throw new Error(`Type ${expected} to confirm this IAM Identity Center operation.`)
}

async function ssoAdmin(auth: AwsAuthProps, action: string, body: JsonObject): Promise<JsonObject> {
  return awsJsonRequest<JsonObject>(auth, {
    service: 'sso',
    target: `${SSO_TARGET_PREFIX}.${action}`,
    contentType: 'application/x-amz-json-1.1',
    body,
  })
}

async function identityStore(auth: AwsAuthProps, action: string, body: JsonObject): Promise<JsonObject> {
  return awsJsonRequest<JsonObject>(auth, {
    service: 'identitystore',
    target: `${IDENTITY_STORE_TARGET_PREFIX}.${action}`,
    contentType: 'application/x-amz-json-1.1',
    body,
  })
}

const principalTypeProperty = Property.StaticDropdown({
  displayName: 'Principal Type',
  required: true,
  defaultValue: 'USER',
  options: {
    disabled: false,
    options: [
      { label: 'User', value: 'USER' },
      { label: 'Group', value: 'GROUP' },
    ],
  },
})

const listInstancesAction = createAction({
  name: 'list_instances',
  displayName: 'List Instances',
  description: 'List IAM Identity Center organization and account instances visible to the caller.',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    return ssoAdmin(auth, 'ListInstances', {})
  },
})

const listPermissionSetsAction = createAction({
  name: 'list_permission_sets',
  displayName: 'List Permission Sets',
  description: 'List permission set ARNs in an IAM Identity Center instance.',
  requireAuth: true,
  props: {
    instanceArn: Property.ShortText({ displayName: 'Instance ARN', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100 permission sets per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { instanceArn: string; nextToken?: string; maxResults?: number }
    return ssoAdmin(auth, 'ListPermissionSets', compact({
      InstanceArn: props.instanceArn,
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 50, 1, 100),
    }))
  },
})

const describePermissionSetAction = createAction({
  name: 'describe_permission_set',
  displayName: 'Describe Permission Set',
  description: 'Get metadata for one IAM Identity Center permission set.',
  requireAuth: true,
  props: {
    instanceArn: Property.ShortText({ displayName: 'Instance ARN', required: true }),
    permissionSetArn: Property.ShortText({ displayName: 'Permission Set ARN', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { instanceArn: string; permissionSetArn: string }
    return ssoAdmin(auth, 'DescribePermissionSet', {
      InstanceArn: props.instanceArn,
      PermissionSetArn: props.permissionSetArn,
    })
  },
})

const listAccountsForPermissionSetAction = createAction({
  name: 'list_accounts_for_permission_set',
  displayName: 'List Accounts For Permission Set',
  description: 'List AWS account IDs where a permission set has been provisioned.',
  requireAuth: true,
  props: {
    instanceArn: Property.ShortText({ displayName: 'Instance ARN', required: true }),
    permissionSetArn: Property.ShortText({ displayName: 'Permission Set ARN', required: true }),
    provisioningStatus: Property.StaticDropdown({
      displayName: 'Provisioning Status',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Latest Permission Set Provisioned', value: 'LATEST_PERMISSION_SET_PROVISIONED' },
          { label: 'Latest Permission Set Not Provisioned', value: 'LATEST_PERMISSION_SET_NOT_PROVISIONED' },
        ],
      },
    }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100 accounts per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      instanceArn: string
      permissionSetArn: string
      provisioningStatus?: string
      nextToken?: string
      maxResults?: number
    }
    return ssoAdmin(auth, 'ListAccountsForProvisionedPermissionSet', compact({
      InstanceArn: props.instanceArn,
      PermissionSetArn: props.permissionSetArn,
      ProvisioningStatus: props.provisioningStatus,
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 50, 1, 100),
    }))
  },
})

const listAccountAssignmentsAction = createAction({
  name: 'list_account_assignments',
  displayName: 'List Account Assignments',
  description: 'List users and groups assigned to one AWS account for one permission set.',
  requireAuth: true,
  props: {
    instanceArn: Property.ShortText({ displayName: 'Instance ARN', required: true }),
    accountId: Property.ShortText({ displayName: 'AWS Account ID', required: true }),
    permissionSetArn: Property.ShortText({ displayName: 'Permission Set ARN', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100 assignments per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { instanceArn: string; accountId: string; permissionSetArn: string; nextToken?: string; maxResults?: number }
    return ssoAdmin(auth, 'ListAccountAssignments', compact({
      InstanceArn: props.instanceArn,
      AccountId: props.accountId,
      PermissionSetArn: props.permissionSetArn,
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 50, 1, 100),
    }))
  },
})

const createAccountAssignmentAction = createAction({
  name: 'create_account_assignment',
  displayName: 'Create Account Assignment',
  description: 'Assign one user or group to one AWS account with one permission set. Requires exact confirmation.',
  requireAuth: true,
  props: {
    instanceArn: Property.ShortText({ displayName: 'Instance ARN', required: true }),
    accountId: Property.ShortText({ displayName: 'AWS Account ID', required: true }),
    permissionSetArn: Property.ShortText({ displayName: 'Permission Set ARN', required: true }),
    principalId: Property.ShortText({ displayName: 'Principal ID', description: 'IAM Identity Center user or group ID from the Identity Store API.', required: true }),
    principalType: principalTypeProperty,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_CREATE_ASSIGNMENT} to create the assignment.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      instanceArn: string
      accountId: string
      permissionSetArn: string
      principalId: string
      principalType: string
      confirmation: string
    }
    assertConfirmation(props.confirmation, CONFIRM_CREATE_ASSIGNMENT)
    return ssoAdmin(auth, 'CreateAccountAssignment', {
      InstanceArn: props.instanceArn,
      PermissionSetArn: props.permissionSetArn,
      PrincipalId: props.principalId,
      PrincipalType: props.principalType,
      TargetId: props.accountId,
      TargetType: 'AWS_ACCOUNT',
    })
  },
})

const deleteAccountAssignmentAction = createAction({
  name: 'delete_account_assignment',
  displayName: 'Delete Account Assignment',
  description: 'Remove one user or group account assignment. Requires exact confirmation.',
  requireAuth: true,
  props: {
    instanceArn: Property.ShortText({ displayName: 'Instance ARN', required: true }),
    accountId: Property.ShortText({ displayName: 'AWS Account ID', required: true }),
    permissionSetArn: Property.ShortText({ displayName: 'Permission Set ARN', required: true }),
    principalId: Property.ShortText({ displayName: 'Principal ID', required: true }),
    principalType: principalTypeProperty,
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_ASSIGNMENT} to delete the assignment.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      instanceArn: string
      accountId: string
      permissionSetArn: string
      principalId: string
      principalType: string
      confirmation: string
    }
    assertConfirmation(props.confirmation, CONFIRM_DELETE_ASSIGNMENT)
    return ssoAdmin(auth, 'DeleteAccountAssignment', {
      InstanceArn: props.instanceArn,
      PermissionSetArn: props.permissionSetArn,
      PrincipalId: props.principalId,
      PrincipalType: props.principalType,
      TargetId: props.accountId,
      TargetType: 'AWS_ACCOUNT',
    })
  },
})

const provisionPermissionSetAction = createAction({
  name: 'provision_permission_set',
  displayName: 'Provision Permission Set',
  description: 'Provision permission-set changes to one account or all currently provisioned accounts. Requires exact confirmation.',
  requireAuth: true,
  props: {
    instanceArn: Property.ShortText({ displayName: 'Instance ARN', required: true }),
    permissionSetArn: Property.ShortText({ displayName: 'Permission Set ARN', required: true }),
    targetType: Property.StaticDropdown({
      displayName: 'Target Type',
      required: true,
      defaultValue: 'AWS_ACCOUNT',
      options: {
        disabled: false,
        options: [
          { label: 'One AWS Account', value: 'AWS_ACCOUNT' },
          { label: 'All Provisioned Accounts', value: 'ALL_PROVISIONED_ACCOUNTS' },
        ],
      },
    }),
    targetId: Property.ShortText({ displayName: 'Target Account ID', description: 'Required when Target Type is One AWS Account.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_PROVISION_PERMISSION_SET} to provision the permission set.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      instanceArn: string
      permissionSetArn: string
      targetType: string
      targetId?: string
      confirmation: string
    }
    assertConfirmation(props.confirmation, CONFIRM_PROVISION_PERMISSION_SET)
    if (props.targetType === 'AWS_ACCOUNT' && !props.targetId) throw new Error('Target Account ID is required when Target Type is One AWS Account.')
    return ssoAdmin(auth, 'ProvisionPermissionSet', compact({
      InstanceArn: props.instanceArn,
      PermissionSetArn: props.permissionSetArn,
      TargetType: props.targetType,
      TargetId: props.targetType === 'AWS_ACCOUNT' ? props.targetId : undefined,
    }))
  },
})

const listUsersAction = createAction({
  name: 'list_identity_store_users',
  displayName: 'List Identity Store Users',
  description: 'List users in an IAM Identity Center identity store.',
  requireAuth: true,
  props: {
    identityStoreId: Property.ShortText({ displayName: 'Identity Store ID', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100 users per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { identityStoreId: string; nextToken?: string; maxResults?: number }
    return identityStore(auth, 'ListUsers', compact({
      IdentityStoreId: props.identityStoreId,
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 50, 1, 100),
    }))
  },
})

const describeUserAction = createAction({
  name: 'describe_identity_store_user',
  displayName: 'Describe Identity Store User',
  description: 'Describe one IAM Identity Center identity-store user by ID.',
  requireAuth: true,
  props: {
    identityStoreId: Property.ShortText({ displayName: 'Identity Store ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { identityStoreId: string; userId: string }
    return identityStore(auth, 'DescribeUser', {
      IdentityStoreId: props.identityStoreId,
      UserId: props.userId,
    })
  },
})

const getUserIdAction = createAction({
  name: 'get_identity_store_user_id',
  displayName: 'Get Identity Store User ID',
  description: 'Resolve a user ID from a unique identity-store attribute such as UserName.',
  requireAuth: true,
  props: {
    identityStoreId: Property.ShortText({ displayName: 'Identity Store ID', required: true }),
    attributePath: Property.ShortText({ displayName: 'Attribute Path', description: 'Usually UserName.', required: false, defaultValue: 'UserName' }),
    attributeValue: Property.ShortText({ displayName: 'Attribute Value', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { identityStoreId: string; attributePath?: string; attributeValue: string }
    return identityStore(auth, 'GetUserId', {
      IdentityStoreId: props.identityStoreId,
      AlternateIdentifier: {
        UniqueAttribute: {
          AttributePath: props.attributePath ?? 'UserName',
          AttributeValue: props.attributeValue,
        },
      },
    })
  },
})

const listGroupsAction = createAction({
  name: 'list_identity_store_groups',
  displayName: 'List Identity Store Groups',
  description: 'List groups in an IAM Identity Center identity store.',
  requireAuth: true,
  props: {
    identityStoreId: Property.ShortText({ displayName: 'Identity Store ID', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100 groups per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { identityStoreId: string; nextToken?: string; maxResults?: number }
    return identityStore(auth, 'ListGroups', compact({
      IdentityStoreId: props.identityStoreId,
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 50, 1, 100),
    }))
  },
})

const describeGroupAction = createAction({
  name: 'describe_identity_store_group',
  displayName: 'Describe Identity Store Group',
  description: 'Describe one IAM Identity Center identity-store group by ID.',
  requireAuth: true,
  props: {
    identityStoreId: Property.ShortText({ displayName: 'Identity Store ID', required: true }),
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { identityStoreId: string; groupId: string }
    return identityStore(auth, 'DescribeGroup', {
      IdentityStoreId: props.identityStoreId,
      GroupId: props.groupId,
    })
  },
})

const getGroupIdAction = createAction({
  name: 'get_identity_store_group_id',
  displayName: 'Get Identity Store Group ID',
  description: 'Resolve a group ID from a unique identity-store attribute such as DisplayName.',
  requireAuth: true,
  props: {
    identityStoreId: Property.ShortText({ displayName: 'Identity Store ID', required: true }),
    attributePath: Property.ShortText({ displayName: 'Attribute Path', description: 'Usually DisplayName.', required: false, defaultValue: 'DisplayName' }),
    attributeValue: Property.ShortText({ displayName: 'Attribute Value', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { identityStoreId: string; attributePath?: string; attributeValue: string }
    return identityStore(auth, 'GetGroupId', {
      IdentityStoreId: props.identityStoreId,
      AlternateIdentifier: {
        UniqueAttribute: {
          AttributePath: props.attributePath ?? 'DisplayName',
          AttributeValue: props.attributeValue,
        },
      },
    })
  },
})

const listGroupMembershipsAction = createAction({
  name: 'list_identity_store_group_memberships',
  displayName: 'List Group Memberships',
  description: 'List memberships for one IAM Identity Center identity-store group.',
  requireAuth: true,
  props: {
    identityStoreId: Property.ShortText({ displayName: 'Identity Store ID', required: true }),
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100 memberships per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { identityStoreId: string; groupId: string; nextToken?: string; maxResults?: number }
    return identityStore(auth, 'ListGroupMemberships', compact({
      IdentityStoreId: props.identityStoreId,
      GroupId: props.groupId,
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 50, 1, 100),
    }))
  },
})

const listGroupMembershipsForMemberAction = createAction({
  name: 'list_identity_store_memberships_for_member',
  displayName: 'List Memberships For Member',
  description: 'List identity-store group memberships for one user.',
  requireAuth: true,
  props: {
    identityStoreId: Property.ShortText({ displayName: 'Identity Store ID', required: true }),
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100 memberships per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      identityStoreId: string
      userId: string
      nextToken?: string
      maxResults?: number
    }
    return identityStore(auth, 'ListGroupMembershipsForMember', compact({
      IdentityStoreId: props.identityStoreId,
      MemberId: { UserId: props.userId },
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 50, 1, 100),
    }))
  },
})

export const awsIdentityCenter = createPiece({
  displayName: 'AWS IAM Identity Center',
  description: 'Audit and manage IAM Identity Center instances, permission sets, account assignments, identity-store users, groups, and memberships.',
  logoUrl: 'https://aws.amazon.com/iam/identity-center/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for IAM Identity Center Admin API ${SSO_ADMIN_API_VERSION} and Identity Store API ${IDENTITY_STORE_API_VERSION}. Use least-privilege sso and identitystore permissions.`),
  actions: [
    listInstancesAction,
    listPermissionSetsAction,
    describePermissionSetAction,
    listAccountsForPermissionSetAction,
    listAccountAssignmentsAction,
    createAccountAssignmentAction,
    deleteAccountAssignmentAction,
    provisionPermissionSetAction,
    listUsersAction,
    describeUserAction,
    getUserIdAction,
    listGroupsAction,
    describeGroupAction,
    getGroupIdAction,
    listGroupMembershipsAction,
    listGroupMembershipsForMemberAction,
  ],
  triggers: [],
})
