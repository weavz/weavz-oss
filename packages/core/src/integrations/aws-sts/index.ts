import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  awsCredentialsAuth,
  awsQueryRequest,
  getAwsAuth,
  hasValue,
  xmlValue,
} from '../aws-common'

const STS_VERSION = '2011-06-15'
const CONFIRM_ASSUME_ROLE = 'ASSUME_ROLE'

async function stsRequest(auth: AwsAuth, action: string, params: Record<string, string | number | undefined>): Promise<string> {
  return awsQueryRequest(getAwsAuth(auth), 'sts', STS_VERSION, { Action: action, ...params })
}

function requestId(xml: string): string | undefined {
  return xmlValue(xml, 'RequestId')
}

function parseCallerIdentity(xml: string): Record<string, string | undefined> {
  const result = xmlValue(xml, 'GetCallerIdentityResult') ?? xml
  return {
    userId: xmlValue(result, 'UserId'),
    account: xmlValue(result, 'Account'),
    arn: xmlValue(result, 'Arn'),
    requestId: requestId(xml),
  }
}

function parseAccessKeyInfo(xml: string): Record<string, string | undefined> {
  const result = xmlValue(xml, 'GetAccessKeyInfoResult') ?? xml
  return {
    account: xmlValue(result, 'Account'),
    requestId: requestId(xml),
  }
}

function parseAssumeRole(xml: string): Record<string, unknown> {
  const result = xmlValue(xml, 'AssumeRoleResult') ?? xml
  const credentials = xmlValue(result, 'Credentials') ?? ''
  const assumedRoleUser = xmlValue(result, 'AssumedRoleUser') ?? ''
  return {
    credentials: {
      accessKeyId: xmlValue(credentials, 'AccessKeyId'),
      secretAccessKey: xmlValue(credentials, 'SecretAccessKey'),
      sessionToken: xmlValue(credentials, 'SessionToken'),
      expiration: xmlValue(credentials, 'Expiration'),
    },
    assumedRoleUser: {
      arn: xmlValue(assumedRoleUser, 'Arn'),
      assumedRoleId: xmlValue(assumedRoleUser, 'AssumedRoleId'),
    },
    packedPolicySize: xmlValue(result, 'PackedPolicySize'),
    sourceIdentity: xmlValue(result, 'SourceIdentity'),
    requestId: requestId(xml),
  }
}

function addTags(params: Record<string, string | number | undefined>, tagsJson?: string, transitiveKeys?: string): Record<string, string | number | undefined> {
  if (tagsJson?.trim()) {
    let parsed: unknown
    try {
      parsed = JSON.parse(tagsJson)
    } catch {
      throw new Error('Tags JSON must be a JSON object.')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Tags JSON must be a JSON object.')
    let index = 1
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      params[`Tags.member.${index}.Key`] = key
      params[`Tags.member.${index}.Value`] = String(value)
      index += 1
    }
  }
  if (transitiveKeys?.trim()) {
    transitiveKeys.split(/[\n,]/).map(value => value.trim()).filter(Boolean).forEach((key, index) => {
      params[`TransitiveTagKeys.member.${index + 1}`] = key
    })
  }
  return params
}

const getCallerIdentityAction = createAction({
  name: 'get_caller_identity',
  displayName: 'Get Caller Identity',
  description: 'Return the account, ARN, and user ID for the configured AWS credentials.',
  requireAuth: true,
  props: {},
  async run(context) {
    const xml = await stsRequest(context.auth as AwsAuth, 'GetCallerIdentity', {})
    return parseCallerIdentity(xml)
  },
})

const getAccessKeyInfoAction = createAction({
  name: 'get_access_key_info',
  displayName: 'Get Access Key Info',
  description: 'Return the AWS account ID for an access key ID.',
  requireAuth: true,
  props: {
    accessKeyId: Property.ShortText({ displayName: 'Access Key ID', required: true }),
  },
  async run(context) {
    const { accessKeyId } = context.propsValue as unknown as { accessKeyId: string }
    const xml = await stsRequest(context.auth as AwsAuth, 'GetAccessKeyInfo', { AccessKeyId: accessKeyId })
    return parseAccessKeyInfo(xml)
  },
})

const assumeRoleAction = createAction({
  name: 'assume_role',
  displayName: 'Assume Role',
  description: 'Assume an AWS IAM role and return temporary credentials. Requires exact confirmation.',
  requireAuth: true,
  props: {
    roleArn: Property.ShortText({ displayName: 'Role ARN', required: true }),
    roleSessionName: Property.ShortText({ displayName: 'Role Session Name', required: true }),
    durationSeconds: Property.Number({ displayName: 'Duration Seconds', description: '900 to 43200, subject to the role maximum session duration.', required: false, defaultValue: 3600 }),
    externalId: Property.ShortText({ displayName: 'External ID', required: false }),
    sourceIdentity: Property.ShortText({ displayName: 'Source Identity', required: false }),
    serialNumber: Property.ShortText({ displayName: 'MFA Serial Number', required: false }),
    tokenCode: Property.ShortText({ displayName: 'MFA Token Code', required: false }),
    policyJson: Property.LongText({ displayName: 'Inline Session Policy JSON', required: false }),
    tagsJson: Property.LongText({ displayName: 'Session Tags JSON', description: 'Optional object such as {"project":"weavz"}.', required: false }),
    transitiveTagKeys: Property.LongText({ displayName: 'Transitive Tag Keys', description: 'Optional comma- or newline-separated tag keys.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_ASSUME_ROLE} to return temporary credentials.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      roleArn: string
      roleSessionName: string
      durationSeconds?: number
      externalId?: string
      sourceIdentity?: string
      serialNumber?: string
      tokenCode?: string
      policyJson?: string
      tagsJson?: string
      transitiveTagKeys?: string
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_ASSUME_ROLE) throw new Error(`Type ${CONFIRM_ASSUME_ROLE} to assume this role.`)
    if (hasValue(props.policyJson)) {
      try {
        JSON.parse(String(props.policyJson))
      } catch {
        throw new Error('Inline Session Policy JSON must be valid JSON.')
      }
    }
    const params = addTags({
      RoleArn: props.roleArn,
      RoleSessionName: props.roleSessionName,
      DurationSeconds: props.durationSeconds ? Math.min(Math.max(props.durationSeconds, 900), 43200) : undefined,
      ExternalId: props.externalId,
      SourceIdentity: props.sourceIdentity,
      SerialNumber: props.serialNumber,
      TokenCode: props.tokenCode,
      Policy: props.policyJson,
    }, props.tagsJson, props.transitiveTagKeys)
    const xml = await stsRequest(context.auth as AwsAuth, 'AssumeRole', params)
    return parseAssumeRole(xml)
  },
})

export const awsSts = createPiece({
  displayName: 'AWS STS',
  description: 'Inspect AWS caller identity and assume roles with AWS Security Token Service.',
  logoUrl: 'https://docs.aws.amazon.com/STS/latest/APIReference/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for STS API version ${STS_VERSION}.`),
  actions: [
    getCallerIdentityAction,
    getAccessKeyInfoAction,
    assumeRoleAction,
  ],
  triggers: [],
})
