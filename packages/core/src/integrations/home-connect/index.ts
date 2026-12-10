import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { baselineState, changedItems, compact, encodeSegment, isRecord, JsonObject, parseJsonValue, requestJson } from '../iot-smart-home-common'

const BASE_URL = 'https://api.home-connect.com/api'

function accessToken(auth: unknown): string {
  const token = (auth as { access_token?: string })?.access_token
  if (!token) throw new Error('Home Connect OAuth access token is missing.')
  return token
}

async function homeConnectRequest(auth: unknown, path: string, options: { method?: string; body?: JsonObject } = {}) {
  return requestJson('Home Connect', `${BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      Accept: 'application/vnd.bsh.sdk.v1+json',
      Authorization: `Bearer ${accessToken(auth)}`,
      ...(options.body ? { 'Content-Type': 'application/vnd.bsh.sdk.v1+json' } : {}),
    },
    ...(options.body && options.method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
}

const listAppliancesAction = createAction({
  name: 'list_appliances',
  displayName: 'List Appliances',
  description: 'List Home Connect home appliances paired to the user account.',
  requireAuth: true,
  props: {},
  async run(context) { return homeConnectRequest(context.auth, '/homeappliances') },
})

const getApplianceAction = createAction({
  name: 'get_appliance',
  displayName: 'Get Appliance',
  description: 'Get one Home Connect appliance by exact appliance ID.',
  requireAuth: true,
  props: { applianceId: Property.ShortText({ displayName: 'Appliance ID', required: true }) },
  async run(context) { return homeConnectRequest(context.auth, `/homeappliances/${encodeSegment((context.propsValue as { applianceId: string }).applianceId, 'Appliance ID')}`) },
})

const getStatusAction = createAction({
  name: 'get_status',
  displayName: 'Get Status',
  description: 'Get Home Connect appliance status, including remote-control flags when available.',
  requireAuth: true,
  props: { applianceId: Property.ShortText({ displayName: 'Appliance ID', required: true }) },
  async run(context) { return homeConnectRequest(context.auth, `/homeappliances/${encodeSegment((context.propsValue as { applianceId: string }).applianceId, 'Appliance ID')}/status`) },
})

const listAvailableProgramsAction = createAction({
  name: 'list_available_programs',
  displayName: 'List Available Programs',
  description: 'List programs currently available for a Home Connect appliance.',
  requireAuth: true,
  props: { applianceId: Property.ShortText({ displayName: 'Appliance ID', required: true }) },
  async run(context) { return homeConnectRequest(context.auth, `/homeappliances/${encodeSegment((context.propsValue as { applianceId: string }).applianceId, 'Appliance ID')}/programs/available`) },
})

const startProgramAction = createAction({
  name: 'start_program',
  displayName: 'Start Program',
  description: 'Start a Home Connect active program with optional documented option values.',
  requireAuth: true,
  props: {
    applianceId: Property.ShortText({ displayName: 'Appliance ID', required: true }),
    programKey: Property.ShortText({ displayName: 'Program Key', required: true }),
    options: Property.Json({ displayName: 'Options', description: 'Optional array or object of Home Connect program options.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const rawOptions = parseJsonValue(props.options, 'Options')
    const options = Array.isArray(rawOptions)
      ? rawOptions
      : rawOptions && typeof rawOptions === 'object'
        ? ((rawOptions as JsonObject).options ?? Object.entries(rawOptions as JsonObject).map(([key, value]) => ({ key, value })))
        : undefined
    return homeConnectRequest(context.auth, `/homeappliances/${encodeSegment(props.applianceId, 'Appliance ID')}/programs/active`, {
      method: 'PUT',
      body: compact({ data: compact({ key: props.programKey, options }) }),
    })
  },
})

const stopProgramAction = createAction({
  name: 'stop_program',
  displayName: 'Stop Program',
  description: 'Stop the currently active Home Connect appliance program.',
  requireAuth: true,
  props: { applianceId: Property.ShortText({ displayName: 'Appliance ID', required: true }) },
  async run(context) { return homeConnectRequest(context.auth, `/homeappliances/${encodeSegment((context.propsValue as { applianceId: string }).applianceId, 'Appliance ID')}/programs/active`, { method: 'DELETE' }) },
})

const changeSettingAction = createAction({
  name: 'change_setting',
  displayName: 'Change Setting',
  description: 'Change a Home Connect appliance setting by exact setting key and value.',
  requireAuth: true,
  props: {
    applianceId: Property.ShortText({ displayName: 'Appliance ID', required: true }),
    settingKey: Property.ShortText({ displayName: 'Setting Key', required: true }),
    value: Property.Json({ displayName: 'Value', description: 'JSON scalar/object setting value.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return homeConnectRequest(context.auth, `/homeappliances/${encodeSegment(props.applianceId, 'Appliance ID')}/settings/${encodeSegment(props.settingKey, 'Setting key')}`, {
      method: 'PUT',
      body: { data: { key: props.settingKey, value: parseJsonValue(props.value, 'Value') } },
    })
  },
})

const applianceChangedTrigger = createTrigger({
  name: 'appliance_changed',
  displayName: 'Appliance Changed',
  description: 'Poll Home Connect appliances and emit connection/status changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: { haId: 'BOSCH-123', connected: true, type: 'Dishwasher' },
  async onEnable(context) {
    const result = await homeConnectRequest(context.auth, '/homeappliances')
    const rows = ((result as JsonObject).data as JsonObject | undefined)?.homeappliances as JsonObject[] | undefined
    await baselineState(context, 'home-connect:appliances', (rows ?? []).filter(isRecord))
  },
  async onDisable(context) { await context.store.delete('home-connect:appliances') },
  async run(context) {
    const result = await homeConnectRequest(context.auth, '/homeappliances')
    const rows = ((result as JsonObject).data as JsonObject | undefined)?.homeappliances as JsonObject[] | undefined
    return changedItems(context, 'home-connect:appliances', (rows ?? []).filter(isRecord))
  },
})

export const homeConnect = createPiece({
  displayName: 'Home Connect',
  description: 'Bosch/Siemens Home Connect appliance monitoring, programs, settings, and polling status changes.',
  logoUrl: 'https://weavz.io/integrations/home-connect.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.OAuth2({
    description: 'Connect Home Connect using OAuth2 Authorization Code Grant Flow. Configure a Home Connect developer app as a Weavz custom OAuth app.',
    required: true,
    authUrl: 'https://api.home-connect.com/security/oauth/authorize',
    tokenUrl: 'https://api.home-connect.com/security/oauth/token',
    scope: ['IdentifyAppliance', 'Monitor', 'Settings', 'Dishwasher-Control', 'Washer-Control', 'Dryer-Control', 'WasherDryer-Control', 'CoffeeMaker-Control', 'Hood-Control', 'CleaningRobot-Control'],
  }),
  actions: [listAppliancesAction, getApplianceAction, getStatusAction, listAvailableProgramsAction, startProgramAction, stopProgramAction, changeSettingAction],
  triggers: [applianceChangedTrigger],
})
