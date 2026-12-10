import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type AwsAuthProps,
  type JsonObject,
  awsCredentialsAuth,
  awsQueryRequest,
  clampInt,
  csvList,
  getAwsAuth,
  hasValue,
  optionalJsonObject,
  parseAwsXml,
  xmlBlocks,
  xmlValue,
} from '../aws-common'

const API_VERSION = '2010-05-15'
const CONFIRM_EXECUTE_CHANGE_SET = 'EXECUTE_CHANGE_SET'
const CONFIRM_DELETE_STACK = 'DELETE_STACK'

async function cloudformation(auth: AwsAuthProps, action: string, params: Record<string, string | number | boolean | undefined>): Promise<string> {
  return awsQueryRequest(auth, 'cloudformation', API_VERSION, { Action: action, ...params })
}

function requestId(xml: string): string | undefined {
  return xmlValue(xml, 'RequestId')
}

function containerMembers(xml: string, containerTag: string): string[] {
  return xmlBlocks(xmlValue(xml, containerTag) ?? '', 'member')
}

function parseOutput(block: string): JsonObject {
  return {
    outputKey: xmlValue(block, 'OutputKey'),
    outputValue: xmlValue(block, 'OutputValue'),
    description: xmlValue(block, 'Description'),
    exportName: xmlValue(block, 'ExportName'),
  }
}

function parseStack(block: string): JsonObject {
  return {
    stackId: xmlValue(block, 'StackId'),
    stackName: xmlValue(block, 'StackName'),
    description: xmlValue(block, 'Description'),
    creationTime: xmlValue(block, 'CreationTime'),
    deletionTime: xmlValue(block, 'DeletionTime'),
    lastUpdatedTime: xmlValue(block, 'LastUpdatedTime'),
    stackStatus: xmlValue(block, 'StackStatus'),
    stackStatusReason: xmlValue(block, 'StackStatusReason'),
    driftInformation: xmlValue(block, 'DriftInformation') ? parseAwsXml(xmlValue(block, 'DriftInformation') ?? '') : undefined,
    outputs: containerMembers(block, 'Outputs').map(parseOutput),
  }
}

function parseStackSummary(block: string): JsonObject {
  return {
    stackId: xmlValue(block, 'StackId'),
    stackName: xmlValue(block, 'StackName'),
    templateDescription: xmlValue(block, 'TemplateDescription'),
    creationTime: xmlValue(block, 'CreationTime'),
    deletionTime: xmlValue(block, 'DeletionTime'),
    lastUpdatedTime: xmlValue(block, 'LastUpdatedTime'),
    stackStatus: xmlValue(block, 'StackStatus'),
    stackStatusReason: xmlValue(block, 'StackStatusReason'),
    driftInformation: xmlValue(block, 'DriftInformation') ? parseAwsXml(xmlValue(block, 'DriftInformation') ?? '') : undefined,
  }
}

function parseStackResource(block: string): JsonObject {
  return {
    logicalResourceId: xmlValue(block, 'LogicalResourceId'),
    physicalResourceId: xmlValue(block, 'PhysicalResourceId'),
    resourceType: xmlValue(block, 'ResourceType'),
    lastUpdatedTimestamp: xmlValue(block, 'LastUpdatedTimestamp'),
    resourceStatus: xmlValue(block, 'ResourceStatus'),
    resourceStatusReason: xmlValue(block, 'ResourceStatusReason'),
    driftInformation: xmlValue(block, 'DriftInformation') ? parseAwsXml(xmlValue(block, 'DriftInformation') ?? '') : undefined,
  }
}

function parseStackEvent(block: string): JsonObject {
  return {
    eventId: xmlValue(block, 'EventId'),
    stackId: xmlValue(block, 'StackId'),
    stackName: xmlValue(block, 'StackName'),
    logicalResourceId: xmlValue(block, 'LogicalResourceId'),
    physicalResourceId: xmlValue(block, 'PhysicalResourceId'),
    resourceType: xmlValue(block, 'ResourceType'),
    timestamp: xmlValue(block, 'Timestamp'),
    resourceStatus: xmlValue(block, 'ResourceStatus'),
    resourceStatusReason: xmlValue(block, 'ResourceStatusReason'),
    clientRequestToken: xmlValue(block, 'ClientRequestToken'),
  }
}

function parseListStacks(xml: string): JsonObject {
  const result = xmlValue(xml, 'ListStacksResult') ?? xml
  return {
    stacks: containerMembers(result, 'StackSummaries').map(parseStackSummary),
    nextToken: xmlValue(result, 'NextToken'),
    requestId: requestId(xml),
  }
}

function parseDescribeStacks(xml: string): JsonObject {
  const result = xmlValue(xml, 'DescribeStacksResult') ?? xml
  return {
    stacks: containerMembers(result, 'Stacks').map(parseStack),
    nextToken: xmlValue(result, 'NextToken'),
    requestId: requestId(xml),
  }
}

function parseListStackResources(xml: string): JsonObject {
  const result = xmlValue(xml, 'ListStackResourcesResult') ?? xml
  return {
    resources: containerMembers(result, 'StackResourceSummaries').map(parseStackResource),
    nextToken: xmlValue(result, 'NextToken'),
    requestId: requestId(xml),
  }
}

function parseDescribeStackEvents(xml: string): JsonObject {
  const result = xmlValue(xml, 'DescribeStackEventsResult') ?? xml
  return {
    events: containerMembers(result, 'StackEvents').map(parseStackEvent),
    nextToken: xmlValue(result, 'NextToken'),
    requestId: requestId(xml),
  }
}

function addStringList(params: Record<string, string | number | boolean | undefined>, prefix: string, values: string[] | undefined): void {
  values?.forEach((value, index) => {
    params[`${prefix}.member.${index + 1}`] = value
  })
}

function addParameters(params: Record<string, string | number | boolean | undefined>, value: unknown): void {
  if (!hasValue(value)) return
  const items: JsonObject[] = Array.isArray(value)
    ? value as JsonObject[]
    : Object.entries(optionalJsonObject(value, 'Parameters JSON') ?? {}).map(([key, parameterValue]) => ({
      ParameterKey: key,
      ParameterValue: String(parameterValue),
    }))
  items.forEach((item, index) => {
    const prefix = `Parameters.member.${index + 1}`
    for (const [key, itemValue] of Object.entries(item)) {
      if (hasValue(itemValue)) params[`${prefix}.${key}`] = String(itemValue)
    }
  })
}

function addTags(params: Record<string, string | number | boolean | undefined>, value: unknown): void {
  const parsed = optionalJsonObject(value, 'Tags JSON')
  if (!parsed) return
  Object.entries(parsed).forEach(([key, tagValue], index) => {
    params[`Tags.member.${index + 1}.Key`] = key
    params[`Tags.member.${index + 1}.Value`] = String(tagValue)
  })
}

function assertOneTemplateSource(templateBody?: string, templateUrl?: string): void {
  const sources = [templateBody, templateUrl].filter(hasValue)
  if (sources.length !== 1) throw new Error('Provide exactly one of Template Body or Template URL.')
}

function genericParsedResponse(xml: string): JsonObject {
  return { parsed: parseAwsXml(xml), requestId: requestId(xml) }
}

const listStacksAction = createAction({
  name: 'list_stacks',
  displayName: 'List Stacks',
  description: 'List CloudFormation stack summaries with optional status filters.',
  requireAuth: true,
  props: {
    stackStatusFilter: Property.LongText({ displayName: 'Stack Status Filter', description: 'Optional comma- or newline-separated statuses such as CREATE_COMPLETE,UPDATE_COMPLETE.', required: false }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { stackStatusFilter?: string; nextToken?: string }
    const params: Record<string, string | number | boolean | undefined> = { NextToken: props.nextToken }
    addStringList(params, 'StackStatusFilter', csvList(props.stackStatusFilter))
    return parseListStacks(await cloudformation(auth, 'ListStacks', params))
  },
})

const describeStacksAction = createAction({
  name: 'describe_stacks',
  displayName: 'Describe Stacks',
  description: 'Describe all stacks or one stack by name or ID.',
  requireAuth: true,
  props: {
    stackName: Property.ShortText({ displayName: 'Stack Name or ID', required: false }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { stackName?: string; nextToken?: string }
    return parseDescribeStacks(await cloudformation(auth, 'DescribeStacks', {
      StackName: props.stackName,
      NextToken: props.nextToken,
    }))
  },
})

const listStackResourcesAction = createAction({
  name: 'list_stack_resources',
  displayName: 'List Stack Resources',
  description: 'List resources for one CloudFormation stack.',
  requireAuth: true,
  props: {
    stackName: Property.ShortText({ displayName: 'Stack Name or ID', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { stackName: string; nextToken?: string }
    return parseListStackResources(await cloudformation(auth, 'ListStackResources', {
      StackName: props.stackName,
      NextToken: props.nextToken,
    }))
  },
})

const describeStackEventsAction = createAction({
  name: 'describe_stack_events',
  displayName: 'Describe Stack Events',
  description: 'List CloudFormation stack events for one stack, newest first.',
  requireAuth: true,
  props: {
    stackName: Property.ShortText({ displayName: 'Stack Name or ID', required: true }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { stackName: string; nextToken?: string }
    return parseDescribeStackEvents(await cloudformation(auth, 'DescribeStackEvents', {
      StackName: props.stackName,
      NextToken: props.nextToken,
    }))
  },
})

const getTemplateAction = createAction({
  name: 'get_template',
  displayName: 'Get Template',
  description: 'Get the original or processed CloudFormation template body for one stack or change set.',
  requireAuth: true,
  props: {
    stackName: Property.ShortText({ displayName: 'Stack Name or ID', required: false }),
    changeSetName: Property.ShortText({ displayName: 'Change Set Name or ARN', required: false }),
    templateStage: Property.StaticDropdown({
      displayName: 'Template Stage',
      required: false,
      defaultValue: 'Original',
      options: {
        disabled: false,
        options: [
          { label: 'Original', value: 'Original' },
          { label: 'Processed', value: 'Processed' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { stackName?: string; changeSetName?: string; templateStage?: string }
    if (!props.stackName && !props.changeSetName) throw new Error('Provide Stack Name or Change Set Name.')
    const xml = await cloudformation(auth, 'GetTemplate', {
      StackName: props.stackName,
      ChangeSetName: props.changeSetName,
      TemplateStage: props.templateStage ?? 'Original',
    })
    return {
      templateBody: xmlValue(xml, 'TemplateBody'),
      stagesAvailable: containerMembers(xml, 'StagesAvailable'),
      requestId: requestId(xml),
    }
  },
})

const validateTemplateAction = createAction({
  name: 'validate_template',
  displayName: 'Validate Template',
  description: 'Validate a CloudFormation template body or URL without creating resources.',
  requireAuth: true,
  props: {
    templateBody: Property.LongText({ displayName: 'Template Body', required: false }),
    templateUrl: Property.ShortText({ displayName: 'Template URL', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { templateBody?: string; templateUrl?: string }
    assertOneTemplateSource(props.templateBody, props.templateUrl)
    return genericParsedResponse(await cloudformation(auth, 'ValidateTemplate', {
      TemplateBody: props.templateBody,
      TemplateURL: props.templateUrl,
    }))
  },
})

const createChangeSetAction = createAction({
  name: 'create_change_set',
  displayName: 'Create Change Set',
  description: 'Create a CloudFormation change set for later inspection and execution.',
  requireAuth: true,
  props: {
    stackName: Property.ShortText({ displayName: 'Stack Name', required: true }),
    changeSetName: Property.ShortText({ displayName: 'Change Set Name', required: true }),
    changeSetType: Property.StaticDropdown({
      displayName: 'Change Set Type',
      required: true,
      defaultValue: 'UPDATE',
      options: {
        disabled: false,
        options: [
          { label: 'Create', value: 'CREATE' },
          { label: 'Update', value: 'UPDATE' },
          { label: 'Import', value: 'IMPORT' },
        ],
      },
    }),
    templateBody: Property.LongText({ displayName: 'Template Body', required: false }),
    templateUrl: Property.ShortText({ displayName: 'Template URL', required: false }),
    parametersJson: Property.Json({ displayName: 'Parameters JSON', description: 'Object of parameter key/value pairs or official Parameter array.', required: false }),
    capabilities: Property.LongText({ displayName: 'Capabilities', description: 'Comma- or newline-separated values such as CAPABILITY_IAM,CAPABILITY_NAMED_IAM,CAPABILITY_AUTO_EXPAND.', required: false }),
    tagsJson: Property.Json({ displayName: 'Tags JSON', description: 'Optional object such as {"env":"prod"}.', required: false }),
    roleArn: Property.ShortText({ displayName: 'Role ARN', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    clientToken: Property.ShortText({ displayName: 'Client Token', required: false }),
    includeNestedStacks: Property.Checkbox({ displayName: 'Include Nested Stacks', required: false, defaultValue: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      stackName: string
      changeSetName: string
      changeSetType: string
      templateBody?: string
      templateUrl?: string
      parametersJson?: unknown
      capabilities?: string
      tagsJson?: JsonObject
      roleArn?: string
      description?: string
      clientToken?: string
      includeNestedStacks?: boolean
    }
    assertOneTemplateSource(props.templateBody, props.templateUrl)
    const params: Record<string, string | number | boolean | undefined> = {
      StackName: props.stackName,
      ChangeSetName: props.changeSetName,
      ChangeSetType: props.changeSetType,
      TemplateBody: props.templateBody,
      TemplateURL: props.templateUrl,
      RoleARN: props.roleArn,
      Description: props.description,
      ClientToken: props.clientToken,
      IncludeNestedStacks: props.includeNestedStacks === true ? true : undefined,
    }
    addParameters(params, props.parametersJson)
    addStringList(params, 'Capabilities', csvList(props.capabilities))
    addTags(params, props.tagsJson)
    return genericParsedResponse(await cloudformation(auth, 'CreateChangeSet', params))
  },
})

const describeChangeSetAction = createAction({
  name: 'describe_change_set',
  displayName: 'Describe Change Set',
  description: 'Inspect a CloudFormation change set before execution.',
  requireAuth: true,
  props: {
    changeSetName: Property.ShortText({ displayName: 'Change Set Name or ARN', required: true }),
    stackName: Property.ShortText({ displayName: 'Stack Name or ID', required: false }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { changeSetName: string; stackName?: string; nextToken?: string }
    return genericParsedResponse(await cloudformation(auth, 'DescribeChangeSet', {
      ChangeSetName: props.changeSetName,
      StackName: props.stackName,
      NextToken: props.nextToken,
    }))
  },
})

const executeChangeSetAction = createAction({
  name: 'execute_change_set',
  displayName: 'Execute Change Set',
  description: 'Execute a CloudFormation change set. Requires exact confirmation.',
  requireAuth: true,
  props: {
    changeSetName: Property.ShortText({ displayName: 'Change Set Name or ARN', required: true }),
    stackName: Property.ShortText({ displayName: 'Stack Name or ID', required: false }),
    clientRequestToken: Property.ShortText({ displayName: 'Client Request Token', required: false }),
    disableRollback: Property.Checkbox({ displayName: 'Disable Rollback', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_EXECUTE_CHANGE_SET} to execute this change set.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      changeSetName: string
      stackName?: string
      clientRequestToken?: string
      disableRollback?: boolean
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_EXECUTE_CHANGE_SET) throw new Error(`Type ${CONFIRM_EXECUTE_CHANGE_SET} to execute this change set.`)
    return genericParsedResponse(await cloudformation(auth, 'ExecuteChangeSet', {
      ChangeSetName: props.changeSetName,
      StackName: props.stackName,
      ClientRequestToken: props.clientRequestToken,
      DisableRollback: props.disableRollback === true ? true : undefined,
    }))
  },
})

const deleteStackAction = createAction({
  name: 'delete_stack',
  displayName: 'Delete Stack',
  description: 'Delete one exact CloudFormation stack. Requires exact confirmation.',
  requireAuth: true,
  props: {
    stackName: Property.ShortText({ displayName: 'Stack Name or ID', required: true }),
    retainResources: Property.LongText({ displayName: 'Retain Resources', description: 'Optional comma- or newline-separated logical resource IDs to retain.', required: false }),
    clientRequestToken: Property.ShortText({ displayName: 'Client Request Token', required: false }),
    roleArn: Property.ShortText({ displayName: 'Role ARN', required: false }),
    deletionMode: Property.StaticDropdown({
      displayName: 'Deletion Mode',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Default', value: '' },
          { label: 'Force delete stack', value: 'FORCE_DELETE_STACK' },
        ],
      },
    }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_STACK} to delete this stack.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      stackName: string
      retainResources?: string
      clientRequestToken?: string
      roleArn?: string
      deletionMode?: string
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_DELETE_STACK) throw new Error(`Type ${CONFIRM_DELETE_STACK} to delete this stack.`)
    const params: Record<string, string | number | boolean | undefined> = {
      StackName: props.stackName,
      ClientRequestToken: props.clientRequestToken,
      RoleARN: props.roleArn,
      DeletionMode: props.deletionMode || undefined,
    }
    addStringList(params, 'RetainResources', csvList(props.retainResources))
    return genericParsedResponse(await cloudformation(auth, 'DeleteStack', params))
  },
})

export const awsCloudformation = createPiece({
  displayName: 'AWS CloudFormation',
  description: 'Inspect CloudFormation stacks and manage change sets with explicit execution safety.',
  logoUrl: 'https://aws.amazon.com/cloudformation/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for CloudFormation API version ${API_VERSION}. Use least-privilege permissions and change sets before executing infrastructure changes.`),
  actions: [
    listStacksAction,
    describeStacksAction,
    listStackResourcesAction,
    describeStackEventsAction,
    getTemplateAction,
    validateTemplateAction,
    createChangeSetAction,
    describeChangeSetAction,
    executeChangeSetAction,
    deleteStackAction,
  ],
  triggers: [],
})
