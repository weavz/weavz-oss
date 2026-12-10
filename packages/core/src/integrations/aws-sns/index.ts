import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type AwsAuthProps,
  type JsonObject,
  awsCredentialsAuth,
  awsQueryRequest,
  clampInt,
  getAwsAuth,
  hasValue,
  optionalJsonObject,
  xmlBlocks,
  xmlValue,
} from '../aws-common'

const API_VERSION = '2010-03-31'
const CONFIRM_DELETE_TOPIC = 'DELETE_TOPIC'
const CONFIRM_UNSUBSCRIBE = 'UNSUBSCRIBE'

function requestId(xml: string): string | undefined {
  return xmlValue(xml, 'RequestId')
}

function parseTopicList(xml: string): JsonObject {
  return {
    topics: xmlBlocks(xml, 'member')
      .map(block => xmlValue(block, 'TopicArn'))
      .filter(Boolean)
      .map(topicArn => ({ topicArn })),
    nextToken: xmlValue(xml, 'NextToken'),
    requestId: requestId(xml),
  }
}

function parseAttributes(xml: string): JsonObject {
  const attributes: JsonObject = {}
  for (const entry of xmlBlocks(xml, 'entry')) {
    const key = xmlValue(entry, 'key')
    if (key) attributes[key] = xmlValue(entry, 'value') ?? ''
  }
  return { attributes, requestId: requestId(xml) }
}

function parseSubscriptions(xml: string): JsonObject {
  return {
    subscriptions: xmlBlocks(xml, 'member')
      .map(block => ({
        subscriptionArn: xmlValue(block, 'SubscriptionArn'),
        owner: xmlValue(block, 'Owner'),
        protocol: xmlValue(block, 'Protocol'),
        endpoint: xmlValue(block, 'Endpoint'),
        topicArn: xmlValue(block, 'TopicArn'),
      }))
      .filter(subscription => subscription.subscriptionArn || subscription.endpoint),
    nextToken: xmlValue(xml, 'NextToken'),
    requestId: requestId(xml),
  }
}

function addAttributes(params: Record<string, string | number | boolean | undefined>, attributes: unknown): void {
  const parsed = optionalJsonObject(attributes, 'Attributes JSON')
  if (!parsed) return
  let index = 1
  for (const [key, value] of Object.entries(parsed)) {
    params[`Attributes.entry.${index}.key`] = key
    params[`Attributes.entry.${index}.value`] = String(value)
    index += 1
  }
}

function addTags(params: Record<string, string | number | boolean | undefined>, tags: unknown): void {
  const parsed = optionalJsonObject(tags, 'Tags JSON')
  if (!parsed) return
  let index = 1
  for (const [key, value] of Object.entries(parsed)) {
    params[`Tags.member.${index}.Key`] = key
    params[`Tags.member.${index}.Value`] = String(value)
    index += 1
  }
}

function addMessageAttributes(params: Record<string, string | number | boolean | undefined>, attributes: unknown): void {
  const parsed = optionalJsonObject(attributes, 'Message Attributes JSON')
  if (!parsed) return
  let index = 1
  for (const [key, rawValue] of Object.entries(parsed)) {
    const value = rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
      ? rawValue as JsonObject
      : { DataType: 'String', StringValue: String(rawValue) }
    params[`MessageAttributes.entry.${index}.Name`] = key
    params[`MessageAttributes.entry.${index}.Value.DataType`] = String(value.DataType ?? 'String')
    if (hasValue(value.StringValue)) params[`MessageAttributes.entry.${index}.Value.StringValue`] = String(value.StringValue)
    if (hasValue(value.BinaryValue)) {
      throw new Error('Binary SNS message attributes are not supported in this Workers-compatible first pass.')
    }
    index += 1
  }
}

async function sns(auth: AwsAuthProps, action: string, params: Record<string, string | number | boolean | undefined>): Promise<string> {
  return awsQueryRequest(auth, 'sns', API_VERSION, { Action: action, ...params })
}

const listTopicsAction = createAction({
  name: 'list_topics',
  displayName: 'List Topics',
  description: 'List SNS topics with an explicit page size.',
  requireAuth: true,
  props: {
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100 topics per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { nextToken?: string; maxResults?: number }
    return parseTopicList(await sns(auth, 'ListTopics', {
      NextToken: props.nextToken,
      MaxResults: clampInt(props.maxResults, 50, 1, 100),
    }))
  },
})

const getTopicAttributesAction = createAction({
  name: 'get_topic_attributes',
  displayName: 'Get Topic Attributes',
  description: 'Return attributes for one SNS topic ARN.',
  requireAuth: true,
  props: {
    topicArn: Property.ShortText({ displayName: 'Topic ARN', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const { topicArn } = context.propsValue as unknown as { topicArn: string }
    return parseAttributes(await sns(auth, 'GetTopicAttributes', { TopicArn: topicArn }))
  },
})

const createTopicAction = createAction({
  name: 'create_topic',
  displayName: 'Create Topic',
  description: 'Create an SNS topic or return the existing topic ARN for the same name.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Topic Name', required: true }),
    attributesJson: Property.Json({ displayName: 'Attributes JSON', description: 'Optional SNS topic attributes object.', required: false }),
    tagsJson: Property.Json({ displayName: 'Tags JSON', description: 'Optional tags object such as {"env":"prod"}.', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { name: string; attributesJson?: JsonObject; tagsJson?: JsonObject }
    const params: Record<string, string | number | boolean | undefined> = { Name: props.name }
    addAttributes(params, props.attributesJson)
    addTags(params, props.tagsJson)
    const xml = await sns(auth, 'CreateTopic', params)
    return { topicArn: xmlValue(xml, 'TopicArn'), requestId: requestId(xml) }
  },
})

const publishMessageAction = createAction({
  name: 'publish_message',
  displayName: 'Publish Message',
  description: 'Publish a message to one topic, target ARN, or phone number.',
  requireAuth: true,
  props: {
    topicArn: Property.ShortText({ displayName: 'Topic ARN', required: false }),
    targetArn: Property.ShortText({ displayName: 'Target ARN', required: false }),
    phoneNumber: Property.ShortText({ displayName: 'Phone Number', required: false }),
    message: Property.LongText({ displayName: 'Message', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', description: 'Optional subject for email-capable subscriptions.', required: false }),
    messageStructure: Property.StaticDropdown({
      displayName: 'Message Structure',
      required: false,
      options: { disabled: false, options: [{ label: 'Plain Text', value: '' }, { label: 'JSON', value: 'json' }] },
    }),
    messageAttributesJson: Property.Json({ displayName: 'Message Attributes JSON', description: 'Optional object of SNS message attributes.', required: false }),
    messageGroupId: Property.ShortText({ displayName: 'Message Group ID', description: 'Required for FIFO topics.', required: false }),
    messageDeduplicationId: Property.ShortText({ displayName: 'Message Deduplication ID', description: 'Optional for FIFO topics with content-based deduplication.', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      topicArn?: string
      targetArn?: string
      phoneNumber?: string
      message: string
      subject?: string
      messageStructure?: string
      messageAttributesJson?: JsonObject
      messageGroupId?: string
      messageDeduplicationId?: string
    }
    const destinations = [props.topicArn, props.targetArn, props.phoneNumber].filter(hasValue)
    if (destinations.length !== 1) throw new Error('Provide exactly one of Topic ARN, Target ARN, or Phone Number.')
    const params: Record<string, string | number | boolean | undefined> = {
      TopicArn: props.topicArn,
      TargetArn: props.targetArn,
      PhoneNumber: props.phoneNumber,
      Message: props.message,
      Subject: props.subject,
      MessageStructure: props.messageStructure || undefined,
      MessageGroupId: props.messageGroupId,
      MessageDeduplicationId: props.messageDeduplicationId,
    }
    addMessageAttributes(params, props.messageAttributesJson)
    const xml = await sns(auth, 'Publish', params)
    return {
      messageId: xmlValue(xml, 'MessageId'),
      sequenceNumber: xmlValue(xml, 'SequenceNumber'),
      requestId: requestId(xml),
    }
  },
})

const listSubscriptionsAction = createAction({
  name: 'list_subscriptions',
  displayName: 'List Subscriptions',
  description: 'List SNS subscriptions globally or for one topic ARN.',
  requireAuth: true,
  props: {
    topicArn: Property.ShortText({ displayName: 'Topic ARN', description: 'When set, uses ListSubscriptionsByTopic.', required: false }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { topicArn?: string; nextToken?: string }
    if (props.topicArn) {
      return parseSubscriptions(await sns(auth, 'ListSubscriptionsByTopic', { TopicArn: props.topicArn, NextToken: props.nextToken }))
    }
    return parseSubscriptions(await sns(auth, 'ListSubscriptions', { NextToken: props.nextToken }))
  },
})

const subscribeAction = createAction({
  name: 'subscribe',
  displayName: 'Subscribe Endpoint',
  description: 'Subscribe one endpoint to an SNS topic. Email and HTTP/S endpoints still require provider confirmation.',
  requireAuth: true,
  props: {
    topicArn: Property.ShortText({ displayName: 'Topic ARN', required: true }),
    protocol: Property.StaticDropdown({
      displayName: 'Protocol',
      required: true,
      options: {
        disabled: false,
        options: [
          { label: 'Email', value: 'email' },
          { label: 'Email JSON', value: 'email-json' },
          { label: 'HTTP', value: 'http' },
          { label: 'HTTPS', value: 'https' },
          { label: 'Lambda', value: 'lambda' },
          { label: 'SQS', value: 'sqs' },
          { label: 'SMS', value: 'sms' },
          { label: 'Application', value: 'application' },
          { label: 'Firehose', value: 'firehose' },
        ],
      },
    }),
    endpoint: Property.ShortText({ displayName: 'Endpoint', required: true }),
    attributesJson: Property.Json({ displayName: 'Attributes JSON', required: false }),
    returnSubscriptionArn: Property.Checkbox({ displayName: 'Return Subscription ARN', required: false, defaultValue: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      topicArn: string
      protocol: string
      endpoint: string
      attributesJson?: JsonObject
      returnSubscriptionArn?: boolean
    }
    const params: Record<string, string | number | boolean | undefined> = {
      TopicArn: props.topicArn,
      Protocol: props.protocol,
      Endpoint: props.endpoint,
      ReturnSubscriptionArn: props.returnSubscriptionArn !== false,
    }
    addAttributes(params, props.attributesJson)
    const xml = await sns(auth, 'Subscribe', params)
    return { subscriptionArn: xmlValue(xml, 'SubscriptionArn'), requestId: requestId(xml) }
  },
})

const unsubscribeAction = createAction({
  name: 'unsubscribe',
  displayName: 'Unsubscribe',
  description: 'Unsubscribe one exact SNS subscription ARN. Requires exact confirmation.',
  requireAuth: true,
  props: {
    subscriptionArn: Property.ShortText({ displayName: 'Subscription ARN', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_UNSUBSCRIBE} to unsubscribe this endpoint.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { subscriptionArn: string; confirmation: string }
    if (props.confirmation !== CONFIRM_UNSUBSCRIBE) throw new Error(`Type ${CONFIRM_UNSUBSCRIBE} to unsubscribe this endpoint.`)
    return { requestId: requestId(await sns(auth, 'Unsubscribe', { SubscriptionArn: props.subscriptionArn })), subscriptionArn: props.subscriptionArn }
  },
})

const deleteTopicAction = createAction({
  name: 'delete_topic',
  displayName: 'Delete Topic',
  description: 'Delete one exact SNS topic ARN. Requires exact confirmation.',
  requireAuth: true,
  props: {
    topicArn: Property.ShortText({ displayName: 'Topic ARN', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_TOPIC} to delete this topic.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { topicArn: string; confirmation: string }
    if (props.confirmation !== CONFIRM_DELETE_TOPIC) throw new Error(`Type ${CONFIRM_DELETE_TOPIC} to delete this topic.`)
    return { requestId: requestId(await sns(auth, 'DeleteTopic', { TopicArn: props.topicArn })), topicArn: props.topicArn }
  },
})

export const awsSns = createPiece({
  displayName: 'AWS SNS',
  description: 'Publish, list, inspect, and manage Amazon Simple Notification Service topics and subscriptions.',
  logoUrl: 'https://aws.amazon.com/sns/',
  authors: [],
  categories: [PieceCategory.COMMUNICATION, PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for SNS API version ${API_VERSION}. Use least-privilege IAM permissions for the actions you enable.`),
  actions: [
    listTopicsAction,
    getTopicAttributesAction,
    createTopicAction,
    publishMessageAction,
    listSubscriptionsAction,
    subscribeAction,
    unsubscribeAction,
    deleteTopicAction,
  ],
  triggers: [],
})
