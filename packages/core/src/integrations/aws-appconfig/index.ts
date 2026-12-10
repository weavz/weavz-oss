import { createAction, createPiece, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import {
  type AwsAuth,
  type JsonObject,
  awsCredentialsAuth,
  awsRestRequest,
  clampInt,
  compact,
  getAwsAuth,
} from '../aws-common'

const CONFIRM_START_DEPLOYMENT = 'START_DEPLOYMENT'
const CONFIRM_STOP_DEPLOYMENT = 'STOP_DEPLOYMENT'

function encodeSegment(value: string | number): string {
  return encodeURIComponent(String(value))
}

function query(params: JsonObject): URLSearchParams {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  return search
}

async function appconfigRequest(auth: AwsAuth, method: string, path: string, body?: JsonObject, params?: JsonObject): Promise<JsonObject> {
  const requestBody = body ? JSON.stringify(body) : undefined
  const response = await awsRestRequest(getAwsAuth(auth), {
    service: 'appconfig',
    method,
    path,
    query: params ? query(params) : undefined,
    body: requestBody,
    headers: {
      Accept: 'application/json',
      ...(requestBody ? { 'content-type': 'application/json' } : {}),
    },
  })
  if (response.json && typeof response.json === 'object' && !Array.isArray(response.json)) return response.json as JsonObject
  if (!response.text) return { status: response.status }
  try {
    const parsed = JSON.parse(response.text) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as JsonObject : { value: parsed }
  } catch {
    return { body: response.text }
  }
}

async function appconfigDataRequest(auth: AwsAuth, method: string, path: string, body?: JsonObject, params?: JsonObject): Promise<JsonObject> {
  const requestBody = body ? JSON.stringify(body) : undefined
  const response = await awsRestRequest(getAwsAuth(auth), {
    service: 'appconfigdata',
    method,
    path,
    query: params ? query(params) : undefined,
    body: requestBody,
    headers: {
      Accept: 'application/json',
      ...(requestBody ? { 'content-type': 'application/json' } : {}),
    },
  })
  const contentType = response.headers.get('content-type') ?? undefined
  const nextPollConfigurationToken = response.headers.get('next-poll-configuration-token') ?? undefined
  const nextPollIntervalInSeconds = response.headers.get('next-poll-interval-in-seconds') ?? undefined
  let configuration: unknown = response.text
  if (response.text && contentType?.includes('json')) {
    try {
      configuration = JSON.parse(response.text)
    } catch {
      configuration = response.text
    }
  }
  return compact({
    configuration,
    contentType,
    nextPollConfigurationToken,
    nextPollIntervalInSeconds,
    status: response.status,
  })
}

const listApplicationsAction = createAction({
  name: 'list_applications',
  displayName: 'List Applications',
  description: 'List AWS AppConfig applications with pagination.',
  requireAuth: true,
  props: {
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 50.', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { maxResults?: number; nextToken?: string }
    return appconfigRequest(context.auth as AwsAuth, 'GET', '/applications', undefined, {
      max_results: clampInt(props.maxResults, 25, 1, 50),
      next_token: props.nextToken,
    })
  },
})

const getApplicationAction = createAction({
  name: 'get_application',
  displayName: 'Get Application',
  description: 'Get one AWS AppConfig application by ID.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
  },
  async run(context) {
    const { applicationId } = context.propsValue as unknown as { applicationId: string }
    return appconfigRequest(context.auth as AwsAuth, 'GET', `/applications/${encodeSegment(applicationId)}`)
  },
})

const listEnvironmentsAction = createAction({
  name: 'list_environments',
  displayName: 'List Environments',
  description: 'List environments for an AWS AppConfig application.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 50.', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; maxResults?: number; nextToken?: string }
    return appconfigRequest(context.auth as AwsAuth, 'GET', `/applications/${encodeSegment(props.applicationId)}/environments`, undefined, {
      max_results: clampInt(props.maxResults, 25, 1, 50),
      next_token: props.nextToken,
    })
  },
})

const listConfigurationProfilesAction = createAction({
  name: 'list_configuration_profiles',
  displayName: 'List Configuration Profiles',
  description: 'List configuration profiles for an AWS AppConfig application.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 50.', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; maxResults?: number; nextToken?: string }
    return appconfigRequest(context.auth as AwsAuth, 'GET', `/applications/${encodeSegment(props.applicationId)}/configurationprofiles`, undefined, {
      max_results: clampInt(props.maxResults, 25, 1, 50),
      next_token: props.nextToken,
    })
  },
})

const listHostedConfigurationVersionsAction = createAction({
  name: 'list_hosted_configuration_versions',
  displayName: 'List Hosted Configuration Versions',
  description: 'List hosted configuration versions for a configuration profile.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    configurationProfileId: Property.ShortText({ displayName: 'Configuration Profile ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 50.', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; configurationProfileId: string; maxResults?: number; nextToken?: string }
    return appconfigRequest(context.auth as AwsAuth, 'GET', `/applications/${encodeSegment(props.applicationId)}/configurationprofiles/${encodeSegment(props.configurationProfileId)}/hostedconfigurationversions`, undefined, {
      max_results: clampInt(props.maxResults, 25, 1, 50),
      next_token: props.nextToken,
    })
  },
})

const getHostedConfigurationVersionAction = createAction({
  name: 'get_hosted_configuration_version',
  displayName: 'Get Hosted Configuration Version',
  description: 'Get hosted configuration content by explicit version number.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    configurationProfileId: Property.ShortText({ displayName: 'Configuration Profile ID', required: true }),
    versionNumber: Property.Number({ displayName: 'Version Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; configurationProfileId: string; versionNumber: number }
    return appconfigRequest(
      context.auth as AwsAuth,
      'GET',
      `/applications/${encodeSegment(props.applicationId)}/configurationprofiles/${encodeSegment(props.configurationProfileId)}/hostedconfigurationversions/${encodeSegment(props.versionNumber)}/content`,
    )
  },
})

const listDeploymentsAction = createAction({
  name: 'list_deployments',
  displayName: 'List Deployments',
  description: 'List AWS AppConfig deployments for an application environment.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    maxResults: Property.Number({ displayName: 'Max Results', description: '1 to 50.', required: false, defaultValue: 25 }),
    nextToken: Property.ShortText({ displayName: 'Next Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; environmentId: string; maxResults?: number; nextToken?: string }
    return appconfigRequest(context.auth as AwsAuth, 'GET', `/applications/${encodeSegment(props.applicationId)}/environments/${encodeSegment(props.environmentId)}/deployments`, undefined, {
      max_results: clampInt(props.maxResults, 25, 1, 50),
      next_token: props.nextToken,
    })
  },
})

const getDeploymentAction = createAction({
  name: 'get_deployment',
  displayName: 'Get Deployment',
  description: 'Get one AWS AppConfig deployment by number.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    deploymentNumber: Property.Number({ displayName: 'Deployment Number', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; environmentId: string; deploymentNumber: number }
    return appconfigRequest(context.auth as AwsAuth, 'GET', `/applications/${encodeSegment(props.applicationId)}/environments/${encodeSegment(props.environmentId)}/deployments/${encodeSegment(props.deploymentNumber)}`)
  },
})

const startDeploymentAction = createAction({
  name: 'start_deployment',
  displayName: 'Start Deployment',
  description: 'Start an AWS AppConfig deployment. Requires exact confirmation.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    configurationProfileId: Property.ShortText({ displayName: 'Configuration Profile ID', required: true }),
    configurationVersion: Property.ShortText({ displayName: 'Configuration Version', required: true }),
    deploymentStrategyId: Property.ShortText({ displayName: 'Deployment Strategy ID', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    kmsKeyIdentifier: Property.ShortText({ displayName: 'KMS Key Identifier', required: false }),
    dynamicExtensionParameters: Property.Json({ displayName: 'Dynamic Extension Parameters JSON', required: false }),
    tags: Property.Json({ displayName: 'Tags JSON', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_START_DEPLOYMENT} to start the deployment.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      applicationId: string
      environmentId: string
      configurationProfileId: string
      configurationVersion: string
      deploymentStrategyId: string
      description?: string
      kmsKeyIdentifier?: string
      dynamicExtensionParameters?: JsonObject
      tags?: JsonObject
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_START_DEPLOYMENT) throw new Error(`Type ${CONFIRM_START_DEPLOYMENT} to start this deployment.`)
    return appconfigRequest(context.auth as AwsAuth, 'POST', `/applications/${encodeSegment(props.applicationId)}/environments/${encodeSegment(props.environmentId)}/deployments`, compact({
      ConfigurationProfileId: props.configurationProfileId,
      ConfigurationVersion: props.configurationVersion,
      DeploymentStrategyId: props.deploymentStrategyId,
      Description: props.description,
      KmsKeyIdentifier: props.kmsKeyIdentifier,
      DynamicExtensionParameters: props.dynamicExtensionParameters,
      Tags: props.tags,
    }))
  },
})

const stopDeploymentAction = createAction({
  name: 'stop_deployment',
  displayName: 'Stop Deployment',
  description: 'Stop an AWS AppConfig deployment. Requires exact confirmation.',
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
    deploymentNumber: Property.Number({ displayName: 'Deployment Number', required: true }),
    allowRevert: Property.Checkbox({ displayName: 'Allow Revert', required: false, defaultValue: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_STOP_DEPLOYMENT} to stop the deployment.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; environmentId: string; deploymentNumber: number; allowRevert?: boolean; confirmation: string }
    if (props.confirmation !== CONFIRM_STOP_DEPLOYMENT) throw new Error(`Type ${CONFIRM_STOP_DEPLOYMENT} to stop this deployment.`)
    return appconfigRequest(
      context.auth as AwsAuth,
      'DELETE',
      `/applications/${encodeSegment(props.applicationId)}/environments/${encodeSegment(props.environmentId)}/deployments/${encodeSegment(props.deploymentNumber)}`,
      undefined,
      { allow_revert: props.allowRevert !== false },
    )
  },
})

const startConfigurationSessionAction = createAction({
  name: 'start_configuration_session',
  displayName: 'Start Configuration Session',
  description: 'Start an AWS AppConfig Data session for safe configuration retrieval.',
  requireAuth: true,
  props: {
    applicationIdentifier: Property.ShortText({ displayName: 'Application Identifier', required: true }),
    environmentIdentifier: Property.ShortText({ displayName: 'Environment Identifier', required: true }),
    configurationProfileIdentifier: Property.ShortText({ displayName: 'Configuration Profile Identifier', required: true }),
    requiredMinimumPollIntervalInSeconds: Property.Number({ displayName: 'Minimum Poll Interval Seconds', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      applicationIdentifier: string
      environmentIdentifier: string
      configurationProfileIdentifier: string
      requiredMinimumPollIntervalInSeconds?: number
    }
    return appconfigDataRequest(context.auth as AwsAuth, 'POST', '/configurationsessions', compact({
      ApplicationIdentifier: props.applicationIdentifier,
      EnvironmentIdentifier: props.environmentIdentifier,
      ConfigurationProfileIdentifier: props.configurationProfileIdentifier,
      RequiredMinimumPollIntervalInSeconds: props.requiredMinimumPollIntervalInSeconds,
    }))
  },
})

const getLatestConfigurationAction = createAction({
  name: 'get_latest_configuration',
  displayName: 'Get Latest Configuration',
  description: 'Fetch the latest deployed configuration using an AppConfig Data configuration token.',
  requireAuth: true,
  props: {
    configurationToken: Property.LongText({ displayName: 'Configuration Token', required: true }),
  },
  async run(context) {
    const { configurationToken } = context.propsValue as unknown as { configurationToken: string }
    return appconfigDataRequest(context.auth as AwsAuth, 'GET', '/configuration', undefined, {
      configuration_token: configurationToken,
    })
  },
})

const deploymentChangedTrigger = createTrigger({
  name: 'deployment_changed',
  displayName: 'Deployment Changed',
  description: 'Triggers when an AWS AppConfig deployment changes after the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    applicationId: Property.ShortText({ displayName: 'Application ID', required: true }),
    environmentId: Property.ShortText({ displayName: 'Environment ID', required: true }),
  },
  sampleData: {
    DeploymentNumber: 1,
    State: 'COMPLETE',
    StartedAt: '2026-06-21T00:00:00Z',
    CompletedAt: '2026-06-21T00:05:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as unknown as { applicationId: string; environmentId: string }
    const lastPoll = await context.store.get('lastPoll') as string | null
    const response = await appconfigRequest(context.auth as AwsAuth, 'GET', `/applications/${encodeSegment(props.applicationId)}/environments/${encodeSegment(props.environmentId)}/deployments`, undefined, {
      max_results: 50,
    })
    const items = Array.isArray(response.Items) ? response.Items as JsonObject[] : []
    const results = items.filter((item) => {
      const changedAt = String(item.CompletedAt ?? item.StartedAt ?? '')
      return !lastPoll || (changedAt && new Date(changedAt) > new Date(lastPoll))
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return results
  },
})

export const awsAppconfig = createPiece({
  displayName: 'AWS AppConfig',
  description: 'Inspect and operate AWS AppConfig applications, environments, deployments, hosted configuration versions, and AppConfig Data retrieval.',
  logoUrl: 'https://weavz.io/integrations/aws-appconfig.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: awsCredentialsAuth('AWS credentials with AppConfig and AppConfig Data permissions for the selected region.'),
  actions: [
    listApplicationsAction,
    getApplicationAction,
    listEnvironmentsAction,
    listConfigurationProfilesAction,
    listHostedConfigurationVersionsAction,
    getHostedConfigurationVersionAction,
    listDeploymentsAction,
    getDeploymentAction,
    startDeploymentAction,
    stopDeploymentAction,
    startConfigurationSessionAction,
    getLatestConfigurationAction,
  ],
  triggers: [deploymentChangedTrigger],
})
