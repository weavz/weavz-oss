import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.machines.dev/v1'
const CONFIRM_CREATE_MACHINE = 'CREATE_MACHINE'
const CONFIRM_START_MACHINE = 'START_MACHINE'
const CONFIRM_STOP_MACHINE = 'STOP_MACHINE'
const CONFIRM_RESTART_MACHINE = 'RESTART_MACHINE'
const CONFIRM_DELETE_MACHINE = 'DELETE_MACHINE'
const CONFIRM_DELETE_SECRET = 'DELETE_SECRET'

type JsonObject = Record<string, unknown>

function flyToken(auth: unknown): string {
  if (typeof auth === 'string') return auth
  if (auth && typeof auth === 'object') {
    const value = auth as JsonObject
    if (typeof value.secret_text === 'string') return value.secret_text
    if (typeof value.access_token === 'string') return value.access_token
  }
  throw new Error('Fly.io API token is missing.')
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function compact(body: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => {
    if (value === undefined || value === null || value === '') return false
    if (Array.isArray(value) && value.length === 0) return false
    return true
  }))
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) if (item !== undefined && item !== null && item !== '') params.append(key, String(item))
    } else {
      params.set(key, String(value))
    }
  }
  const search = params.toString()
  return search ? `${path}?${search}` : path
}

function parseJsonProp(value: unknown, fieldName: string): JsonObject | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  if (typeof value !== 'string') throw new Error(`${fieldName} must be a JSON object.`)
  const parsed = JSON.parse(value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${fieldName} must be a JSON object.`)
  return parsed as JsonObject
}

async function flyRequest(token: string, path: string, method = 'GET', body?: JsonObject, query?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Fly.io API error (${response.status}): ${text}`)
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

const listAppsAction = createAction({
  name: 'list_apps',
  displayName: 'List Apps',
  description: 'List Fly Apps in an organization.',
  requireAuth: true,
  props: {
    orgSlug: Property.ShortText({ displayName: 'Organization Slug', required: true }),
    appRole: Property.ShortText({ displayName: 'App Role', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { orgSlug: string; appRole?: string }
    return flyRequest(flyToken(context.auth), '/apps', 'GET', undefined, {
      org_slug: props.orgSlug,
      app_role: props.appRole,
    })
  },
})

const getAppAction = createAction({
  name: 'get_app',
  displayName: 'Get App',
  description: 'Get Fly App details by app name.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
  },
  async run(context) {
    const { appName } = context.propsValue as unknown as { appName: string }
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(appName)}`)
  },
})

const listMachinesAction = createAction({
  name: 'list_machines',
  displayName: 'List Machines',
  description: 'List Machines for one Fly App with optional filters.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    includeDeleted: Property.Checkbox({ displayName: 'Include Deleted', required: false, defaultValue: false }),
    region: Property.ShortText({ displayName: 'Region', required: false }),
    state: Property.ShortText({ displayName: 'State', required: false }),
    summary: Property.Checkbox({ displayName: 'Summary', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; includeDeleted?: boolean; region?: string; state?: string; summary?: boolean }
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines`, 'GET', undefined, {
      include_deleted: props.includeDeleted === true,
      region: props.region,
      state: props.state,
      summary: props.summary === true,
    })
  },
})

const getMachineAction = createAction({
  name: 'get_machine',
  displayName: 'Get Machine',
  description: 'Get one Fly Machine by app and machine ID.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    machineId: Property.ShortText({ displayName: 'Machine ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; machineId: string }
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines/${encodeSegment(props.machineId)}`)
  },
})

const createMachineAction = createAction({
  name: 'create_machine',
  displayName: 'Create Machine',
  description: 'Create a Fly Machine from an explicit image or full Machine config JSON. Requires exact confirmation.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    name: Property.ShortText({ displayName: 'Machine Name', required: false }),
    region: Property.ShortText({ displayName: 'Region', description: 'Fly region such as iad, sjc, or lhr.', required: false }),
    image: Property.ShortText({ displayName: 'Docker Image', description: 'Container image URI. Used when Config JSON is omitted.', required: false }),
    configJson: Property.Json({ displayName: 'Config JSON', description: 'Optional official Fly Machine config object.', required: false }),
    cpus: Property.Number({ displayName: 'CPUs', required: false }),
    memoryMb: Property.Number({ displayName: 'Memory MB', required: false }),
    env: Property.Json({ displayName: 'Environment JSON', description: 'Optional environment map merged into config.env.', required: false }),
    skipLaunch: Property.Checkbox({ displayName: 'Skip Launch', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_CREATE_MACHINE} to create the machine.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      appName: string
      name?: string
      region?: string
      image?: string
      configJson?: JsonObject
      cpus?: number
      memoryMb?: number
      env?: JsonObject
      skipLaunch?: boolean
      confirmation: string
    }
    if (props.confirmation !== CONFIRM_CREATE_MACHINE) throw new Error(`Type ${CONFIRM_CREATE_MACHINE} to create this machine.`)
    const config = parseJsonProp(props.configJson, 'Config JSON') ?? compact({
      image: props.image,
      env: parseJsonProp(props.env, 'Environment JSON'),
      guest: props.cpus || props.memoryMb ? compact({ cpus: props.cpus, memory_mb: props.memoryMb }) : undefined,
    })
    if (!config.image && !props.configJson) throw new Error('Provide Docker Image or Config JSON.')
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines`, 'POST', compact({
      config,
      name: props.name,
      region: props.region,
      skip_launch: props.skipLaunch === true,
    }))
  },
})

const startMachineAction = createAction({
  name: 'start_machine',
  displayName: 'Start Machine',
  description: 'Start one Fly Machine by exact app and machine ID. Requires exact confirmation.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    machineId: Property.ShortText({ displayName: 'Machine ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_START_MACHINE} to start the machine.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; machineId: string; confirmation: string }
    if (props.confirmation !== CONFIRM_START_MACHINE) throw new Error(`Type ${CONFIRM_START_MACHINE} to start this machine.`)
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines/${encodeSegment(props.machineId)}/start`, 'POST')
  },
})

const stopMachineAction = createAction({
  name: 'stop_machine',
  displayName: 'Stop Machine',
  description: 'Stop one Fly Machine. Requires exact confirmation.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    machineId: Property.ShortText({ displayName: 'Machine ID', required: true }),
    signal: Property.ShortText({ displayName: 'Signal', required: false }),
    timeout: Property.ShortText({ displayName: 'Timeout', description: 'Examples: 1s, 30s.', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_STOP_MACHINE} to stop the machine.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; machineId: string; signal?: string; timeout?: string; confirmation: string }
    if (props.confirmation !== CONFIRM_STOP_MACHINE) throw new Error(`Type ${CONFIRM_STOP_MACHINE} to stop this machine.`)
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines/${encodeSegment(props.machineId)}/stop`, 'POST', compact({
      signal: props.signal,
      timeout: props.timeout,
    }))
  },
})

const restartMachineAction = createAction({
  name: 'restart_machine',
  displayName: 'Restart Machine',
  description: 'Restart one Fly Machine. Requires exact confirmation.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    machineId: Property.ShortText({ displayName: 'Machine ID', required: true }),
    signal: Property.ShortText({ displayName: 'Signal', required: false }),
    timeout: Property.ShortText({ displayName: 'Timeout Seconds', required: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_RESTART_MACHINE} to restart the machine.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; machineId: string; signal?: string; timeout?: string; confirmation: string }
    if (props.confirmation !== CONFIRM_RESTART_MACHINE) throw new Error(`Type ${CONFIRM_RESTART_MACHINE} to restart this machine.`)
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines/${encodeSegment(props.machineId)}/restart`, 'POST', undefined, {
      signal: props.signal,
      timeout: props.timeout,
    })
  },
})

const deleteMachineAction = createAction({
  name: 'delete_machine',
  displayName: 'Delete Machine',
  description: 'Delete one Fly Machine by exact ID. Requires exact confirmation.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    machineId: Property.ShortText({ displayName: 'Machine ID', required: true }),
    force: Property.Checkbox({ displayName: 'Force', required: false, defaultValue: false }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_MACHINE} to delete the machine.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; machineId: string; force?: boolean; confirmation: string }
    if (props.confirmation !== CONFIRM_DELETE_MACHINE) throw new Error(`Type ${CONFIRM_DELETE_MACHINE} to delete this machine.`)
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines/${encodeSegment(props.machineId)}`, 'DELETE', undefined, {
      force: props.force === true,
    })
  },
})

const listMachineEventsAction = createAction({
  name: 'list_machine_events',
  displayName: 'List Machine Events',
  description: 'List recent events for one Fly Machine.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    machineId: Property.ShortText({ displayName: 'Machine ID', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; machineId: string; limit?: number }
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines/${encodeSegment(props.machineId)}/events`, 'GET', undefined, {
      limit: props.limit ?? 20,
    })
  },
})

const waitForMachineAction = createAction({
  name: 'wait_for_machine',
  displayName: 'Wait For Machine',
  description: 'Wait for a Fly Machine to reach a state.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    machineId: Property.ShortText({ displayName: 'Machine ID', required: true }),
    state: Property.ShortText({ displayName: 'State', description: 'Example: started, stopped, destroyed.', required: true }),
    timeout: Property.Number({ displayName: 'Timeout Seconds', required: false, defaultValue: 60 }),
    fromEventId: Property.ShortText({ displayName: 'From Event ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; machineId: string; state: string; timeout?: number; fromEventId?: string }
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines/${encodeSegment(props.machineId)}/wait`, 'GET', undefined, {
      state: props.state,
      timeout: props.timeout ?? 60,
      from_event_id: props.fromEventId,
    })
  },
})

const listSecretsAction = createAction({
  name: 'list_secrets',
  displayName: 'List Secrets',
  description: 'List secret names and metadata for a Fly App.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    minVersion: Property.Number({ displayName: 'Minimum Version', required: false }),
    showSecrets: Property.Checkbox({ displayName: 'Show Secret Values', description: 'Only use when the token and API permission allow value access.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; minVersion?: number; showSecrets?: boolean }
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/secrets`, 'GET', undefined, {
      min_version: props.minVersion,
      show_secrets: props.showSecrets === true,
    })
  },
})

const setSecretAction = createAction({
  name: 'set_secret',
  displayName: 'Set Secret',
  description: 'Create or update one Fly App secret by exact name.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    secretName: Property.ShortText({ displayName: 'Secret Name', required: true }),
    value: Property.LongText({ displayName: 'Value', description: 'Secret value to set. Use enforced input partials or approvals for shared workspace tools.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; secretName: string; value: string }
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/secrets/${encodeSegment(props.secretName)}`, 'POST', {
      value: props.value,
    })
  },
})

const deleteSecretAction = createAction({
  name: 'delete_secret',
  displayName: 'Delete Secret',
  description: 'Delete one Fly App secret by exact name. Requires exact confirmation.',
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    secretName: Property.ShortText({ displayName: 'Secret Name', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: `Type ${CONFIRM_DELETE_SECRET} to delete the secret.`, required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; secretName: string; confirmation: string }
    if (props.confirmation !== CONFIRM_DELETE_SECRET) throw new Error(`Type ${CONFIRM_DELETE_SECRET} to delete this secret.`)
    return flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/secrets/${encodeSegment(props.secretName)}`, 'DELETE')
  },
})

const machineStateChangedTrigger = createTrigger({
  name: 'machine_state_changed',
  displayName: 'Machine State Changed',
  description: 'Triggers when a Fly Machine event appears after the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    appName: Property.ShortText({ displayName: 'App Name', required: true }),
    machineId: Property.ShortText({ displayName: 'Machine ID', required: true }),
  },
  sampleData: {
    id: 'event-id',
    type: 'start',
    timestamp: '2026-06-21T00:00:00Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as unknown as { appName: string; machineId: string }
    const lastPoll = await context.store.get('lastPoll') as string | null
    const events = await flyRequest(flyToken(context.auth), `/apps/${encodeSegment(props.appName)}/machines/${encodeSegment(props.machineId)}/events`, 'GET', undefined, { limit: 50 }) as JsonObject[]
    const results = events.filter(event => {
      const timestamp = String(event.timestamp ?? event.created_at ?? event.createdAt ?? '')
      return !lastPoll || (timestamp && new Date(timestamp) > new Date(lastPoll))
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return results
  },
})

export const flyIo = createPiece({
  displayName: 'Fly.io',
  description: 'Deploy and operate Fly Apps, Machines, events, waits, and secrets through the Machines API.',
  logoUrl: 'https://weavz.io/integrations/fly-io.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Fly.io API token with access to the target organization and apps.',
    required: true,
  }),
  actions: [
    listAppsAction,
    getAppAction,
    listMachinesAction,
    getMachineAction,
    createMachineAction,
    startMachineAction,
    stopMachineAction,
    restartMachineAction,
    deleteMachineAction,
    listMachineEventsAction,
    waitForMachineAction,
    listSecretsAction,
    setSecretAction,
    deleteSecretAction,
  ],
  triggers: [machineStateChangedTrigger],
})
