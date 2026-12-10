import { createAction, createPiece, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  type AwsAuth,
  type AwsAuthProps,
  type JsonObject,
  asArray,
  awsCredentialsAuth,
  awsJsonRequest,
  awsQueryRequest,
  clampInt,
  compact,
  csvList,
  getAwsAuth,
  hasValue,
  optionalJsonObject,
  parseAwsXml,
} from '../aws-common'

const CLOUDWATCH_API_VERSION = '2010-08-01'
const LOGS_API_VERSION = '2014-03-28'
const LOGS_TARGET_PREFIX = 'Logs_20140328'
const LOG_TRIGGER_STATE_KEY = 'awsCloudwatchLogPollState'

type LogPollState = {
  checkpointMs: number
  seenEventIds: string[]
}

function requestId(parsed: JsonObject, responseName: string): unknown {
  const response = parsed[responseName] as JsonObject | undefined
  const metadata = response?.ResponseMetadata as JsonObject | undefined
  return metadata?.RequestId
}

function result(parsed: JsonObject, responseName: string, resultName: string): JsonObject {
  const response = parsed[responseName] as JsonObject | undefined
  return (response?.[resultName] ?? {}) as JsonObject
}

function addDimensions(params: Record<string, string | number | boolean | undefined>, value: unknown): void {
  const parsed = optionalJsonObject(value, 'Dimensions JSON')
  if (!parsed) return
  let index = 1
  for (const [name, dimensionValue] of Object.entries(parsed)) {
    params[`Dimensions.member.${index}.Name`] = name
    params[`Dimensions.member.${index}.Value`] = String(dimensionValue)
    index += 1
  }
}

function dimensionList(value: unknown): JsonObject[] {
  const dimensions = value && typeof value === 'object' ? (value as JsonObject).member : undefined
  return asArray<JsonObject>(dimensions).map(dimension => ({
    name: dimension.Name,
    value: dimension.Value,
  }))
}

function parseListMetrics(xml: string): JsonObject {
  const parsed = parseAwsXml(xml)
  const body = result(parsed, 'ListMetricsResponse', 'ListMetricsResult')
  const metricMembers = (body.Metrics as JsonObject | undefined)?.member
  return {
    metrics: asArray<JsonObject>(metricMembers).map(metric => ({
      namespace: metric.Namespace,
      metricName: metric.MetricName,
      dimensions: dimensionList(metric.Dimensions),
    })),
    nextToken: body.NextToken,
    requestId: requestId(parsed, 'ListMetricsResponse'),
  }
}

function parseMetricStatistics(xml: string): JsonObject {
  const parsed = parseAwsXml(xml)
  const body = result(parsed, 'GetMetricStatisticsResponse', 'GetMetricStatisticsResult')
  const datapoints = (body.Datapoints as JsonObject | undefined)?.member
  return {
    label: body.Label,
    datapoints: asArray<JsonObject>(datapoints).map(point => ({
      timestamp: point.Timestamp,
      sampleCount: point.SampleCount ? Number(point.SampleCount) : undefined,
      average: point.Average ? Number(point.Average) : undefined,
      sum: point.Sum ? Number(point.Sum) : undefined,
      minimum: point.Minimum ? Number(point.Minimum) : undefined,
      maximum: point.Maximum ? Number(point.Maximum) : undefined,
      unit: point.Unit,
    })),
    requestId: requestId(parsed, 'GetMetricStatisticsResponse'),
  }
}

function parseAlarms(xml: string): JsonObject {
  const parsed = parseAwsXml(xml)
  const body = result(parsed, 'DescribeAlarmsResponse', 'DescribeAlarmsResult')
  const alarms = (body.MetricAlarms as JsonObject | undefined)?.member
  return {
    alarms: asArray<JsonObject>(alarms).map(alarm => ({
      alarmName: alarm.AlarmName,
      alarmArn: alarm.AlarmArn,
      stateValue: alarm.StateValue,
      stateReason: alarm.StateReason,
      stateUpdatedTimestamp: alarm.StateUpdatedTimestamp,
      namespace: alarm.Namespace,
      metricName: alarm.MetricName,
      statistic: alarm.Statistic,
      comparisonOperator: alarm.ComparisonOperator,
      threshold: alarm.Threshold ? Number(alarm.Threshold) : undefined,
      dimensions: dimensionList(alarm.Dimensions),
    })),
    nextToken: body.NextToken,
    requestId: requestId(parsed, 'DescribeAlarmsResponse'),
  }
}

function parsePutMetricData(xml: string): JsonObject {
  const parsed = parseAwsXml(xml)
  return { requestId: requestId(parsed, 'PutMetricDataResponse') }
}

async function cloudwatch(auth: AwsAuthProps, action: string, params: Record<string, string | number | boolean | undefined>): Promise<string> {
  return awsQueryRequest(auth, 'monitoring', CLOUDWATCH_API_VERSION, { Action: action, ...params })
}

async function logs(auth: AwsAuthProps, action: string, body: JsonObject): Promise<JsonObject> {
  return awsJsonRequest<JsonObject>(auth, {
    service: 'logs',
    target: `${LOGS_TARGET_PREFIX}.${action}`,
    body,
  })
}

function parseTimeMillis(value: unknown, fieldName: string): number | undefined {
  if (!hasValue(value)) return undefined
  if (typeof value === 'number') return value
  const parsed = Date.parse(String(value))
  if (Number.isNaN(parsed)) throw new Error(`${fieldName} must be an ISO timestamp or epoch milliseconds.`)
  return parsed
}

function parseTimeIso(value: unknown, fieldName: string, fallback?: string): string {
  const raw = hasValue(value) ? String(value) : fallback
  if (!raw) throw new Error(`${fieldName} is required.`)
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) throw new Error(`${fieldName} must be an ISO timestamp.`)
  return parsed.toISOString()
}

async function filterLogEvents(auth: AwsAuthProps, props: {
  logGroupName: string
  filterPattern?: string
  logStreamNames?: string
  startTime?: unknown
  endTime?: unknown
  limit?: number
  nextToken?: string
}): Promise<JsonObject> {
  return logs(auth, 'FilterLogEvents', compact({
    logGroupName: props.logGroupName,
    filterPattern: props.filterPattern,
    logStreamNames: csvList(props.logStreamNames),
    startTime: parseTimeMillis(props.startTime, 'Start Time'),
    endTime: parseTimeMillis(props.endTime, 'End Time'),
    limit: clampInt(props.limit, 50, 1, 100),
    nextToken: props.nextToken,
  }))
}

const listMetricsAction = createAction({
  name: 'list_metrics',
  displayName: 'List Metrics',
  description: 'List CloudWatch metrics with optional namespace, metric, and dimension filters.',
  requireAuth: true,
  props: {
    namespace: Property.ShortText({ displayName: 'Namespace', required: false }),
    metricName: Property.ShortText({ displayName: 'Metric Name', required: false }),
    dimensionsJson: Property.Json({ displayName: 'Dimensions JSON', description: 'Optional object such as {"FunctionName":"my-function"}.', required: false }),
    recentlyActive: Property.StaticDropdown({
      displayName: 'Recently Active',
      required: false,
      options: { disabled: false, options: [{ label: 'Any', value: '' }, { label: 'Last 3 hours', value: 'PT3H' }] },
    }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { namespace?: string; metricName?: string; dimensionsJson?: JsonObject; recentlyActive?: string; nextToken?: string }
    const params: Record<string, string | number | boolean | undefined> = {
      Namespace: props.namespace,
      MetricName: props.metricName,
      RecentlyActive: props.recentlyActive || undefined,
      NextToken: props.nextToken,
    }
    addDimensions(params, props.dimensionsJson)
    return parseListMetrics(await cloudwatch(auth, 'ListMetrics', params))
  },
})

const getMetricStatisticsAction = createAction({
  name: 'get_metric_statistics',
  displayName: 'Get Metric Statistics',
  description: 'Get CloudWatch metric datapoints for one metric and time range.',
  requireAuth: true,
  props: {
    namespace: Property.ShortText({ displayName: 'Namespace', required: true }),
    metricName: Property.ShortText({ displayName: 'Metric Name', required: true }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO timestamp.', required: true }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'ISO timestamp. Defaults are not used for this action.', required: true }),
    period: Property.Number({ displayName: 'Period Seconds', required: false, defaultValue: 300 }),
    statistics: Property.LongText({ displayName: 'Statistics', description: 'Comma- or newline-separated values such as Average, Sum, Minimum, Maximum.', required: false, defaultValue: 'Average' }),
    unit: Property.ShortText({ displayName: 'Unit', required: false }),
    dimensionsJson: Property.Json({ displayName: 'Dimensions JSON', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      namespace: string
      metricName: string
      startTime: string
      endTime: string
      period?: number
      statistics?: string
      unit?: string
      dimensionsJson?: JsonObject
    }
    const params: Record<string, string | number | boolean | undefined> = {
      Namespace: props.namespace,
      MetricName: props.metricName,
      StartTime: parseTimeIso(props.startTime, 'Start Time'),
      EndTime: parseTimeIso(props.endTime, 'End Time'),
      Period: clampInt(props.period, 300, 1, 86400),
      Unit: props.unit,
    }
    const stats = csvList(props.statistics) ?? ['Average']
    stats.forEach((stat, index) => {
      params[`Statistics.member.${index + 1}`] = stat
    })
    addDimensions(params, props.dimensionsJson)
    return parseMetricStatistics(await cloudwatch(auth, 'GetMetricStatistics', params))
  },
})

const describeAlarmsAction = createAction({
  name: 'describe_alarms',
  displayName: 'Describe Alarms',
  description: 'List CloudWatch metric alarms with optional filters.',
  requireAuth: true,
  props: {
    alarmNamePrefix: Property.ShortText({ displayName: 'Alarm Name Prefix', required: false }),
    stateValue: Property.StaticDropdown({
      displayName: 'State Value',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Any', value: '' },
          { label: 'OK', value: 'OK' },
          { label: 'Alarm', value: 'ALARM' },
          { label: 'Insufficient Data', value: 'INSUFFICIENT_DATA' },
        ],
      },
    }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    maxRecords: Property.Number({ displayName: 'Max Records', description: '1 to 100 alarms per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { alarmNamePrefix?: string; stateValue?: string; nextToken?: string; maxRecords?: number }
    return parseAlarms(await cloudwatch(auth, 'DescribeAlarms', {
      AlarmNamePrefix: props.alarmNamePrefix,
      StateValue: props.stateValue || undefined,
      NextToken: props.nextToken,
      MaxRecords: clampInt(props.maxRecords, 50, 1, 100),
    }))
  },
})

const putMetricDataAction = createAction({
  name: 'put_metric_data',
  displayName: 'Put Metric Data',
  description: 'Publish one CloudWatch metric datapoint.',
  requireAuth: true,
  props: {
    namespace: Property.ShortText({ displayName: 'Namespace', required: true }),
    metricName: Property.ShortText({ displayName: 'Metric Name', required: true }),
    value: Property.Number({ displayName: 'Value', required: true }),
    unit: Property.ShortText({ displayName: 'Unit', description: 'For example Count, Seconds, Percent, or Bytes.', required: false }),
    dimensionsJson: Property.Json({ displayName: 'Dimensions JSON', required: false }),
    timestamp: Property.ShortText({ displayName: 'Timestamp', description: 'Optional ISO timestamp. Defaults to AWS receive time.', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { namespace: string; metricName: string; value: number; unit?: string; dimensionsJson?: JsonObject; timestamp?: string }
    const params: Record<string, string | number | boolean | undefined> = {
      Namespace: props.namespace,
      'MetricData.member.1.MetricName': props.metricName,
      'MetricData.member.1.Value': props.value,
      'MetricData.member.1.Unit': props.unit,
      'MetricData.member.1.Timestamp': props.timestamp ? parseTimeIso(props.timestamp, 'Timestamp') : undefined,
    }
    const dimensions = optionalJsonObject(props.dimensionsJson, 'Dimensions JSON')
    if (dimensions) {
      let index = 1
      for (const [name, value] of Object.entries(dimensions)) {
        params[`MetricData.member.1.Dimensions.member.${index}.Name`] = name
        params[`MetricData.member.1.Dimensions.member.${index}.Value`] = String(value)
        index += 1
      }
    }
    return parsePutMetricData(await cloudwatch(auth, 'PutMetricData', params))
  },
})

const describeLogGroupsAction = createAction({
  name: 'describe_log_groups',
  displayName: 'Describe Log Groups',
  description: 'List CloudWatch Logs log groups with an explicit page size.',
  requireAuth: true,
  props: {
    logGroupNamePrefix: Property.ShortText({ displayName: 'Log Group Name Prefix', required: false }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 50 log groups per call.', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { logGroupNamePrefix?: string; nextToken?: string; limit?: number }
    return logs(auth, 'DescribeLogGroups', compact({
      logGroupNamePrefix: props.logGroupNamePrefix,
      nextToken: props.nextToken,
      limit: clampInt(props.limit, 25, 1, 50),
    }))
  },
})

const filterLogEventsAction = createAction({
  name: 'filter_log_events',
  displayName: 'Filter Log Events',
  description: 'Read CloudWatch Logs events from one log group with an explicit limit.',
  requireAuth: true,
  props: {
    logGroupName: Property.ShortText({ displayName: 'Log Group Name', required: true }),
    filterPattern: Property.ShortText({ displayName: 'Filter Pattern', required: false }),
    logStreamNames: Property.LongText({ displayName: 'Log Stream Names', description: 'Optional comma- or newline-separated stream names.', required: false }),
    startTime: Property.ShortText({ displayName: 'Start Time', description: 'ISO timestamp or epoch milliseconds.', required: false }),
    endTime: Property.ShortText({ displayName: 'End Time', description: 'ISO timestamp or epoch milliseconds.', required: false }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 events per call.', required: false, defaultValue: 50 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    return filterLogEvents(auth, context.propsValue as unknown as Parameters<typeof filterLogEvents>[1])
  },
})

const newLogEventTrigger = createTrigger({
  name: 'new_log_event',
  displayName: 'New Log Event',
  description: 'Triggers when new CloudWatch Logs events appear after the trigger is enabled.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    logGroupName: Property.ShortText({ displayName: 'Log Group Name', required: true }),
    filterPattern: Property.ShortText({ displayName: 'Filter Pattern', required: false }),
    logStreamNames: Property.LongText({ displayName: 'Log Stream Names', description: 'Optional comma- or newline-separated stream names.', required: false }),
    lookbackSeconds: Property.Number({ displayName: 'Lookback Seconds', description: 'Small overlap window used for dedupe. Defaults to 60 seconds.', required: false, defaultValue: 60 }),
    limit: Property.Number({ displayName: 'Limit', description: '1 to 100 events per poll.', required: false, defaultValue: 50 }),
  },
  sampleData: {
    eventId: 'example',
    logStreamName: 'example-stream',
    timestamp: 1735689600000,
    message: 'Example CloudWatch log event',
  },
  async onEnable(context) {
    await context.store.put(LOG_TRIGGER_STATE_KEY, { checkpointMs: Date.now(), seenEventIds: [] } satisfies LogPollState)
  },
  async onDisable(context) {
    await context.store.delete(LOG_TRIGGER_STATE_KEY)
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      logGroupName: string
      filterPattern?: string
      logStreamNames?: string
      lookbackSeconds?: number
      limit?: number
    }
    const stored = await context.store.get(LOG_TRIGGER_STATE_KEY) as LogPollState | null
    const state = stored ?? { checkpointMs: Date.now(), seenEventIds: [] }
    const now = Date.now()
    const lookbackMs = clampInt(props.lookbackSeconds, 60, 0, 3600) * 1000
    const response = await filterLogEvents(auth, {
      logGroupName: props.logGroupName,
      filterPattern: props.filterPattern,
      logStreamNames: props.logStreamNames,
      startTime: Math.max(0, state.checkpointMs - lookbackMs),
      endTime: now,
      limit: props.limit,
    })
    const seen = new Set(state.seenEventIds)
    const events = asArray<JsonObject>(response.events)
    const newEvents = events.filter(event => {
      const timestamp = typeof event.timestamp === 'number' ? event.timestamp : Number(event.timestamp ?? 0)
      const eventId = String(event.eventId ?? '')
      return timestamp >= state.checkpointMs && (!eventId || !seen.has(eventId))
    })
    const nextSeen = [...state.seenEventIds, ...newEvents.map(event => String(event.eventId ?? '')).filter(Boolean)].slice(-500)
    await context.store.put(LOG_TRIGGER_STATE_KEY, { checkpointMs: now, seenEventIds: nextSeen } satisfies LogPollState)
    return newEvents
  },
})

export const awsCloudwatch = createPiece({
  displayName: 'AWS CloudWatch',
  description: 'Read CloudWatch metrics, alarms, and logs, publish metric datapoints, and poll for new log events.',
  logoUrl: 'https://aws.amazon.com/cloudwatch/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for CloudWatch API version ${CLOUDWATCH_API_VERSION} and CloudWatch Logs API version ${LOGS_API_VERSION}. Use least-privilege IAM permissions for the actions you enable.`),
  actions: [
    listMetricsAction,
    getMetricStatisticsAction,
    describeAlarmsAction,
    putMetricDataAction,
    describeLogGroupsAction,
    filterLogEventsAction,
  ],
  triggers: [newLogEventTrigger],
})
