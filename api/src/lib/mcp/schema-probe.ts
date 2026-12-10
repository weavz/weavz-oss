import type { Database, InputPartial, McpServer, McpServerTool } from '@weavz/core/db'
import {
  getIntegrationAction,
  getIntegrationMetadata,
  serializeProperty,
  type IntegrationActionMetadata,
  type SerializedIntegrationProperty,
} from '@weavz/core/integrations'
import { scopeResolvedAuthForAction } from '../actions/scope-auth'
import { applyPropertyDefaults } from '../actions/defaults'
import { resolveMcpToolInputContext } from './tool-input'
import {
  collectMcpToolInputValidationIssues,
  formatMcpToolInputValidationMessage,
  type McpToolInputValidationIssue,
} from './input-validation'
import { codeSafeName } from './code-names'

const LOCAL_COMPUTER_CONTROL_INTEGRATIONS = new Set([
  'local-computer-control',
  'local-computer-control-agent',
  'agent-local-computer-control',
  'agent-local-computer-ai',
])

export class CodeModeProbeError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
    this.name = 'CodeModeProbeError'
  }
}

export interface CodeModePropertySchema {
  weavzType: string
  displayName: string
  description?: string
  required: boolean
  defaultValue?: unknown
  type?: string | string[]
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  maxLength?: number
  enum?: unknown[]
  options?: Array<{ label: string; value: unknown }>
  optionsLookup?: {
    helper: string
    refreshers: string[]
    refreshOnSearch: boolean
  }
  properties?: Record<string, CodeModePropertySchema>
  items?: CodeModePropertySchema
  additionalProperties?: boolean
  oneOf?: unknown[]
  requiresOneOf?: string[]
  refreshers?: string[]
  refreshOnSearch?: boolean
  dynamic?: {
    resolved: boolean
    error?: string
  }
  agentHint?: string
}

export interface CodeModeSchemaProbe {
  integration: string
  alias: string
  action: string
  displayName: string
  description: string
  inputSchema: {
    type: 'object'
    additionalProperties: false
    required: string[]
    properties: Record<string, CodeModePropertySchema>
  }
  hiddenKeys: string[]
  enforcedKeys: string[]
  prefilledKeys: string[]
  metadataDefaultKeys: string[]
  partialIds: string[]
  outputSchema?: unknown
  sampleData?: unknown
  instructions: string[]
}

export interface CodeModeValidationProbe {
  valid: boolean
  integration: string
  alias: string
  action: string
  inputKeys: string[]
  checkedInputKeys: string[]
  hiddenKeys: string[]
  enforcedKeys: string[]
  prefilledKeys: string[]
  metadataDefaultKeys: string[]
  issues?: McpToolInputValidationIssue[]
  schemaIssues?: CodeModeSchemaValidationIssue[]
  error?: string
  schema: CodeModeSchemaProbe
}

export type CodeModeSchemaValidationIssue =
  | { type: 'missing'; path: string }
  | { type: 'missingOneOf'; path: string; keys: string[] }
  | { type: 'unknown'; path: string; keys: string[] }
  | { type: 'invalidType'; path: string; expected: string | string[]; actual: string }
  | { type: 'invalidEnum'; path: string; value: unknown; allowed: unknown[] }
  | { type: 'tooSmall'; path: string; minimum: number; actual: number }
  | { type: 'tooLarge'; path: string; maximum: number; actual: number }
  | { type: 'tooShort'; path: string; minimum: number; actual: number }
  | { type: 'tooLong'; path: string; maximum: number; actual: number }

interface SchemaProbeOptions {
  resolveAuthForTool?: (tool: McpServerTool) => Promise<unknown>
  formatAuthError?: (tool: McpServerTool, message: string) => Promise<string | null>
}

export function resolveCodeModeProbeTool(
  serverTools: McpServerTool[],
  requestedAlias: string,
  action: string,
  alias?: string,
): McpServerTool {
  if (!requestedAlias || !action) {
    throw new CodeModeProbeError('alias and action are required', 400)
  }

  let tool: McpServerTool | undefined
  if (alias) {
    tool = serverTools.find((t) => aliasMatches(t, alias) && actionMatches(t, action))
    if (!tool) throw new CodeModeProbeError(`Tool not found: ${alias}/${action}`, 404)
    if (!aliasMatches(tool, requestedAlias)) {
      throw new CodeModeProbeError('Alias mismatch', 400)
    }
    return tool
  }

  const aliasCandidates = serverTools.filter((t) => aliasMatches(t, requestedAlias) && actionMatches(t, action))
  if (aliasCandidates.length === 1) return aliasCandidates[0]
  if (aliasCandidates.length > 1) {
    throw new CodeModeProbeError(`Ambiguous tool for alias ${requestedAlias}/${action}. Provide a unique alias.`, 400)
  }

  throw new CodeModeProbeError(`Tool not found for alias ${requestedAlias}/${action}`, 404)
}

function aliasMatches(tool: Pick<McpServerTool, 'integrationAlias'>, value: string): boolean {
  return tool.integrationAlias === value || codeSafeName(tool.integrationAlias) === value
}

function actionMatches(tool: Pick<McpServerTool, 'actionName'>, value: string): boolean {
  return tool.actionName === value || codeSafeName(tool.actionName) === value
}

export async function buildCodeModeSchemaProbe(
  db: Database,
  mcpServer: McpServer,
  tool: McpServerTool,
  context: Record<string, unknown> = {},
  options: SchemaProbeOptions = {},
): Promise<CodeModeSchemaProbe> {
  const metadata = await getIntegrationMetadata(tool.integrationName)
  if (!metadata) throw new CodeModeProbeError(`Integration not found: ${tool.integrationName}`, 404)

  const action = metadata.actions[tool.actionName]
  if (!action) throw new CodeModeProbeError(`Action not found: ${tool.integrationName}/${tool.actionName}`, 404)

  const inputContext = await resolveMcpToolInputContext(db, mcpServer, tool, context)
  const visibility = buildVisibility(tool, action, inputContext.partials)
  const rawAction = await getIntegrationAction(tool.integrationName, tool.actionName)
  const dynamicAuth = hasVisibleDynamicProps(action, visibility.hiddenKeys) && options.resolveAuthForTool
    ? await options.resolveAuthForTool(tool)
    : null
  const scopedAuth = scopeResolvedAuthForAction(dynamicAuth)

  const properties: Record<string, CodeModePropertySchema> = {}
  const required: string[] = []

  for (const [name, prop] of Object.entries(action.props || {})) {
    if (visibility.hiddenKeys.has(name) || prop.type === 'MARKDOWN') continue

    const propertySchema = await propertyToProbeSchema(prop, {
      integrationName: tool.integrationName,
      alias: tool.integrationAlias,
      actionName: tool.actionName,
      propName: name,
      required: isRequiredFromAgent(prop),
    })

    if (prop.type === 'DYNAMIC') {
      propertySchema.dynamic = { resolved: false }
      const rawProp = (rawAction?.props as Record<string, unknown> | undefined)?.[name] as Record<string, unknown> | undefined
      if (rawProp && typeof rawProp.props === 'function') {
        try {
          const resolvedProps = await (rawProp.props as Function)(
            { auth: scopedAuth, ...inputContext.input },
            { searchValue: '' },
          )
          const serialized = serializeDynamicProps(resolvedProps)
          propertySchema.properties = await propertiesToProbeSchema(serialized, {
            integrationName: tool.integrationName,
            alias: tool.integrationAlias,
            actionName: tool.actionName,
          })
          propertySchema.additionalProperties = false
          propertySchema.dynamic = { resolved: true }
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error)
          const authMessage = options.formatAuthError
            ? await options.formatAuthError(tool, message).catch(() => null)
            : null
          propertySchema.dynamic = { resolved: false, error: authMessage || message }
        }
      }
    }

    properties[name] = propertySchema
    if (propertySchema.required) required.push(name)
  }

  const probe: CodeModeSchemaProbe = {
    integration: tool.integrationName,
    alias: tool.integrationAlias,
    action: tool.actionName,
    displayName: action.displayName,
    description: action.description,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required,
      properties,
    },
    hiddenKeys: [...visibility.hiddenKeys].sort(),
    enforcedKeys: inputContext.enforcedKeys.slice().sort(),
    prefilledKeys: [...visibility.prefilledKeys].sort(),
    metadataDefaultKeys: [...visibility.metadataDefaultKeys].sort(),
    partialIds: inputContext.partialIds,
    instructions: [
      'Use the inputSchema properties as the action input shape.',
      'Do not send hiddenKeys unless the user explicitly asks to override a non-enforced prefilled key.',
      'Do not send enforcedKeys; the server will apply those values after runtime input.',
      'For DROPDOWN and MULTI_SELECT_DROPDOWN fields, call weavz.$options(...) when allowed values are needed.',
      'For DYNAMIC fields, pass context containing refresher values to weavz.$schema(...) to resolve nested properties before execution.',
      'Call weavz.$validate(...) before executing broad, dynamic, or uncertain inputs.',
    ],
  }

  if (action.outputSchema !== undefined) probe.outputSchema = action.outputSchema
  if (action.sampleData !== undefined) probe.sampleData = action.sampleData

  return probe
}

export async function validateCodeModeInputProbe(
  db: Database,
  mcpServer: McpServer,
  tool: McpServerTool,
  input: Record<string, unknown> = {},
  options: SchemaProbeOptions = {},
): Promise<CodeModeValidationProbe> {
  const metadata = await getIntegrationMetadata(tool.integrationName)
  const action = metadata?.actions[tool.actionName]
  if (!metadata || !action) {
    throw new CodeModeProbeError(`Action not found: ${tool.integrationName}/${tool.actionName}`, 404)
  }

  const schema = await buildCodeModeSchemaProbe(db, mcpServer, tool, input, options)
  const inputContext = await resolveMcpToolInputContext(db, mcpServer, tool, input)
  const issues = collectMcpToolInputValidationIssues(action, inputContext.input)
  const schemaIssues = collectSchemaValidationIssues(inputContext.input, schema.inputSchema.properties)
  const valid = issues.length === 0 && schemaIssues.length === 0
  const errorParts: string[] = []
  if (issues.length > 0) {
    errorParts.push(formatMcpToolInputValidationMessage(tool, issues, Object.keys(action.props || {})))
  }
  if (schemaIssues.length > 0) {
    errorParts.push(formatSchemaValidationIssues(schemaIssues))
  }

  return {
    valid,
    integration: tool.integrationName,
    alias: tool.integrationAlias,
    action: tool.actionName,
    inputKeys: Object.keys(input).sort(),
    checkedInputKeys: Object.keys(inputContext.input).sort(),
    hiddenKeys: schema.hiddenKeys,
    enforcedKeys: schema.enforcedKeys,
    prefilledKeys: schema.prefilledKeys,
    metadataDefaultKeys: schema.metadataDefaultKeys,
    issues: valid ? undefined : issues,
    schemaIssues: schemaIssues.length > 0 ? schemaIssues : undefined,
    error: valid ? undefined : errorParts.join(' '),
    schema,
  }
}

function buildVisibility(
  tool: McpServerTool,
  action: IntegrationActionMetadata,
  partials: InputPartial[],
): {
  hiddenKeys: Set<string>
  prefilledKeys: Set<string>
  metadataDefaultKeys: Set<string>
} {
  const toolInputDefaults = (tool.inputDefaults as Record<string, unknown>) || {}
  const metadataDefaults = applyPropertyDefaults(action.props, {})
  const hiddenKeys = new Set(Object.keys(toolInputDefaults))
  const prefilledKeys = new Set(Object.keys(toolInputDefaults))
  const metadataDefaultKeys = new Set(Object.keys(metadataDefaults))

  for (const partial of partials) {
    const values = (partial.values as Record<string, unknown>) || {}
    for (const key of Object.keys(values)) {
      hiddenKeys.add(key)
      prefilledKeys.add(key)
    }
  }

  return { hiddenKeys, prefilledKeys, metadataDefaultKeys }
}

function hasVisibleDynamicProps(action: IntegrationActionMetadata, hiddenKeys: Set<string>): boolean {
  return Object.entries(action.props || {}).some(([name, prop]) =>
    !hiddenKeys.has(name) && prop.type === 'DYNAMIC'
  )
}

function localComputerControlProbeSchema(
  actionName: string,
  propName: string,
): Partial<CodeModePropertySchema> | null {
  if (propName === 'intent') {
    return {
      maxLength: 80,
      agentHint: 'Short user-visible caption only. Do not include secrets, credentials, personal data, raw URLs, or tokens.',
    }
  }
  if ((actionName === 'screenshot' || actionName === 'observe') && propName === 'quality') {
    return { minimum: 1, maximum: 100 }
  }
  if (propName === 'targetRef') {
    return { agentHint: 'Opaque targetRef returned by list_targets. Do not invent this value.' }
  }
  if (propName === 'observationId') {
    return { agentHint: 'observationId returned by observe or snapshot. Re-observe after navigation, focus changes, or stale-ref errors.' }
  }
  if (propName === 'ref') {
    return { agentHint: 'Element ref returned by observe or snapshot. Do not invent this value.' }
  }
  if (actionName === 'set_text_ref' && propName === 'text') {
    return { maxLength: 2_000, agentHint: 'Text for a non-secure editable element. Use request_human for passwords, MFA, passkeys, payment details, or secrets.' }
  }
  if (actionName === 'select_ref' && propName === 'selection') {
    return { enum: ['select', 'check', 'uncheck', 'toggle', 'expand', 'collapse'] }
  }
  if (actionName === 'wait_for' && propName === 'condition') {
    return { enum: ['app_active', 'window_title_contains', 'element_exists', 'element_focused', 'element_enabled', 'text_present', 'screen_stable', 'dialog_present'] }
  }
  if (actionName === 'wait_for' && propName === 'timeoutSeconds') {
    return { minimum: 0.1, maximum: 30 }
  }
  if (actionName === 'type' && propName === 'text') {
    return { maxLength: 2_000 }
  }
  if (actionName === 'wait' && propName === 'seconds') {
    return { minimum: 0, maximum: 30 }
  }
  if (actionName === 'drag' && propName === 'durationMs') {
    return { minimum: 0, maximum: 5_000 }
  }
  if (actionName === 'drag' && propName === 'path') {
    return {
      type: 'array',
      minItems: 2,
      maxItems: 100,
      items: {
        weavzType: 'COORDINATE_POINT',
        displayName: 'Coordinate point',
        required: true,
        type: ['object', 'array'],
        oneOf: localComputerCoordinateSchemas(),
      },
      agentHint: 'Coordinate pairs or objects, for example [{ "x": 120, "y": 180 }, { "x": 360, "y": 180 }].',
    }
  }
  if (actionName === 'press_key' && propName === 'modifiers') {
    return {
      type: 'array',
      items: {
        weavzType: 'KEY_MODIFIER',
        displayName: 'Modifier',
        required: true,
        type: 'string',
        enum: ['cmd', 'command', 'shift', 'option', 'alt', 'control', 'ctrl'],
      },
    }
  }
  if (actionName === 'run_steps' && propName === 'steps') {
    return {
      type: 'array',
      maxItems: 50,
      items: {
        weavzType: 'LOCAL_COMPUTER_STEP',
        displayName: 'Desktop operation step',
        required: true,
        type: 'object',
        additionalProperties: false,
        properties: {
          op: {
            weavzType: 'LOCAL_COMPUTER_STEP_OP',
            displayName: 'Operation',
            required: true,
            type: 'string',
            enum: ['snapshot', 'observe', 'screenshot', 'list_targets', 'activate_target', 'focus_ref', 'press_ref', 'set_text_ref', 'select_ref', 'scroll_ref', 'move_mouse', 'click', 'drag', 'type', 'press_key', 'scroll', 'wait', 'wait_for'],
          },
          params: {
            weavzType: 'LOCAL_COMPUTER_STEP_PARAMS',
            displayName: 'Parameters',
            required: false,
            type: 'object',
            additionalProperties: true,
          },
          delayMs: {
            weavzType: 'LOCAL_COMPUTER_STEP_DELAY_MS',
            displayName: 'Delay milliseconds',
            required: false,
            type: 'number',
            minimum: 0,
            maximum: 5_000,
          },
          waitUntil: {
            weavzType: 'LOCAL_COMPUTER_WAIT_CONDITION',
            displayName: 'Wait condition',
            required: false,
            type: 'object',
            additionalProperties: false,
            properties: localComputerWaitForProbeProperties(),
          },
        },
        oneOf: localComputerRunStepSchemas(),
      },
      agentHint: 'Batch desktop operations. Prefer observe, semantic ref actions, waitUntil conditions, and small delayMs values over fast coordinate chains. Put the user-visible caption in top-level intent only; per-step intent is rejected.',
    }
  }
  return null
}

function localComputerCoordinateSchemas(): Record<string, unknown>[] {
  return [
    {
      type: 'object',
      properties: { x: { type: 'number' }, y: { type: 'number' } },
      required: ['x', 'y'],
      additionalProperties: false,
    },
    {
      type: 'array',
      minItems: 2,
      maxItems: 2,
      items: { type: 'number' },
    },
  ]
}

function localComputerRunStepSchemas(): Record<string, unknown>[] {
  const waitUntilSchema = localComputerWaitForSchema()
  const stepExtras = {
    delayMs: { type: 'number', minimum: 0, maximum: 5_000 },
    waitUntil: waitUntilSchema,
  }
  const noParams = (op: string) => ({
    type: 'object',
    properties: { op: { type: 'string', enum: [op] }, ...stepExtras },
    required: ['op'],
    additionalProperties: false,
  })
  const optionalParams = (op: string, params: Record<string, unknown>) => ({
    type: 'object',
    properties: { op: { type: 'string', enum: [op] }, params, ...stepExtras },
    required: ['op'],
    additionalProperties: false,
  })
  const requiredParams = (op: string, params: Record<string, unknown>) => ({
    ...optionalParams(op, params),
    required: ['op', 'params'],
  })
  const coordinateParams = {
    type: 'object',
    properties: { x: { type: 'number' }, y: { type: 'number' } },
    required: ['x', 'y'],
    additionalProperties: false,
  }
  const refParams = localComputerRefParams()
  const waitForParams = localComputerWaitForSchema()
  return [
    noParams('snapshot'),
    optionalParams('observe', {
      type: 'object',
      properties: {
        includeScreenshot: { type: 'boolean' },
        quality: { type: 'number', minimum: 1, maximum: 100 },
        targetRef: { type: 'string', description: 'Optional targetRef returned by list_targets. Use it to observe an approved running app/window without activating it.' },
      },
      additionalProperties: false,
    }),
    optionalParams('screenshot', {
      type: 'object',
      properties: {
        quality: { type: 'number', minimum: 1, maximum: 100 },
        fullResolution: { type: 'boolean' },
      },
      additionalProperties: false,
    }),
    noParams('list_targets'),
    requiredParams('activate_target', {
      type: 'object',
      properties: { targetRef: { type: 'string' } },
      required: ['targetRef'],
      additionalProperties: false,
    }),
    requiredParams('focus_ref', refParams),
    requiredParams('press_ref', refParams),
    requiredParams('set_text_ref', {
      type: 'object',
      properties: { observationId: { type: 'string' }, ref: { type: 'string' }, text: { type: 'string', maxLength: 2_000 } },
      required: ['observationId', 'ref', 'text'],
      additionalProperties: false,
    }),
    requiredParams('select_ref', {
      type: 'object',
      properties: {
        observationId: { type: 'string' },
        ref: { type: 'string' },
        selection: { type: 'string', enum: ['select', 'check', 'uncheck', 'toggle', 'expand', 'collapse'] },
      },
      required: ['observationId', 'ref'],
      additionalProperties: false,
    }),
    requiredParams('scroll_ref', {
      type: 'object',
      properties: { observationId: { type: 'string' }, ref: { type: 'string' }, deltaX: { type: 'number' }, deltaY: { type: 'number' } },
      required: ['observationId', 'ref'],
      additionalProperties: false,
    }),
    requiredParams('move_mouse', coordinateParams),
    requiredParams('click', {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        doubleClick: { type: 'boolean' },
      },
      required: ['x', 'y'],
      additionalProperties: false,
    }),
    requiredParams('drag', {
      type: 'object',
      properties: {
        path: { type: 'array', minItems: 2, maxItems: 100, items: { oneOf: localComputerCoordinateSchemas() } },
        durationMs: { type: 'number', minimum: 0, maximum: 5_000 },
      },
      required: ['path'],
      additionalProperties: false,
    }),
    requiredParams('type', {
      type: 'object',
      properties: { text: { type: 'string', maxLength: 2_000 }, submit: { type: 'boolean' } },
      required: ['text'],
      additionalProperties: false,
    }),
    requiredParams('press_key', {
      type: 'object',
      properties: {
        key: { type: 'string' },
        modifiers: { type: 'array', items: { type: 'string', enum: ['cmd', 'command', 'shift', 'option', 'alt', 'control', 'ctrl'] } },
      },
      required: ['key'],
      additionalProperties: false,
    }),
    optionalParams('scroll', {
      type: 'object',
      properties: { deltaX: { type: 'number' }, deltaY: { type: 'number' } },
      additionalProperties: false,
    }),
    optionalParams('wait', {
      type: 'object',
      properties: { seconds: { type: 'number', minimum: 0, maximum: 30 } },
      additionalProperties: false,
    }),
    requiredParams('wait_for', waitForParams),
  ]
}

function localComputerRefParams(): Record<string, unknown> {
  return {
    type: 'object',
    properties: { observationId: { type: 'string' }, ref: { type: 'string' } },
    required: ['observationId', 'ref'],
    additionalProperties: false,
  }
}

function localComputerWaitForSchema(): { type: string; properties: Record<string, unknown>; required: string[]; additionalProperties: boolean } {
  return {
    type: 'object',
    properties: {
      condition: { type: 'string', enum: ['app_active', 'window_title_contains', 'element_exists', 'element_focused', 'element_enabled', 'text_present', 'screen_stable', 'dialog_present'] },
      observationId: { type: 'string' },
      ref: { type: 'string' },
      text: { type: 'string' },
      bundleIdentifier: { type: 'string' },
      applicationName: { type: 'string' },
      timeoutSeconds: { type: 'number', minimum: 0.1, maximum: 30 },
    },
    required: ['condition'],
    additionalProperties: false,
  }
}

function localComputerWaitForProbeProperties(): Record<string, CodeModePropertySchema> {
  return {
    condition: {
      weavzType: 'LOCAL_COMPUTER_WAIT_CONDITION_KIND',
      displayName: 'Condition',
      required: true,
      type: 'string',
      enum: ['app_active', 'window_title_contains', 'element_exists', 'element_focused', 'element_enabled', 'text_present', 'screen_stable', 'dialog_present'],
    },
    observationId: {
      weavzType: 'SHORT_TEXT',
      displayName: 'Observation ID',
      required: false,
      type: 'string',
    },
    ref: {
      weavzType: 'SHORT_TEXT',
      displayName: 'Element ref',
      required: false,
      type: 'string',
    },
    text: {
      weavzType: 'SHORT_TEXT',
      displayName: 'Text',
      required: false,
      type: 'string',
    },
    bundleIdentifier: {
      weavzType: 'SHORT_TEXT',
      displayName: 'Bundle identifier',
      required: false,
      type: 'string',
    },
    applicationName: {
      weavzType: 'SHORT_TEXT',
      displayName: 'Application name',
      required: false,
      type: 'string',
    },
    timeoutSeconds: {
      weavzType: 'NUMBER',
      displayName: 'Timeout seconds',
      required: false,
      type: 'number',
      minimum: 0.1,
      maximum: 30,
    },
  }
}

async function propertiesToProbeSchema(
  props: Record<string, SerializedIntegrationProperty>,
  context: { integrationName: string; alias: string; actionName: string },
): Promise<Record<string, CodeModePropertySchema>> {
  const result: Record<string, CodeModePropertySchema> = {}
  for (const [name, prop] of Object.entries(props)) {
    if (prop.type === 'MARKDOWN') continue
    result[name] = await propertyToProbeSchema(prop, {
      ...context,
      propName: name,
      required: isRequiredFromAgent(prop),
    })
  }
  return result
}

async function propertyToProbeSchema(
  prop: SerializedIntegrationProperty,
  context: {
    integrationName: string
    alias: string
    actionName: string
    propName: string
    required: boolean
  },
): Promise<CodeModePropertySchema> {
  const base: CodeModePropertySchema = {
    weavzType: prop.type,
    displayName: prop.displayName,
    required: context.required,
  }
  if (prop.description) base.description = prop.description
  if (prop.defaultValue !== undefined) base.defaultValue = prop.defaultValue
  if (prop.refreshers?.length) base.refreshers = prop.refreshers
  if (prop.refreshOnSearch) base.refreshOnSearch = true

  const localComputerOverride = LOCAL_COMPUTER_CONTROL_INTEGRATIONS.has(context.integrationName)
    ? localComputerControlProbeSchema(context.actionName, context.propName)
    : null
  if (localComputerOverride) {
    Object.assign(base, localComputerOverride)
  }

  switch (prop.type) {
    case 'SHORT_TEXT':
    case 'LONG_TEXT':
    case 'SECRET_TEXT':
    case 'DATE_TIME':
      return { ...base, type: 'string' }
    case 'FILE':
      return fileInputSchema(base)
    case 'NUMBER':
      return { ...base, type: 'number' }
    case 'CHECKBOX':
      return { ...base, type: 'boolean' }
    case 'STATIC_DROPDOWN':
      return withStaticOptions({ ...base, type: inferStaticOptionType(prop) }, prop)
    case 'DROPDOWN':
      return {
        ...base,
        type: 'string',
        optionsLookup: optionsLookup(context.alias, context.actionName, context.propName, prop),
      }
    case 'MULTI_SELECT_DROPDOWN':
      return {
        ...base,
        type: 'array',
        items: { weavzType: 'DROPDOWN_VALUE', displayName: 'Selected value', required: true, type: 'string' },
        optionsLookup: optionsLookup(context.alias, context.actionName, context.propName, prop),
      }
    case 'STATIC_MULTI_SELECT_DROPDOWN':
      return {
        ...base,
        type: 'array',
        options: prop.options?.options,
        items: {
          weavzType: 'STATIC_DROPDOWN_VALUE',
          displayName: 'Selected value',
          required: true,
          type: inferStaticOptionType(prop),
          enum: prop.options?.options?.map((option) => option.value),
        },
      }
    case 'OBJECT':
      if (prop.properties && Object.keys(prop.properties).length > 0) {
        return {
          ...base,
          type: 'object',
          additionalProperties: false,
          properties: await propertiesToProbeSchema(prop.properties, context),
        }
      }
      return { ...base, type: 'object', additionalProperties: true }
    case 'ARRAY':
      if (prop.properties && Object.keys(prop.properties).length > 0) {
        return {
          ...base,
          type: 'array',
          items: {
            weavzType: 'ARRAY_ITEM',
            displayName: 'Array item',
            required: true,
            type: 'object',
            additionalProperties: false,
            properties: await propertiesToProbeSchema(prop.properties, context),
          },
        }
      }
      return { ...base, type: 'array', items: base.items || { weavzType: 'UNKNOWN', displayName: 'Array item', required: true } }
    case 'JSON':
      return {
        ...base,
        type: base.type || ['object', 'array', 'string', 'number', 'boolean', 'null'],
        agentHint: base.agentHint || 'Accepts any JSON-serializable value.',
      }
    case 'DYNAMIC':
      return {
        ...base,
        type: 'object',
        additionalProperties: true,
        dynamic: { resolved: false },
        agentHint: 'Call weavz.$schema(...) with refresher context to resolve nested fields before execution.',
      }
    default:
      return { ...base, type: 'string' }
  }
}

function isRequiredFromAgent(prop: SerializedIntegrationProperty): boolean {
  return prop.required === true && prop.defaultValue === undefined
}

function fileInputSchema(base: CodeModePropertySchema): CodeModePropertySchema {
  return {
    ...base,
    type: ['string', 'object'],
    additionalProperties: false,
    requiresOneOf: ['base64', 'url', 'data', 'content'],
    properties: {
      base64: { weavzType: 'FILE_BASE64', displayName: 'Base64 content', required: false, type: 'string' },
      url: { weavzType: 'FILE_URL', displayName: 'File URL', required: false, type: 'string' },
      data: { weavzType: 'FILE_DATA', displayName: 'File data', required: false, type: ['string', 'object'], additionalProperties: true },
      content: { weavzType: 'FILE_CONTENT', displayName: 'File content', required: false, type: ['string', 'object'], additionalProperties: true },
      filename: { weavzType: 'FILE_FILENAME', displayName: 'Filename', required: false, type: 'string' },
      mimeType: { weavzType: 'FILE_MIME_TYPE', displayName: 'MIME type', required: false, type: 'string' },
      contentType: { weavzType: 'FILE_CONTENT_TYPE', displayName: 'Content type', required: false, type: 'string' },
      extension: { weavzType: 'FILE_EXTENSION', displayName: 'Extension', required: false, type: 'string' },
    },
    agentHint: 'Pass a data URL, valid base64 content, an HTTP(S) URL, or an object with one of base64, url, data, or content plus optional filename and MIME metadata. Do not pass local filesystem paths such as /Users/...; actions cannot read local disk paths.',
  }
}

function withStaticOptions(schema: CodeModePropertySchema, prop: SerializedIntegrationProperty): CodeModePropertySchema {
  const options = prop.options?.options || []
  if (options.length === 0) return schema
  return {
    ...schema,
    enum: options.map((option) => option.value),
    options,
  }
}

function inferStaticOptionType(prop: SerializedIntegrationProperty): string | string[] {
  const values = prop.options?.options?.map((option) => option.value) || []
  const types = [...new Set(values.map(jsonTypeName))]
  if (types.length === 0) return 'string'
  return types.length === 1 ? types[0] : types
}

function jsonTypeName(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function optionsLookup(
  alias: string,
  actionName: string,
  propName: string,
  prop: SerializedIntegrationProperty,
): CodeModePropertySchema['optionsLookup'] {
  return {
    helper: `weavz.$options(${JSON.stringify(alias)}, ${JSON.stringify(actionName)}, ${JSON.stringify(propName)}, context)`,
    refreshers: prop.refreshers || [],
    refreshOnSearch: prop.refreshOnSearch === true,
  }
}

function serializeDynamicProps(value: unknown): Record<string, SerializedIntegrationProperty> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const result: Record<string, SerializedIntegrationProperty> = {}
  for (const [name, prop] of Object.entries(value as Record<string, unknown>)) {
    result[name] = serializeProperty(prop)
  }
  return result
}

function collectSchemaValidationIssues(
  input: Record<string, unknown>,
  properties: Record<string, CodeModePropertySchema>,
): CodeModeSchemaValidationIssue[] {
  const issues: CodeModeSchemaValidationIssue[] = []
  for (const [name, schema] of Object.entries(properties)) {
    collectValueSchemaIssues(input[name], schema, name, issues)
  }
  return issues
}

function collectValueSchemaIssues(
  value: unknown,
  schema: CodeModePropertySchema,
  path: string,
  issues: CodeModeSchemaValidationIssue[],
): void {
  if (value === undefined || value === null) {
    if (schema.required) issues.push({ type: 'missing', path })
    return
  }

  if (schema.enum && schema.enum.length > 0 && !schema.enum.some((option) => valuesEqual(option, value))) {
    issues.push({ type: 'invalidEnum', path, value, allowed: schema.enum })
  }

  if (schema.type && !valueMatchesType(value, schema.type)) {
    issues.push({ type: 'invalidType', path, expected: schema.type, actual: jsonTypeName(value) })
    return
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push({ type: 'tooSmall', path, minimum: schema.minimum, actual: value })
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push({ type: 'tooLarge', path, maximum: schema.maximum, actual: value })
    }
  }

  if (typeof value === 'string' && schema.maxLength !== undefined && Array.from(value).length > schema.maxLength) {
    issues.push({ type: 'tooLong', path, maximum: schema.maxLength, actual: Array.from(value).length })
  }

  if (schemaAllowsType(schema, 'object') && schema.properties && isRecord(value)) {
    if (schema.additionalProperties === false) {
      const expectedKeys = new Set(Object.keys(schema.properties))
      const unknownKeys = Object.keys(value).filter((key) => !expectedKeys.has(key))
      if (unknownKeys.length > 0) issues.push({ type: 'unknown', path, keys: unknownKeys })
    }
    if (schema.requiresOneOf?.length && !schema.requiresOneOf.some((key) => value[key] !== undefined && value[key] !== null && value[key] !== '')) {
      issues.push({ type: 'missingOneOf', path, keys: schema.requiresOneOf })
    }
    for (const [childName, childSchema] of Object.entries(schema.properties)) {
      collectValueSchemaIssues(value[childName], childSchema, `${path}.${childName}`, issues)
    }
  }

  if (schemaAllowsType(schema, 'array') && Array.isArray(value) && schema.items) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      issues.push({ type: 'tooShort', path, minimum: schema.minItems, actual: value.length })
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      issues.push({ type: 'tooLong', path, maximum: schema.maxItems, actual: value.length })
    }
    value.forEach((item, index) => {
      collectValueSchemaIssues(item, schema.items as CodeModePropertySchema, `${path}[${index}]`, issues)
    })
  }
}

function schemaAllowsType(schema: CodeModePropertySchema, type: string): boolean {
  const expected = schema.type
  if (!expected) return false
  return Array.isArray(expected) ? expected.includes(type) : expected === type
}

function valueMatchesType(value: unknown, expected: string | string[]): boolean {
  const expectedTypes = Array.isArray(expected) ? expected : [expected]
  const actual = jsonTypeName(value)
  return expectedTypes.includes(actual)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  return JSON.stringify(a) === JSON.stringify(b)
}

function formatSchemaValidationIssues(issues: CodeModeSchemaValidationIssue[]): string {
  const parts = issues.map((issue) => {
    switch (issue.type) {
      case 'missing':
        return `missing required nested key "${issue.path}"`
      case 'missingOneOf':
        return `missing one of ${issue.keys.map((key) => `"${issue.path}.${key}"`).join(', ')}`
      case 'unknown':
        return issue.keys.length === 1
          ? `unknown nested key "${issue.path}.${issue.keys[0]}"`
          : `unknown nested keys ${issue.keys.map((key) => `"${issue.path}.${key}"`).join(', ')}`
      case 'invalidType':
        return `invalid type for "${issue.path}". Expected: ${formatExpectedType(issue.expected)}; received: ${issue.actual}`
      case 'invalidEnum':
        return `invalid value ${formatValue(issue.value)} for "${issue.path}". Allowed: ${issue.allowed.map(formatValue).join(', ')}`
      case 'tooSmall':
        return `"${issue.path}" must be at least ${issue.minimum}; received ${issue.actual}`
      case 'tooLarge':
        return `"${issue.path}" must be at most ${issue.maximum}; received ${issue.actual}`
      case 'tooShort':
        return `"${issue.path}" must contain at least ${issue.minimum} item(s); received ${issue.actual}`
      case 'tooLong':
        return `"${issue.path}" must contain at most ${issue.maximum} item(s) or characters; received ${issue.actual}`
    }
  })
  return `Schema validation failed: ${parts.join('; ')}.`
}

function formatExpectedType(expected: string | string[]): string {
  return Array.isArray(expected) ? expected.join(' | ') : expected
}

function formatValue(value: unknown): string {
  const formatted = JSON.stringify(value)
  return formatted === undefined ? String(value) : formatted
}
