import type { IntegrationMetadata, SerializedIntegrationProperty, IntegrationActionMetadata } from '@weavz/core/integrations'
import type { McpServerTool } from '@weavz/core/db'
import { codeSafeName } from './code-names'
import { toolInputVisibilityKey } from './input-visibility'

// ============================================================================
// TypeScript Declaration Generator for Code-Mode MCP
// ============================================================================

export type DeclarationDetail = 'full' | 'signatures'

export type SafeDestinationStub = {
  destination_type: string
  destination_stub: string
  locked_field: string
}

const CODE_MODE_FILE_INPUT_TYPE = 'string | { base64: string; filename?: string; mimeType?: string; contentType?: string; extension?: string } | { url: string; filename?: string; mimeType?: string; contentType?: string; extension?: string } | { data: string | Record<string, unknown>; filename?: string; mimeType?: string; contentType?: string; extension?: string } | { content: string | Record<string, unknown>; filename?: string; mimeType?: string; contentType?: string; extension?: string }'

const LOCAL_COMPUTER_INTEGRATIONS = new Set([
  'local-computer-control',
  'local-computer-control-agent',
  'agent-local-computer-control',
  'agent-local-computer-ai',
])

function normalizeKnownIntegrationName(integrationName: string): string {
  if (integrationName === 'agent-local-computer-control') return 'local-computer-control'
  if (integrationName === 'agent-local-computer-ai') return 'local-computer-control-agent'
  return integrationName
}

/**
 * Explicit return contracts for core utility actions whose output shapes are stable.
 * Other integrations fall back to sample-data inference or unknown.
 */
const KNOWN_ACTION_RETURN_TYPES: Record<string, Record<string, string>> = {
  'local-computer-control': {
    start_session: 'LocalComputerReadiness',
    ensure_connected: 'LocalComputerReadiness',
    session_status: 'LocalComputerReadiness',
    snapshot: 'LocalComputerSnapshot',
    observe: 'LocalComputerObservation',
    screenshot: 'LocalComputerScreenshot',
    list_targets: '{ ok: true; targets: LocalComputerTarget[]; targetScope: "app_window" | "display" }',
    activate_target: 'LocalComputerOperationResult & { target?: LocalComputerTarget; frontmost?: boolean }',
    focus_ref: 'LocalComputerOperationResult',
    press_ref: 'LocalComputerOperationResult',
    set_text_ref: 'LocalComputerOperationResult',
    select_ref: 'LocalComputerOperationResult',
    scroll_ref: 'LocalComputerOperationResult',
    move_mouse: 'LocalComputerOperationResult',
    click: 'LocalComputerOperationResult',
    drag: 'LocalComputerOperationResult',
    type: 'LocalComputerOperationResult',
    press_key: 'LocalComputerOperationResult',
    scroll: 'LocalComputerOperationResult',
    wait: 'LocalComputerOperationResult',
    wait_for: 'LocalComputerOperationResult & { condition?: LocalComputerWaitCondition["condition"]; attempts?: number; timeoutSeconds?: number }',
    run_steps: 'LocalComputerRunStepsResult',
    request_human: 'LocalComputerReadiness',
    resume: 'LocalComputerReadiness',
    end_session: 'LocalComputerReadiness & { released?: boolean }',
  },
  'local-computer-control-agent': {
    start_session: 'LocalComputerReadiness',
    ensure_connected: 'LocalComputerReadiness',
    session_status: 'LocalComputerReadiness',
    snapshot: 'LocalComputerSnapshot',
    observe: 'LocalComputerObservation',
    screenshot: 'LocalComputerScreenshot',
    list_targets: '{ ok: true; targets: LocalComputerTarget[]; targetScope: "app_window" | "display" }',
    activate_target: 'LocalComputerOperationResult & { target?: LocalComputerTarget; frontmost?: boolean }',
    focus_ref: 'LocalComputerOperationResult',
    press_ref: 'LocalComputerOperationResult',
    set_text_ref: 'LocalComputerOperationResult',
    select_ref: 'LocalComputerOperationResult',
    scroll_ref: 'LocalComputerOperationResult',
    move_mouse: 'LocalComputerOperationResult',
    click: 'LocalComputerOperationResult',
    drag: 'LocalComputerOperationResult',
    type: 'LocalComputerOperationResult',
    press_key: 'LocalComputerOperationResult',
    scroll: 'LocalComputerOperationResult',
    wait: 'LocalComputerOperationResult',
    wait_for: 'LocalComputerOperationResult & { condition?: LocalComputerWaitCondition["condition"]; attempts?: number; timeoutSeconds?: number }',
    run_steps: 'LocalComputerRunStepsResult',
    request_human: 'LocalComputerReadiness',
    resume: 'LocalComputerReadiness',
    end_session: 'LocalComputerReadiness & { released?: boolean }',
    act: 'LocalComputerAgentTaskResult',
    plan: 'LocalComputerAgentPlan',
    observe_goal: '{ candidates: Array<{ ref?: string; description: string; suggestedOp: string; confidence: "low" | "medium" | "high" }>; warnings: string[]; observation: LocalComputerObservation }',
    extract_from_screen: '{ summary: string; data: unknown; confidence: "low" | "medium" | "high"; warnings: string[]; observationId?: string }',
    run_recipe: '{ ok: boolean; results: Array<Record<string, unknown>> }',
    stop_task: '{ stopped: true; requiresHuman: true; currentState: LocalComputerReadiness; message: string }',
  },
  'weavz-dynamic-dashboard': {
    profile_data: '{ datasets: Array<{ id: string; label: string; rowCount: number; sampledRows: number; fieldCount: number; fields: Array<{ name: string; kind: string; nonNullCount: number; nullCount: number; uniqueCount: number; examples: unknown[]; sensitive?: boolean }>; warnings: string[]; candidateDimensions: string[]; candidateMetrics: string[]; candidateTimeFields: string[] }>; suggestions: Array<{ widgetType: string; datasetId: string; title: string; confidence: number; fields: Record<string, string | string[]>; reason: string }>; warnings: string[]; stats: Record<string, unknown> }',
    suggest_dashboard: '{ spec: DynamicDashboardSpec; profile: unknown; warnings: string[] }',
    validate_dashboard: '{ valid: boolean; blockingIssues: string[]; repairHints: string[]; warnings: string[]; stats: { widgetCount: number; datasetCount: number } }',
    render_dashboard: 'DynamicDashboardEnvelope',
  },
  openai: {
    ask_json: '{ json: Record<string, unknown> | unknown[] | string | number | boolean | null; rawText: string; parsed: true; outputFormat: "json"; producedBy: string; attempts: number; schemaProvided: boolean }',
  },
  'ai-toolkit': {
    ask_json: '{ json: Record<string, unknown> | unknown[] | string | number | boolean | null; rawText: string; parsed: true; outputFormat: "json"; producedBy: string; attempts: number; schemaProvided: boolean }',
  },
  'web-reader': {
    fetch_as_markdown: '{ url: string; status: number; content: string; format: "markdown"; contentLength: number; emptyContent: boolean; warning?: string }',
    fetch_as_text: '{ url: string; status: number; content: string; format: "text"; contentLength: number; emptyContent: boolean; warning?: string }',
    extract_links: '{ url: string; status: number; links: Array<{ url: string; text: string }>; count: number }',
    extract_structured_data: '{ url: string; status: number; jsonLd: unknown[]; metaTags: Record<string, string>; openGraph: Record<string, string>; title: string }',
    fetch_multiple: '{ results: Array<{ url: string; status: number; content: string | null; contentLength: number; emptyContent: boolean; error: string | null; warning?: string }>; count: number; emptyCount: number; warnings: string[]; format: "text" | "markdown" }',
  },
  deepseek: {
    ask_deepseek: 'string',
    ask_json: '{ json: Record<string, unknown> | unknown[] | string | number | boolean | null; rawText: string; parsed: true; outputFormat: "json"; producedBy: string; attempts: number; schemaProvided: boolean }',
  },
  storage: {
    read_file: '{ content: string | null; contentEncoding?: "utf8" | "base64"; exists: boolean }',
    write_file: '{ success: true; path: string; contentEncoding: "utf8" | "base64" }',
    delete_file: '{ success: true; path: string }',
    list_files: '{ files: string[]; count: number }',
    get_download_url: '{ url: string; path: string; expiresInSeconds: number }',
  },
  'kv-store': {
    put: '{ success: true; key: string }',
    get: '{ key: string; value: unknown; exists: boolean }',
    delete: '{ success: true; key: string }',
    add_to_list: '{ success: true; key: string; length: number }',
    remove_from_list: '{ success: true; key: string; removed: number }',
  },
  'data-transformer': {
    transform_json: '{ success: true; output: Record<string, unknown> }',
    merge_objects: '{ success: true; result: Record<string, unknown>; mergedCount: number } | { success: false; error: string }',
    filter_array: '{ success: true; filtered: unknown[]; originalCount: number; filteredCount: number }',
    batch_array: '{ success: true; batches: unknown[][]; batchCount: number; itemCount: number }',
  },
  datetime: {
    parse_date: '{ success: true; iso: string; timestamp: number; year: number; month: number; day: number; hour: number; minute: number; second: number; timezone: string } | { success: false; error: string }',
    format_date: '{ success: true; formatted: string; timezone: string } | { success: false; error: string }',
    date_math: '{ success: true; result: string; timestamp: number; operation: "add" | "subtract"; amount: number; unit: "seconds" | "minutes" | "hours" | "days" | "weeks" | "months" | "years"; timezone: string } | { success: false; error: string }',
    is_business_hours: '{ success: true; isBusinessHours: boolean; day: number; hour: number; timezone: string; config: { startHour: number; endHour: number; workDays: number[] } } | { success: false; error: string }',
  },
  'hash-encode': {
    hash: '{ success: true; hash: string; algorithm: "sha256" | "sha1"; encoding: "hex" | "base64" } | { success: false; error: string }',
    encode: '{ success: true; encoded: string; encoding: "base64" | "url" | "hex" } | { success: false; error: string }',
    decode: '{ success: true; decoded: string; encoding: "base64" | "url" | "hex" } | { success: false; error: string }',
    generate_uuid: '{ success: true; uuid: string } | { success: true; uuids: string[]; count: number } | { success: false; error: string }',
  },
}

const KNOWN_ACTION_INPUT_TYPES: Record<string, Record<string, Record<string, string>>> = {
  'local-computer-control': {
    press_key: {
      modifiers: 'Array<"cmd" | "command" | "shift" | "option" | "alt" | "control" | "ctrl">',
    },
    drag: {
      path: 'LocalComputerCoordinate[]',
    },
    run_steps: {
      steps: 'LocalComputerStep[]',
    },
    wait_for: {
      condition: 'LocalComputerWaitCondition["condition"]',
    },
  },
  'local-computer-control-agent': {
    press_key: {
      modifiers: 'Array<"cmd" | "command" | "shift" | "option" | "alt" | "control" | "ctrl">',
    },
    drag: {
      path: 'LocalComputerCoordinate[]',
    },
    run_steps: {
      steps: 'LocalComputerStep[]',
    },
    wait_for: {
      condition: 'LocalComputerWaitCondition["condition"]',
    },
    act: {
      allowedCapabilities: 'LocalComputerAgentCapability[]',
      evidenceMode: '"summary" | "final_observation"',
    },
    run_recipe: {
      recipe: 'LocalComputerAgentRecipe',
    },
  },
  'agent-browser': {
    fill_form: {
      fields: 'Array<{ target: string; type?: "textbox" | "checkbox" | "radio" | "combobox" | string; value: unknown }>',
    },
  },
  'agent-browser-ai': {
    fill_form: {
      fields: 'Array<{ target: string; type?: "textbox" | "checkbox" | "radio" | "combobox" | string; value: unknown }>',
    },
  },
  'agent-browser-stealth': {
    fill_form: {
      fields: 'Array<{ target: string; type?: "textbox" | "checkbox" | "radio" | "combobox" | string; value: unknown }>',
    },
  },
  'agent-browser-stealth-ai': {
    fill_form: {
      fields: 'Array<{ target: string; type?: "textbox" | "checkbox" | "radio" | "combobox" | string; value: unknown }>',
    },
  },
  'web-reader': {
    fetch_multiple: {
      urls: 'string[]',
    },
  },
}

/**
 * Maps integration property types to TypeScript type strings
 */
function propTypeToTs(
  prop: SerializedIntegrationProperty,
  context?: { integrationName: string; actionName: string; propName: string },
): string {
  if (context) {
    const known = KNOWN_ACTION_INPUT_TYPES[normalizeKnownIntegrationName(context.integrationName)]?.[context.actionName]?.[context.propName]
    if (known) return known
  }

  switch (prop.type) {
    case 'SHORT_TEXT':
    case 'LONG_TEXT':
    case 'SECRET_TEXT':
    case 'DATE_TIME':
      return 'string'
    case 'FILE':
      return 'WeavzFileInput'
    case 'NUMBER':
      return 'number'
    case 'CHECKBOX':
      return 'boolean'
    case 'STATIC_DROPDOWN':
      if (prop.options?.options && prop.options.options.length > 0) {
        return prop.options.options
          .map((o) => JSON.stringify(o.value))
          .join(' | ')
      }
      return 'string'
    case 'DROPDOWN':
      return 'string'
    case 'MULTI_SELECT_DROPDOWN':
    case 'STATIC_MULTI_SELECT_DROPDOWN':
      return 'string[]'
    case 'OBJECT':
      if (prop.properties && Object.keys(prop.properties).length > 0) {
        return generateObjectType(prop.properties)
      }
      return 'Record<string, unknown>'
    case 'ARRAY':
      if (prop.properties && Object.keys(prop.properties).length > 0) {
        return `Array<${generateObjectType(prop.properties)}>`
      }
      return 'unknown[]'
    case 'JSON':
    case 'DYNAMIC':
      return 'Record<string, unknown>'
    default:
      return 'string'
  }
}

function generateObjectType(properties: Record<string, SerializedIntegrationProperty>): string {
  const fields = Object.entries(properties).map(([name, prop]) => {
    const optional = !prop.required ? '?' : ''
    return `    ${name}${optional}: ${propTypeToTs(prop)}`
  })
  return `{\n${fields.join('\n')}\n  }`
}

function generateJsDoc(prop: SerializedIntegrationProperty, name: string, detail: DeclarationDetail = 'full'): string {
  if (detail === 'signatures') return ''
  const lines: string[] = []
  if (prop.description) lines.push(prop.description)
  if (prop.type === 'DROPDOWN' || prop.type === 'MULTI_SELECT_DROPDOWN') {
    lines.push(`Use weavz.$options('<alias>', '<action>', '${name}') to discover valid values.`)
  }
  if (prop.type === 'DYNAMIC') {
    lines.push('Use weavz.$schema(<alias>, <action>, context) with refresher values to resolve this property before execution.')
  }
  if (prop.type === 'JSON') {
    lines.push('Accepts any JSON-serializable value; use weavz.$schema(...) when the expected shape is unclear.')
  }
  if (prop.type === 'FILE') {
    lines.push('Do not pass local filesystem paths; provide a data URL, valid base64 content, inline file object, or HTTP(S) URL.')
  }
  if (prop.refreshers && prop.refreshers.length > 0) {
    lines.push(`Depends on: ${prop.refreshers.join(', ')}`)
  }
  if (prop.defaultValue !== undefined) {
    lines.push(`@default ${JSON.stringify(prop.defaultValue)}`)
  }
  if (lines.length === 0) return ''
  if (lines.length === 1) return `  /** ${lines[0]} */\n`
  return `  /**\n${lines.map((l) => `   * ${l}`).join('\n')}\n   */\n`
}

function hiddenInputsHint(hiddenInputs: Set<string>): string {
  if (hiddenInputs.size === 0) return ''
  return `Preconfigured by Weavz; do not ask the user for or send these fields: ${Array.from(hiddenInputs).sort().join(', ')}.`
}

export function safeDestinationStubForTool(
  tool: Pick<McpServerTool, 'integrationName' | 'integrationAlias' | 'actionName'>,
  hiddenInputs: Set<string>,
): SafeDestinationStub | null {
  if (tool.integrationName === 'slack' && tool.actionName === 'send_channel_message' && hiddenInputs.has('channel')) {
    return {
      destination_type: 'slack_channel',
      destination_stub: 'configured_slack_channel',
      locked_field: 'channel',
    }
  }
  return null
}

function safeDestinationHint(stub: SafeDestinationStub | null): string {
  if (!stub) return ''
  return `Destination: ${stub.destination_stub} (${stub.destination_type}); the real ${stub.locked_field} value is locked by Weavz.`
}

export function generateCodeModeHelpersDeclaration(): string {
  return [
    'declare namespace weavz {',
    '  /** Metadata-backed schema probe. Use before broad, dynamic, or uncertain inputs; does not execute the action. */',
    '  function $schema(alias: string, action: string, context?: Record<string, unknown>): Promise<Record<string, unknown>>',
    '  /** Metadata-backed input validation probe. Merges defaults/partials, reports issues, and does not execute the action. */',
    '  function $validate(alias: string, action: string, input?: Record<string, unknown>): Promise<Record<string, unknown>>',
    '  /** Dropdown option probe. Pass refresher context when the property depends on other fields. */',
    '  function $options(alias: string, action: string, prop: string, context?: Record<string, unknown>): Promise<{ options: Array<{ label: string; value: unknown }> }>',
    '}',
    '',
  ].join('\n')
}

/**
 * Generate TypeScript declarations for one integration alias's actions that are available on the server.
 */
export function generateIntegrationDeclarations(
  alias: string,
  metadata: IntegrationMetadata,
  serverTools: McpServerTool[],
  hiddenInputsByTool: Map<string, Set<string>> = new Map(),
  actionNames?: Set<string>,
  options: { includeHelpers?: boolean; detail?: DeclarationDetail } = {},
): string {
  const pieceTools = serverTools.filter((t) => (
    t.integrationAlias === alias
    && (!actionNames || actionNames.has(t.actionName))
  ))
  if (pieceTools.length === 0) return ''
  const detail = options.detail || 'full'
  const includeHelpers = options.includeHelpers !== false

  const lines: string[] = []
  lines.push(`// TypeScript declarations for alias ${alias}`)
  lines.push(`// App: ${metadata.displayName} (${metadata.name})`)
  lines.push(`// Available actions on this MCP server`)
  lines.push('')
  if (includeHelpers) {
    lines.push(generateCodeModeHelpersDeclaration().trimEnd())
  }
  if (metadata.name === 'weavz-dynamic-dashboard') {
    lines.push([
      '  type DynamicDashboardDataset = { id: string; label?: string; data: unknown; source?: { alias?: string; action?: string; description?: string }; role?: "primary" | "comparison" | "baseline" | "target" | "detail" | "reference" }',
      '  type DynamicDashboardWidgetType = "metric" | "comparison_metric" | "table" | "bar" | "grouped_bar" | "stacked_bar" | "line" | "multi_line" | "area" | "pie" | "donut" | "scatter" | "histogram" | "heatmap" | "timeline" | "list" | "text" | "json" | "alert"',
      '  type DynamicDashboardSpec = { layout: { sections: Array<{ id: string; title?: string; columns: number; widgetIds: string[] }>; columns?: number }; widgets: Array<{ id: string; type: DynamicDashboardWidgetType; title: string; datasetId?: string; compareDatasetId?: string; dimension?: string; metric?: string; metrics?: string[]; timeField?: string; groupBy?: string; data?: Array<Record<string, unknown>>; value?: unknown; delta?: number; deltaPercent?: number; format?: "number" | "currency" | "percent" | "date" | "text" }>; filters?: unknown[]; formatting?: Record<string, unknown> }',
      '  type DynamicDashboardEnvelope = { type: "weavz.dynamic_dashboard"; version: string; title: string; description?: string; summary: string; datasets: unknown[]; spec: DynamicDashboardSpec; warnings: string[]; stats: Record<string, unknown> }',
    ].join('\n'))
  }
  if (LOCAL_COMPUTER_INTEGRATIONS.has(metadata.name)) {
    lines.push([
      '  type LocalComputerCoordinate = { x: number; y: number } | [number, number]',
      '  type LocalComputerWaitCondition = { condition: "app_active" | "window_title_contains" | "element_exists" | "element_focused" | "element_enabled" | "text_present" | "screen_stable" | "dialog_present"; observationId?: string; ref?: string; text?: string; bundleIdentifier?: string; applicationName?: string; timeoutSeconds?: number }',
      '  type LocalComputerStepExtras = { delayMs?: number; waitUntil?: LocalComputerWaitCondition }',
      '  type LocalComputerStep =',
      '    | ({ op: "snapshot"; params?: { sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "observe"; params?: { includeScreenshot?: boolean; quality?: number; targetRef?: string; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "screenshot"; params?: { quality?: number; fullResolution?: boolean; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "list_targets"; params?: { sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "activate_target"; params: { targetRef: string; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "focus_ref"; params: { observationId: string; ref: string; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "press_ref"; params: { observationId: string; ref: string; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "set_text_ref"; params: { observationId: string; ref: string; text: string; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "select_ref"; params: { observationId: string; ref: string; selection?: "select" | "check" | "uncheck" | "toggle" | "expand" | "collapse"; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "scroll_ref"; params: { observationId: string; ref: string; deltaX?: number; deltaY?: number; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "move_mouse"; params: { x: number; y: number; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "click"; params: { x: number; y: number; button?: "left" | "right" | "middle"; doubleClick?: boolean; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "drag"; params: { path: LocalComputerCoordinate[]; durationMs?: number; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "type"; params: { text: string; submit?: boolean; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "press_key"; params: { key: string; modifiers?: Array<"cmd" | "command" | "shift" | "option" | "alt" | "control" | "ctrl">; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "scroll"; params?: { deltaX?: number; deltaY?: number; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "wait"; params?: { seconds?: number; sessionId?: string } } & LocalComputerStepExtras)',
      '    | ({ op: "wait_for"; params: LocalComputerWaitCondition & { sessionId?: string } } & LocalComputerStepExtras)',
      '  type LocalComputerSignedInCompanion = { available: boolean; deviceId?: string; name?: string; platform?: "macos"; lastSeenAt?: string | null }',
      '  type LocalComputerReadiness = { sessionId: string; platform: "macos"; targetScope: "app_window" | "display"; connectionState: "connected" | "waiting_for_connection" | "disconnected" | "revoked" | "unavailable"; ready: boolean; nextAction: "proceed" | "grant_permissions" | "local_confirmation" | "start_session" | "open_signed_in_companion" | "run_local_companion"; handoffState?: "agent" | "user" | "paused" | "revoked"; localRunnerCommand?: string; localRunnerUrl?: string; localRunnerCommandRole?: "setup_recovery_fallback"; oneTimeFallbackCommand?: string; oneTimeFallbackUrl?: string; localRunnerConnected?: boolean; lastSeenAt?: string | null; connectedAt?: string | null; disconnectReason?: string | null; permissions?: Record<string, unknown> | null; missingPermissions?: string[]; capabilities?: Record<string, unknown> | null; deviceInfo?: Record<string, unknown> | null; localTargetPolicy?: { accessMode?: "selected_applications" | "all_applications" | "full_computer"; targetScope?: "app_window" | "display"; allowAllApplications?: boolean; selectedApplicationCount?: number; selectedHighRiskApplicationCount?: number; allowsHighRiskApplications?: boolean; autoPauseOnFocusLoss?: boolean; capabilities?: Record<"gui" | "browser_dom" | "shell" | "files" | "clipboard" | "app_management" | "full_display" | "full_computer" | string, boolean> } | null; signedInCompanion?: LocalComputerSignedInCompanion; userReclaimLock?: boolean; requiresLocalConfirmation?: boolean; instruction?: string }',
      '  type LocalComputerElement = { ref: string; observationId: string; role?: string; subrole?: string; label?: string; bounds?: { x: number; y: number; width: number; height: number }; actions?: Array<"press" | "focus" | "set_text" | "select" | "scroll" | "confirm" | "cancel" | "raise" | "show_menu" | string>; settable?: string[]; state?: Record<string, unknown>; safetyFlags?: { secure?: boolean; sensitive?: boolean } }',
      '  type LocalComputerTarget = { targetRef: string; bundleIdentifier: string; applicationName: string; targetScope: "app" | "window"; allowed: boolean; blockedReason?: string; processIdentifier?: number; windowId?: number; windowTitle?: string }',
      '  type LocalComputerScreenshot = { mimeType: string; width?: number; height?: number; imageContent: string; url?: string; coordinateSpace?: "window" | "screen"; originX?: number; originY?: number; screenBounds?: { x: number; y: number; width: number; height: number }; display?: Record<string, unknown>; captureBackend?: string }',
      '  type LocalComputerSnapshot = { platform: "macos"; observationId?: string; targetScope: "app_window" | "display"; targetAllowed: boolean; frontmostApplication?: { localizedName?: string; bundleIdentifier?: string; processIdentifier?: number; blocked?: boolean }; targetApplication?: { localizedName?: string; bundleIdentifier?: string; processIdentifier?: number; requested?: boolean; blocked?: boolean }; target?: LocalComputerTarget; window?: Record<string, unknown>; focusedElement?: LocalComputerElement | Record<string, unknown>; cursor?: { x: number; y: number }; display?: Record<string, unknown>; elements?: LocalComputerElement[]; warnings?: string[]; redacted: boolean; timestamp: string }',
      '  type LocalComputerObservation = LocalComputerSnapshot & { observationId: string; screenshot?: LocalComputerScreenshot }',
      '  type LocalComputerOperationResult = { ok?: boolean; [key: string]: unknown }',
      '  type LocalComputerRunStepsResult = { ok: boolean; results: Array<{ index: number; op: LocalComputerStep["op"]; ok: true; result: LocalComputerOperationResult } | { index: number; op: LocalComputerStep["op"]; ok: false; error: string }>; finalSnapshot?: LocalComputerSnapshot; finalScreenshot?: LocalComputerScreenshot; finalScreenshotError?: string }',
      '  type LocalComputerAgentCapability = "gui" | "browser_dom" | "shell" | "files" | "clipboard" | "app_management" | "full_display" | "full_computer" | string',
      '  type LocalComputerAgentRecipeStep =',
      '    | LocalComputerStep',
      '    | ({ op: "shell_exec"; params: { command: string; cwd?: string; timeoutSeconds?: number } } & LocalComputerStepExtras)',
      '    | ({ op: "file_list"; params?: { path?: string; limit?: number } } & LocalComputerStepExtras)',
      '    | ({ op: "file_read"; params: { path: string } } & LocalComputerStepExtras)',
      '    | ({ op: "file_write"; params: { path: string; content: string; append?: boolean } } & LocalComputerStepExtras)',
      '    | ({ op: "clipboard_read"; params?: Record<string, never> } & LocalComputerStepExtras)',
      '    | ({ op: "clipboard_write"; params: { text: string } } & LocalComputerStepExtras)',
      '  type LocalComputerAgentRecipe = { allowedCapabilities?: LocalComputerAgentCapability[]; steps: LocalComputerAgentRecipeStep[] }',
      '  type LocalComputerAgentTaskResult = { done: boolean; blocked: boolean; requiresHuman: boolean; steps: Array<Record<string, unknown>>; currentState: LocalComputerReadiness; message?: string; summary?: string; finalObservation?: LocalComputerObservation }',
      '  type LocalComputerAgentPlan = { summary: string; capabilitiesNeeded: string[]; riskLevel: "low" | "medium" | "high"; steps: Array<{ description: string; preferredAdapter: "native_ax" | "vision_gui" | "browser_dom" | "shell" | "files" | "clipboard" | "human"; requiredCapability?: string; confirmationRequired: boolean }>; warnings: string[]; currentState: LocalComputerReadiness; observation?: LocalComputerObservation | null }',
    ].join('\n'))
  }
  lines.push(`declare namespace weavz {`)
  lines.push(`  namespace ${codeSafeName(alias)} {`)
  if (pieceTools.some((tool) => actionHasVisibleFileInput(metadata.actions[tool.actionName], hiddenInputsByTool.get(toolInputVisibilityKey(tool))))) {
    lines.push(`    type WeavzFileInput = ${CODE_MODE_FILE_INPUT_TYPE}`)
  }

  for (const tool of pieceTools) {
    const action = metadata.actions[tool.actionName]
    if (!action) continue

    const fallbackHiddenInputs = new Set(Object.keys((tool.inputDefaults as Record<string, unknown>) || {}))
    const hiddenInputs = hiddenInputsByTool.get(toolInputVisibilityKey(tool)) || fallbackHiddenInputs
    const destinationStub = safeDestinationStubForTool(tool, hiddenInputs)
    const inputType = generateActionInputType(metadata.name, tool.actionName, action, hiddenInputs, detail)
    const docLines = [
      detail === 'full' ? action.description : '',
      hiddenInputsHint(hiddenInputs),
      safeDestinationHint(destinationStub),
    ].filter((line): line is string => Boolean(line))
    const jsDoc = docLines.length === 0
      ? ''
      : docLines.length === 1
        ? `    /** ${docLines[0]} */\n`
        : `    /**\n${docLines.map(line => `     * ${line}`).join('\n')}\n     */\n`
    const returnType = getActionReturnType(metadata.name, tool.actionName, action)

    lines.push(jsDoc + `    function ${codeSafeName(tool.actionName)}(input: ${inputType}): Promise<${returnType}>`)
  }

  lines.push(`  }`)
  lines.push(`}`)
  lines.push('')

  return lines.join('\n')
}

function generateActionInputType(
  integrationName: string,
  actionName: string,
  action: IntegrationActionMetadata,
  hiddenInputs: Set<string>,
  detail: DeclarationDetail = 'full',
): string {
  const props = Object.entries(action.props).filter(
    ([name]) => !hiddenInputs.has(name)
  )

  if (props.length === 0) return '{}'

  const fields = props.map(([name, prop]) => {
    const jsDoc = generateJsDoc(prop, name, detail)
    const optional = !prop.required ? '?' : ''
    return `${jsDoc}    ${name}${optional}: ${propTypeToTs(prop, { integrationName, actionName, propName: name })}`
  })

  return `{\n${fields.join('\n')}\n  }`
}

function actionHasVisibleFileInput(
  action: IntegrationActionMetadata | undefined,
  hiddenInputs?: Set<string>,
): boolean {
  if (!action) return false
  return Object.entries(action.props || {}).some(([name, prop]) => (
    !hiddenInputs?.has(name) && propertyHasFileInput(prop)
  ))
}

function propertyHasFileInput(prop: SerializedIntegrationProperty): boolean {
  if (prop.type === 'FILE') return true
  if ((prop.type === 'ARRAY' || prop.type === 'OBJECT') && prop.properties) {
    return Object.values(prop.properties).some(propertyHasFileInput)
  }
  return false
}

function getActionReturnType(
  integrationName: string,
  actionName: string,
  action: IntegrationActionMetadata,
): string {
  const outputSchema = (action as IntegrationActionMetadata & { outputSchema?: unknown }).outputSchema
  if (outputSchema !== undefined) return outputSchemaToTs(outputSchema)

  const known = KNOWN_ACTION_RETURN_TYPES[normalizeKnownIntegrationName(integrationName)]?.[actionName]
  if (known) return known

  const sampleData = (action as IntegrationActionMetadata & { sampleData?: unknown }).sampleData
  if (sampleData !== undefined) return sampleValueToTs(sampleData)

  return 'unknown'
}

function sampleValueToTs(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    if (value.length === 0) return 'unknown[]'
    return `${sampleValueToTs(value[0])}[]`
  }
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'object':
      return sampleObjectToTs(value as Record<string, unknown>)
    default:
      return 'unknown'
  }
}

function sampleObjectToTs(value: Record<string, unknown>): string {
  const entries = Object.entries(value)
  if (entries.length === 0) return 'Record<string, unknown>'
  return `{ ${entries.map(([key, child]) => `${JSON.stringify(key)}: ${sampleValueToTs(child)}`).join('; ')} }`
}

function outputSchemaToTs(schema: unknown): string {
  if (!schema || typeof schema !== 'object') return 'unknown'
  const record = schema as Record<string, unknown>

  if (Array.isArray(record.enum) && record.enum.length > 0) {
    return record.enum.map((value) => JSON.stringify(value)).join(' | ')
  }

  const unionSchemas = Array.isArray(record.oneOf)
    ? record.oneOf
    : Array.isArray(record.anyOf)
      ? record.anyOf
      : null
  if (unionSchemas) {
    return unionSchemas.map(outputSchemaToTs).join(' | ')
  }

  if (Array.isArray(record.type)) {
    return record.type.map((type) => outputSchemaToTs({ ...record, type })).join(' | ')
  }

  switch (record.type) {
    case 'string':
      return 'string'
    case 'number':
    case 'integer':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'null':
      return 'null'
    case 'array':
      return `${outputSchemaToTs(record.items)}[]`
    case 'object':
      return outputObjectSchemaToTs(record)
    default:
      if (record.properties && typeof record.properties === 'object') {
        return outputObjectSchemaToTs(record)
      }
      return 'unknown'
  }
}

function outputObjectSchemaToTs(schema: Record<string, unknown>): string {
  const properties = schema.properties
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
    return 'Record<string, unknown>'
  }

  const required = new Set(Array.isArray(schema.required)
    ? schema.required.filter((key): key is string => typeof key === 'string')
    : []
  )
  const fields = Object.entries(properties as Record<string, unknown>).map(([key, child]) => {
    const optional = required.has(key) ? '' : '?'
    return `${JSON.stringify(key)}${optional}: ${outputSchemaToTs(child)}`
  })

  return fields.length > 0 ? `{ ${fields.join('; ')} }` : 'Record<string, unknown>'
}

/**
 * Generate compact tool summary for the weavz_search meta-tool.
 * Groups tools by integration with action names and descriptions.
 */
export function generateToolSummary(
  serverTools: McpServerTool[],
  metadataMap: Map<string, IntegrationMetadata>,
  hiddenInputsByTool: Map<string, Set<string>> = new Map(),
): string {
  const byAlias = new Map<string, { integrationName: string; actions: Array<{ signature: string; description: string }> }>()

  for (const tool of serverTools) {
    const entry = byAlias.get(tool.integrationAlias) || { integrationName: tool.integrationName, actions: [] }
    const meta = metadataMap.get(tool.integrationName)
    const action = meta?.actions[tool.actionName]
    const fallbackHiddenInputs = new Set(Object.keys((tool.inputDefaults as Record<string, unknown>) || {}))
    const hiddenInputs = hiddenInputsByTool.get(toolInputVisibilityKey(tool)) || fallbackHiddenInputs
    const destinationStub = safeDestinationStubForTool(tool, hiddenInputs)
    entry.actions.push({
      signature: action
        ? generateCompactActionSignature(tool.actionName, action, hiddenInputs)
        : `${codeSafeName(tool.actionName)}({})`,
      description: [
        action?.description || tool.description || '',
        hiddenInputsHint(hiddenInputs),
        safeDestinationHint(destinationStub),
      ].filter(Boolean).join(' '),
    })
    byAlias.set(tool.integrationAlias, entry)
  }

  if (byAlias.size === 0) return ''

  const lines: string[] = []
  lines.push('Code Mode guidance:')
  lines.push('- For multi-capability tasks, start with one no-argument `weavz_search` call or one broad query describing the capabilities you need instead of searching one app at a time.')
  lines.push('- `weavz_search` accepts no args or `{ query: "..." }`; use `query`, not `code`. Use `weavz_execute` for JavaScript.')
  lines.push('- Use aliases from this list. Code Mode namespaces are `weavz.<alias>`; Tool Mode names are `<alias>__<action>`.')
  lines.push('- Read multiple APIs in one call with `weavz_read_api({ aliases: ["alias", ...] })`; pass `actions` to keep declarations focused. `weavz_read_api` takes aliases only.')
  lines.push('- Compose related reads, transforms, and safe intermediate work into one execution when sensible. Split or expect approval for externally visible side effects.')
  lines.push('- Follow each alias description and action description below for integration-specific sequencing, safety, batching, and output handling.')
  lines.push('- When building markdown, prompts, or reports in JavaScript, prefer arrays plus `.join("\\n")`, helper functions, and JSON.stringify over nested or escaped backtick template strings.')
  lines.push('Runtime helpers inside `weavz_execute`: use `weavz.$schema(alias, action, context?)`, `weavz.$validate(alias, action, input)`, and `weavz.$options(alias, action, prop, context?)` when inputs are dynamic or uncertain.')
  lines.push('')
  for (const [alias, { integrationName, actions }] of byAlias) {
    const meta = metadataMap.get(integrationName)
    const displayName = meta?.displayName || integrationName
    lines.push(`## ${alias} — ${displayName}`)
    lines.push(`Alias: \`${alias}\` | Namespace: \`weavz.${codeSafeName(alias)}\` | App: ${displayName} (\`${integrationName}\`)`)
    if (meta?.description) lines.push(`Description: ${meta.description}`)
    lines.push('')
    for (const a of actions) {
      const desc = a.description ? ` — ${a.description}` : ''
      lines.push(`- \`${a.signature}\`${desc}`)
    }
    lines.push('')
  }

  return lines.join('\n')
}

function generateCompactActionSignature(
  actionName: string,
  action: IntegrationActionMetadata,
  hiddenInputs: Set<string>,
): string {
  const params = Object.entries(action.props)
    .filter(([name]) => !hiddenInputs.has(name))
    .map(([name, prop]) => {
      const optional = prop.required && prop.defaultValue === undefined ? '' : '?'
      return `${formatParamName(name)}${optional}: ${propTypeToCompactTs(prop)}`
    })

  if (params.length === 0) return `${codeSafeName(actionName)}({})`
  return `${codeSafeName(actionName)}({ ${params.join(', ')} })`
}

function formatParamName(name: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name)
}

function propTypeToCompactTs(prop: SerializedIntegrationProperty): string {
  switch (prop.type) {
    case 'SHORT_TEXT':
    case 'LONG_TEXT':
    case 'SECRET_TEXT':
    case 'DATE_TIME':
    case 'DROPDOWN':
      return 'string'
    case 'FILE':
      return 'file'
    case 'NUMBER':
      return 'number'
    case 'CHECKBOX':
      return 'boolean'
    case 'STATIC_DROPDOWN':
      if (prop.options?.options && prop.options.options.length > 0) {
        return prop.options.options.map((o) => JSON.stringify(o.value)).join(' | ')
      }
      return 'string'
    case 'MULTI_SELECT_DROPDOWN':
    case 'STATIC_MULTI_SELECT_DROPDOWN':
      return 'string[]'
    case 'ARRAY':
      return 'array'
    case 'OBJECT':
    case 'JSON':
    case 'DYNAMIC':
      return 'object'
    default:
      return 'string'
  }
}
