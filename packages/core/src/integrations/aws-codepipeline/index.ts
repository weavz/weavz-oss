import { createAction, createPiece, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  type AwsAuth,
  type JsonObject,
  awsCredentialsAuth,
  awsJsonRequest,
  clampInt,
  compact,
  getAwsAuth,
} from '../aws-common'

const TARGET_PREFIX = 'CodePipeline_20150709'
const CONFIRM_START_PIPELINE = 'START_PIPELINE_EXECUTION'
const CONFIRM_STOP_PIPELINE = 'STOP_PIPELINE_EXECUTION'

async function codepipelineRequest(auth: AwsAuth, action: string, body: JsonObject): Promise<JsonObject> {
  return awsJsonRequest<JsonObject>(getAwsAuth(auth), {
    service: 'codepipeline',
    target: `${TARGET_PREFIX}.${action}`,
    body,
  })
}

const listPipelinesAction = createAction({
  name: 'list_pipelines',
  displayName: 'List Pipelines',
  description: 'List AWS CodePipeline pipelines with pagination.',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100.', required: false, defaultValue: 50 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { maxResults?: number; nextToken?: string }
    return codepipelineRequest(context.auth as AwsAuth, 'ListPipelines', compact({
      maxResults: clampInt(props.maxResults, 50, 1, 100),
      nextToken: props.nextToken,
    }))
  },
})

const getPipelineAction = createAction({
  name: 'get_pipeline',
  displayName: 'Get Pipeline',
  description: 'Get a CodePipeline pipeline definition by name.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
    version: Property.Number({ displayName: 'Version', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; version?: number }
    return codepipelineRequest(context.auth as AwsAuth, 'GetPipeline', compact({
      name: props.name,
      version: props.version,
    }))
  },
})

const getPipelineStateAction = createAction({
  name: 'get_pipeline_state',
  displayName: 'Get Pipeline State',
  description: 'Get current stage and action states for a CodePipeline pipeline.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
  },
  async run(context) {
    const { name } = context.propsValue as unknown as { name: string }
    return codepipelineRequest(context.auth as AwsAuth, 'GetPipelineState', { name })
  },
})

const listPipelineExecutionsAction = createAction({
  name: 'list_pipeline_executions',
  displayName: 'List Pipeline Executions',
  description: 'List execution summaries for a CodePipeline pipeline.',
  requireAuth: true,
  props: {
    pipelineName: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100.', required: false, defaultValue: 20 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pipelineName: string; maxResults?: number; nextToken?: string }
    return codepipelineRequest(context.auth as AwsAuth, 'ListPipelineExecutions', compact({
      pipelineName: props.pipelineName,
      maxResults: clampInt(props.maxResults, 20, 1, 100),
      nextToken: props.nextToken,
    }))
  },
})

const getPipelineExecutionAction = createAction({
  name: 'get_pipeline_execution',
  displayName: 'Get Pipeline Execution',
  description: 'Get one CodePipeline execution by pipeline name and execution ID.',
  requireAuth: true,
  props: {
    pipelineName: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
    pipelineExecutionId: Property.ShortText({ displayName: 'Pipeline Execution ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pipelineName: string; pipelineExecutionId: string }
    return codepipelineRequest(context.auth as AwsAuth, 'GetPipelineExecution', {
      pipelineName: props.pipelineName,
      pipelineExecutionId: props.pipelineExecutionId,
    })
  },
})

const listActionExecutionsAction = createAction({
  name: 'list_action_executions',
  displayName: 'List Action Executions',
  description: 'List action execution details for a CodePipeline pipeline.',
  requireAuth: true,
  props: {
    pipelineName: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
    pipelineExecutionId: Property.ShortText({ displayName: 'Pipeline Execution ID', required: false }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 100.', required: false, defaultValue: 20 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pipelineName: string; pipelineExecutionId?: string; maxResults?: number; nextToken?: string }
    return codepipelineRequest(context.auth as AwsAuth, 'ListActionExecutions', compact({
      pipelineName: props.pipelineName,
      filter: props.pipelineExecutionId ? { pipelineExecutionId: props.pipelineExecutionId } : undefined,
      maxResults: clampInt(props.maxResults, 20, 1, 100),
      nextToken: props.nextToken,
    }))
  },
})

const startPipelineExecutionAction = createAction({
  name: 'start_pipeline_execution',
  displayName: 'Start Pipeline Execution',
  description: 'Start a CodePipeline pipeline execution. Requires exact confirmation.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
    clientRequestToken: Property.ShortText({ displayName: 'Client Request Token', required: false }),
    variables: Property.Json({ displayName: 'Variables JSON', description: 'Optional array of pipeline variable objects.', required: false }),
    sourceRevisions: Property.Json({ displayName: 'Source Revisions JSON', description: 'Optional array of source revision override objects.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_START_PIPELINE} to start the pipeline.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { name: string; clientRequestToken?: string; variables?: unknown[]; sourceRevisions?: unknown[]; confirmation: string }
    if (props.confirmation !== CONFIRM_START_PIPELINE) throw new Error(`Type ${CONFIRM_START_PIPELINE} to start this pipeline execution.`)
    return codepipelineRequest(context.auth as AwsAuth, 'StartPipelineExecution', compact({
      name: props.name,
      clientRequestToken: props.clientRequestToken,
      variables: props.variables,
      sourceRevisions: props.sourceRevisions,
    }))
  },
})

const stopPipelineExecutionAction = createAction({
  name: 'stop_pipeline_execution',
  displayName: 'Stop Pipeline Execution',
  description: 'Stop a CodePipeline execution. Requires exact confirmation.',
  requireAuth: true,
  props: {
    pipelineName: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
    pipelineExecutionId: Property.ShortText({ displayName: 'Pipeline Execution ID', required: true }),
    abandon: Property.Checkbox({ displayName: 'Abandon', description: 'Abandon instead of stopping and waiting where supported.', required: false, defaultValue: false }),
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_STOP_PIPELINE} to stop the execution.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { pipelineName: string; pipelineExecutionId: string; abandon?: boolean; reason?: string; confirmation: string }
    if (props.confirmation !== CONFIRM_STOP_PIPELINE) throw new Error(`Type ${CONFIRM_STOP_PIPELINE} to stop this pipeline execution.`)
    return codepipelineRequest(context.auth as AwsAuth, 'StopPipelineExecution', compact({
      pipelineName: props.pipelineName,
      pipelineExecutionId: props.pipelineExecutionId,
      abandon: props.abandon === true,
      reason: props.reason,
    }))
  },
})

const pipelineExecutionChangedTrigger = createTrigger({
  name: 'pipeline_execution_changed',
  displayName: 'Pipeline Execution Changed',
  description: 'Triggers when a CodePipeline execution summary changes after the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    pipelineName: Property.ShortText({ displayName: 'Pipeline Name', required: true }),
  },
  sampleData: {
    pipelineExecutionId: '11111111-2222-3333-4444-555555555555',
    status: 'Succeeded',
    lastUpdateTime: '2026-06-21T00:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const { pipelineName } = context.propsValue as unknown as { pipelineName: string }
    const lastPoll = await context.store.get('lastPoll') as string | null
    const response = await codepipelineRequest(context.auth as AwsAuth, 'ListPipelineExecutions', {
      pipelineName,
      maxResults: 50,
    })
    const executions = Array.isArray(response.pipelineExecutionSummaries) ? response.pipelineExecutionSummaries as JsonObject[] : []
    const results = executions.filter((execution) => {
      const updatedAt = String(execution.lastUpdateTime ?? execution.startTime ?? '')
      return !lastPoll || (updatedAt && new Date(updatedAt) > new Date(lastPoll))
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return results
  },
})

export const awsCodepipeline = createPiece({
  displayName: 'AWS CodePipeline',
  description: 'Inspect and operate AWS CodePipeline pipelines, executions, states, and action executions.',
  logoUrl: 'https://weavz.io/integrations/aws-codepipeline.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth('AWS credentials with CodePipeline permissions for the selected region.'),
  actions: [
    listPipelinesAction,
    getPipelineAction,
    getPipelineStateAction,
    listPipelineExecutionsAction,
    getPipelineExecutionAction,
    listActionExecutionsAction,
    startPipelineExecutionAction,
    stopPipelineExecutionAction,
  ],
  triggers: [pipelineExecutionChangedTrigger],
})
