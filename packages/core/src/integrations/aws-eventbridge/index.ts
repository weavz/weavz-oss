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
  csvList,
  getAwsAuth,
  hasValue,
  optionalJsonObject,
  requiredJsonArray,
} from '../aws-common'

const API_VERSION = '2015-10-07'
const TARGET_PREFIX = 'AWSEvents'
const CONFIRM_DELETE_RULE = 'DELETE_RULE'
const CONFIRM_REMOVE_TARGETS = 'REMOVE_TARGETS'

async function eventbridge(auth: AwsAuthProps, action: string, body: JsonObject): Promise<JsonObject> {
  return awsJsonRequest<JsonObject>(auth, {
    service: 'events',
    target: `${TARGET_PREFIX}.${action}`,
    body,
  })
}

function tags(value: unknown): Array<{ Key: string; Value: string }> | undefined {
  const parsed = optionalJsonObject(value, 'Tags JSON')
  if (!parsed) return undefined
  return Object.entries(parsed).map(([Key, tagValue]) => ({ Key, Value: String(tagValue) }))
}

function eventPattern(value: unknown): string | undefined {
  const parsed = optionalJsonObject(value, 'Event Pattern JSON')
  return parsed ? JSON.stringify(parsed) : undefined
}

function eventEntries(value: unknown): JsonObject[] {
  const entries = requiredJsonArray(value, 'Entries JSON')
  if (entries.length > 10) throw new Error('EventBridge PutEvents accepts at most 10 entries per call.')
  return entries.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Entries JSON item ${index + 1} must be an object.`)
    const item = entry as JsonObject
    const detail = item.Detail ?? item.detail
    const detailType = item.DetailType ?? item.detailType
    const source = item.Source ?? item.source
    if (!hasValue(detailType) || !hasValue(source)) throw new Error(`Entries JSON item ${index + 1} requires Source/source and DetailType/detailType.`)
    return compact({
      Detail: typeof detail === 'string' ? detail : JSON.stringify(detail ?? {}),
      DetailType: String(detailType),
      Source: String(source),
      EventBusName: item.EventBusName ?? item.eventBusName,
      Resources: item.Resources ?? item.resources,
      Time: item.Time ?? item.time,
      TraceHeader: item.TraceHeader ?? item.traceHeader,
    })
  })
}

function targetEntries(value: unknown): JsonObject[] {
  const targets = requiredJsonArray(value, 'Targets JSON')
  if (targets.length > 10) throw new Error('EventBridge PutTargets accepts at most 10 targets per call.')
  return targets.map((target, index) => {
    if (!target || typeof target !== 'object' || Array.isArray(target)) throw new Error(`Targets JSON item ${index + 1} must be an object.`)
    const item = target as JsonObject
    if (!hasValue(item.Id) && !hasValue(item.id)) throw new Error(`Targets JSON item ${index + 1} requires Id.`)
    if (!hasValue(item.Arn) && !hasValue(item.arn)) throw new Error(`Targets JSON item ${index + 1} requires Arn.`)
    const normalized = { ...item }
    delete normalized.id
    delete normalized.arn
    return {
      ...normalized,
      Id: item.Id ?? item.id,
      Arn: item.Arn ?? item.arn,
    }
  })
}

const listEventBusesAction = createAction({
  name: 'list_event_buses',
  displayName: 'List Event Buses',
  description: 'List EventBridge event buses with an explicit page size.',
  requireAuth: true,
  props: {
    namePrefix: Property.ShortText({ displayName: 'Name Prefix', required: false }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 event buses per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { namePrefix?: string; nextToken?: string; limit?: number }
    return eventbridge(auth, 'ListEventBuses', compact({
      NamePrefix: props.namePrefix,
      NextToken: props.nextToken,
      Limit: clampInt(props.limit, 50, 1, 100),
    }))
  },
})

const listRulesAction = createAction({
  name: 'list_rules',
  displayName: 'List Rules',
  description: 'List EventBridge rules on the default or selected event bus.',
  requireAuth: true,
  props: {
    eventBusName: Property.ShortText({ displayName: 'Event Bus Name', required: false }),
    namePrefix: Property.ShortText({ displayName: 'Name Prefix', required: false }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 rules per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { eventBusName?: string; namePrefix?: string; nextToken?: string; limit?: number }
    return eventbridge(auth, 'ListRules', compact({
      EventBusName: props.eventBusName,
      NamePrefix: props.namePrefix,
      NextToken: props.nextToken,
      Limit: clampInt(props.limit, 50, 1, 100),
    }))
  },
})

const describeRuleAction = createAction({
  name: 'describe_rule',
  displayName: 'Describe Rule',
  description: 'Get one EventBridge rule by exact name.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Rule Name', required: true }),
    eventBusName: Property.ShortText({ displayName: 'Event Bus Name', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { name: string; eventBusName?: string }
    return eventbridge(auth, 'DescribeRule', compact({ Name: props.name, EventBusName: props.eventBusName }))
  },
})

const putRuleAction = createAction({
  name: 'put_rule',
  displayName: 'Put Rule',
  description: 'Create or update one EventBridge rule by exact name.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Rule Name', required: true }),
    eventBusName: Property.ShortText({ displayName: 'Event Bus Name', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    eventPatternJson: Property.Json({ displayName: 'Event Pattern JSON', required: false }),
    scheduleExpression: Property.ShortText({ displayName: 'Schedule Expression', description: 'For example rate(5 minutes) or cron(...).', required: false }),
    state: Property.StaticDropdown({
      displayName: 'State',
      required: false,
      defaultValue: 'ENABLED',
      options: {
        disabled: false,
        options: [
          { label: 'Enabled', value: 'ENABLED' },
          { label: 'Disabled', value: 'DISABLED' },
          { label: 'Enabled With CloudTrail Management Events', value: 'ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS' },
        ],
      },
    }),
    roleArn: Property.ShortText({ displayName: 'Role ARN', required: false }),
    tagsJson: Property.Json({ displayName: 'Tags JSON', description: 'Optional tags object used when creating a rule.', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      name: string
      eventBusName?: string
      description?: string
      eventPatternJson?: JsonObject
      scheduleExpression?: string
      state?: string
      roleArn?: string
      tagsJson?: JsonObject
    }
    return eventbridge(auth, 'PutRule', compact({
      Name: props.name,
      EventBusName: props.eventBusName,
      Description: props.description,
      EventPattern: eventPattern(props.eventPatternJson),
      ScheduleExpression: props.scheduleExpression,
      State: props.state ?? 'ENABLED',
      RoleArn: props.roleArn,
      Tags: tags(props.tagsJson),
    }))
  },
})

const listTargetsByRuleAction = createAction({
  name: 'list_targets_by_rule',
  displayName: 'List Targets By Rule',
  description: 'List targets attached to one EventBridge rule.',
  requireAuth: true,
  props: {
    rule: Property.ShortText({ displayName: 'Rule Name', required: true }),
    eventBusName: Property.ShortText({ displayName: 'Event Bus Name', required: false }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 targets per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { rule: string; eventBusName?: string; nextToken?: string; limit?: number }
    return eventbridge(auth, 'ListTargetsByRule', compact({
      Rule: props.rule,
      EventBusName: props.eventBusName,
      NextToken: props.nextToken,
      Limit: clampInt(props.limit, 50, 1, 100),
    }))
  },
})

const putTargetsAction = createAction({
  name: 'put_targets',
  displayName: 'Put Targets',
  description: 'Add or update up to 10 targets for one EventBridge rule.',
  requireAuth: true,
  props: {
    rule: Property.ShortText({ displayName: 'Rule Name', required: true }),
    targetsJson: Property.Json({ displayName: 'Targets JSON', description: 'Array of official EventBridge target objects. Maximum 10.', required: true }),
    eventBusName: Property.ShortText({ displayName: 'Event Bus Name', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { rule: string; targetsJson: unknown[]; eventBusName?: string }
    return eventbridge(auth, 'PutTargets', compact({
      Rule: props.rule,
      EventBusName: props.eventBusName,
      Targets: targetEntries(props.targetsJson),
    }))
  },
})

const putEventsAction = createAction({
  name: 'put_events',
  displayName: 'Put Events',
  description: 'Send up to 10 custom events to EventBridge.',
  requireAuth: true,
  props: {
    entriesJson: Property.Json({ displayName: 'Entries JSON', description: 'Array of events with source, detailType, and detail. Maximum 10.', required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const { entriesJson } = context.propsValue as unknown as { entriesJson: unknown[] }
    return eventbridge(auth, 'PutEvents', { Entries: eventEntries(entriesJson) })
  },
})

const removeTargetsAction = createAction({
  name: 'remove_targets',
  displayName: 'Remove Targets',
  description: 'Remove exact target IDs from one EventBridge rule. Requires exact confirmation.',
  requireAuth: true,
  props: {
    rule: Property.ShortText({ displayName: 'Rule Name', required: true }),
    targetIds: Property.LongText({ displayName: 'Target IDs', description: 'Comma- or newline-separated target IDs. Maximum 10.', required: true }),
    eventBusName: Property.ShortText({ displayName: 'Event Bus Name', required: false }),
    force: Property.Checkbox({ displayName: 'Force', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_REMOVE_TARGETS} to remove these targets.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { rule: string; targetIds: string; eventBusName?: string; force?: boolean; confirmation: string }
    if (props.confirmation !== CONFIRM_REMOVE_TARGETS) throw new Error(`Type ${CONFIRM_REMOVE_TARGETS} to remove these targets.`)
    const ids = csvList(props.targetIds) ?? []
    if (ids.length === 0) throw new Error('Provide at least one target ID.')
    if (ids.length > 10) throw new Error('EventBridge RemoveTargets accepts at most 10 target IDs per call.')
    return eventbridge(auth, 'RemoveTargets', compact({
      Rule: props.rule,
      EventBusName: props.eventBusName,
      Ids: ids,
      Force: props.force === true ? true : undefined,
    }))
  },
})

const deleteRuleAction = createAction({
  name: 'delete_rule',
  displayName: 'Delete Rule',
  description: 'Delete one exact EventBridge rule. Requires exact confirmation.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Rule Name', required: true }),
    eventBusName: Property.ShortText({ displayName: 'Event Bus Name', required: false }),
    force: Property.Checkbox({ displayName: 'Force', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_RULE} to delete this rule.`, required: true }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { name: string; eventBusName?: string; force?: boolean; confirmation: string }
    if (props.confirmation !== CONFIRM_DELETE_RULE) throw new Error(`Type ${CONFIRM_DELETE_RULE} to delete this rule.`)
    return eventbridge(auth, 'DeleteRule', compact({
      Name: props.name,
      EventBusName: props.eventBusName,
      Force: props.force === true ? true : undefined,
    }))
  },
})

export const awsEventbridge = createPiece({
  displayName: 'AWS EventBridge',
  description: 'List event buses and rules, manage rule targets, and publish custom EventBridge events.',
  logoUrl: 'https://aws.amazon.com/eventbridge/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for EventBridge API version ${API_VERSION}. Use least-privilege IAM permissions for the actions you enable.`),
  actions: [
    listEventBusesAction,
    listRulesAction,
    describeRuleAction,
    putRuleAction,
    listTargetsByRuleAction,
    putTargetsAction,
    putEventsAction,
    removeTargetsAction,
    deleteRuleAction,
  ],
  triggers: [],
})
