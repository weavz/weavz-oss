import { createAction, createPiece, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  type AwsAuth,
  type JsonObject,
  awsCredentialsAuth,
  awsRestRequest,
  clampInt,
  getAwsAuth,
  hasValue,
} from '../aws-common'

const API_VERSION = '2015-03-31'

function lambdaFunctionPath(functionName: string, suffix = ''): string {
  return `/${API_VERSION}/functions/${encodeURIComponent(functionName)}${suffix}`
}

function queryWithQualifier(qualifier?: string): URLSearchParams | undefined {
  if (!qualifier) return undefined
  const query = new URLSearchParams()
  query.set('Qualifier', qualifier)
  return query
}

const listFunctionsAction = createAction({
  name: 'list_functions',
  displayName: 'List Functions',
  description: 'List Lambda functions with an explicit page size.',
  requireAuth: true,
  props: {
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    maxItems: Property.Number({ displayName: 'Max Items', description: '1 to 50 functions per call.', required: false, defaultValue: 50 }),
    functionVersion: Property.StaticDropdown({
      displayName: 'Function Version',
      required: false,
      options: {
        disabled: false,
        options: [
          { label: 'Latest only', value: '' },
          { label: 'All published versions', value: 'ALL' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { marker?: string; maxItems?: number; functionVersion?: string }
    const query = new URLSearchParams()
    query.set('MaxItems', String(clampInt(props.maxItems, 50, 1, 50)))
    if (props.marker) query.set('Marker', props.marker)
    if (props.functionVersion) query.set('FunctionVersion', props.functionVersion)
    return (await awsRestRequest(auth, { service: 'lambda', method: 'GET', path: `/${API_VERSION}/functions/`, query })).json
  },
})

const getFunctionAction = createAction({
  name: 'get_function',
  displayName: 'Get Function',
  description: 'Get Lambda function configuration plus code download metadata.',
  requireAuth: true,
  props: {
    functionName: Property.ShortText({ displayName: 'Function Name or ARN', required: true }),
    qualifier: Property.ShortText({ displayName: 'Qualifier', description: 'Optional version or alias.', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { functionName: string; qualifier?: string }
    return (await awsRestRequest(auth, {
      service: 'lambda',
      method: 'GET',
      path: lambdaFunctionPath(props.functionName),
      query: queryWithQualifier(props.qualifier),
    })).json
  },
})

const getFunctionConfigurationAction = createAction({
  name: 'get_function_configuration',
  displayName: 'Get Function Configuration',
  description: 'Get Lambda function configuration without code download metadata.',
  requireAuth: true,
  props: {
    functionName: Property.ShortText({ displayName: 'Function Name or ARN', required: true }),
    qualifier: Property.ShortText({ displayName: 'Qualifier', description: 'Optional version or alias.', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { functionName: string; qualifier?: string }
    return (await awsRestRequest(auth, {
      service: 'lambda',
      method: 'GET',
      path: lambdaFunctionPath(props.functionName, '/configuration'),
      query: queryWithQualifier(props.qualifier),
    })).json
  },
})

const invokeFunctionAction = createAction({
  name: 'invoke_function',
  displayName: 'Invoke Function',
  description: 'Invoke one Lambda function synchronously, asynchronously, or as a dry run.',
  requireAuth: true,
  props: {
    functionName: Property.ShortText({ displayName: 'Function Name or ARN', required: true }),
    payload: Property.Json({ displayName: 'Payload JSON', description: 'Optional JSON payload sent as the invocation body.', required: false }),
    invocationType: Property.StaticDropdown({
      displayName: 'Invocation Type',
      required: false,
      defaultValue: 'RequestResponse',
      options: {
        disabled: false,
        options: [
          { label: 'Request Response', value: 'RequestResponse' },
          { label: 'Event', value: 'Event' },
          { label: 'Dry Run', value: 'DryRun' },
        ],
      },
    }),
    logType: Property.StaticDropdown({
      displayName: 'Log Type',
      required: false,
      defaultValue: 'None',
      options: {
        disabled: false,
        options: [
          { label: 'None', value: 'None' },
          { label: 'Tail', value: 'Tail' },
        ],
      },
    }),
    qualifier: Property.ShortText({ displayName: 'Qualifier', description: 'Optional version or alias.', required: false }),
    clientContextBase64: Property.ShortText({ displayName: 'Client Context Base64', description: 'Optional base64-encoded client context for synchronous invocations.', required: false }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as {
      functionName: string
      payload?: JsonObject
      invocationType?: string
      logType?: string
      qualifier?: string
      clientContextBase64?: string
    }
    const response = await awsRestRequest(auth, {
      service: 'lambda',
      method: 'POST',
      path: lambdaFunctionPath(props.functionName, '/invocations'),
      query: queryWithQualifier(props.qualifier),
      body: hasValue(props.payload) ? JSON.stringify(props.payload) : '',
      headers: {
        'content-type': 'application/json',
        'x-amz-invocation-type': props.invocationType ?? 'RequestResponse',
        'x-amz-log-type': props.logType ?? 'None',
        ...(props.clientContextBase64 ? { 'x-amz-client-context': props.clientContextBase64 } : {}),
      },
    })
    return {
      statusCode: response.status,
      functionError: response.headers.get('x-amz-function-error'),
      logResult: response.headers.get('x-amz-log-result'),
      executedVersion: response.headers.get('x-amz-executed-version'),
      payload: response.json ?? response.text,
    }
  },
})

const listVersionsAction = createAction({
  name: 'list_versions',
  displayName: 'List Versions',
  description: 'List published versions for one Lambda function.',
  requireAuth: true,
  props: {
    functionName: Property.ShortText({ displayName: 'Function Name or ARN', required: true }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    maxItems: Property.Number({ displayName: 'Max Items', description: '1 to 50 versions per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { functionName: string; marker?: string; maxItems?: number }
    const query = new URLSearchParams()
    query.set('MaxItems', String(clampInt(props.maxItems, 50, 1, 50)))
    if (props.marker) query.set('Marker', props.marker)
    return (await awsRestRequest(auth, {
      service: 'lambda',
      method: 'GET',
      path: lambdaFunctionPath(props.functionName, '/versions'),
      query,
    })).json
  },
})

const listAliasesAction = createAction({
  name: 'list_aliases',
  displayName: 'List Aliases',
  description: 'List aliases for one Lambda function.',
  requireAuth: true,
  props: {
    functionName: Property.ShortText({ displayName: 'Function Name or ARN', required: true }),
    functionVersion: Property.ShortText({ displayName: 'Function Version', required: false }),
    marker: Property.ShortText({ displayName: 'Marker', required: false }),
    maxItems: Property.Number({ displayName: 'Max Items', description: '1 to 50 aliases per call.', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const auth = getAwsAuth(context.auth as AwsAuth)
    const props = context.propsValue as unknown as { functionName: string; functionVersion?: string; marker?: string; maxItems?: number }
    const query = new URLSearchParams()
    query.set('MaxItems', String(clampInt(props.maxItems, 50, 1, 50)))
    if (props.marker) query.set('Marker', props.marker)
    if (props.functionVersion) query.set('FunctionVersion', props.functionVersion)
    return (await awsRestRequest(auth, {
      service: 'lambda',
      method: 'GET',
      path: lambdaFunctionPath(props.functionName, '/aliases'),
      query,
    })).json
  },
})

export const awsLambda = createPiece({
  displayName: 'AWS Lambda',
  description: 'List, inspect, and invoke AWS Lambda functions.',
  logoUrl: 'https://aws.amazon.com/lambda/',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth(`AWS access key credentials for Lambda API version ${API_VERSION}. Use least-privilege IAM permissions for the actions you enable.`),
  actions: [
    listFunctionsAction,
    getFunctionAction,
    getFunctionConfigurationAction,
    invokeFunctionAction,
    listVersionsAction,
    listAliasesAction,
  ],
  triggers: [],
})
