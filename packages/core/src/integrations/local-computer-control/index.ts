import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { sanitizeComputerIntent, stripComputerIntentFields } from '@weavz/computer-core'
import { createComputerControlClient } from '../../lib/computer-control/client'

type HandoffState = 'agent' | 'user' | 'paused' | 'revoked'
type ConnectionState = 'connected' | 'waiting_for_connection' | 'disconnected' | 'revoked' | 'unavailable'

interface ComputerControlActionConfig {
  workerUrl?: string
  secret?: string
  workerBinding?: { fetch: (request: Request) => Promise<Response> }
  sessionId?: string
  localRunnerUrl?: string
  localRunnerCommand?: string
  localRunnerCommandRole?: 'setup_recovery_fallback'
  connectionState?: ConnectionState
  localRunnerConnected?: boolean
  localRunnerConnectedAt?: string | null
  localRunnerLastSeenAt?: string | null
  localRunnerDisconnectReason?: string | null
  localRunnerInfo?: Record<string, unknown> | null
  permissions?: Record<string, unknown> | null
  capabilities?: Record<string, unknown> | null
  deviceInfo?: Record<string, unknown> | null
  localTargetPolicy?: Record<string, unknown> | null
  signedInCompanion?: {
    available: boolean
    deviceId?: string
    name?: string
    platform?: 'macos'
    lastSeenAt?: string | null
  }
  userReclaimLock?: boolean
  requiresLocalConfirmation?: boolean
  recoveryInstruction?: string
  handoffState?: HandoffState
  released?: boolean
  platform?: 'macos'
  targetScope?: 'app_window' | 'display'
  headers?: HeadersInit
}

interface ComputerActionContext {
  propsValue: Record<string, unknown>
  files?: {
    write: (file: {
      fileName: string
      data: ArrayBuffer | Uint8Array | string
      contentType?: string
    }) => Promise<string>
  }
}

const sessionIdProp = Property.ShortText({
  displayName: 'Session ID',
  description: 'Target a specific local computer session. Omit to use the auto-managed session for this end user.',
  required: false,
})
const intentProp = Property.ShortText({
  displayName: 'Intent caption',
  description: 'Optional short caption shown to the local user while the operation runs, for example "Opening LinkedIn". Do not include secrets, credentials, personal data, raw URLs, or tokens.',
  required: false,
})
const MAX_RUN_STEPS = 50
const DIRECT_OPS = new Set([
  'snapshot',
  'observe',
  'screenshot',
  'list_targets',
  'activate_target',
  'focus_ref',
  'press_ref',
  'set_text_ref',
  'select_ref',
  'scroll_ref',
  'move_mouse',
  'click',
  'drag',
  'type',
  'press_key',
  'scroll',
  'wait',
  'wait_for',
])

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, min), max)
}

function objectParams(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function isFiniteCoordinate(value: unknown): boolean {
  return Number.isFinite(Number(value))
}

function isCoordinatePoint(value: unknown): boolean {
  if (Array.isArray(value) && value.length >= 2) return isFiniteCoordinate(value[0]) && isFiniteCoordinate(value[1])
  return !!(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && isFiniteCoordinate((value as Record<string, unknown>).x)
    && isFiniteCoordinate((value as Record<string, unknown>).y)
  )
}

function validateDesktopOpParams(op: string, params: Record<string, unknown>): string | null {
  if (op === 'observe') {
    if (params.quality !== undefined && !isFiniteCoordinate(params.quality)) return 'observe quality must be a number'
    if (params.includeScreenshot !== undefined && typeof params.includeScreenshot !== 'boolean') return 'observe includeScreenshot must be a boolean'
    if (params.targetRef !== undefined && typeof params.targetRef !== 'string') return 'observe targetRef must be a string from list_targets'
  }
  if (op === 'activate_target') {
    return typeof params.targetRef === 'string' && params.targetRef.length > 0 ? null : 'activate_target requires targetRef'
  }
  if (op === 'focus_ref' || op === 'press_ref' || op === 'select_ref' || op === 'scroll_ref') {
    const refError = validateRefParams(op, params)
    if (refError) return refError
  }
  if (op === 'set_text_ref') {
    const refError = validateRefParams(op, params)
    if (refError) return refError
    if (typeof params.text !== 'string') return 'set_text_ref requires text'
    if (params.text.length > 2_000) return 'set_text_ref text is too long'
  }
  if (op === 'select_ref' && params.selection !== undefined) {
    const allowed = new Set(['select', 'check', 'uncheck', 'toggle', 'expand', 'collapse'])
    if (typeof params.selection !== 'string' || !allowed.has(params.selection)) return 'select_ref selection is invalid'
  }
  if (op === 'scroll_ref') {
    if (params.deltaX !== undefined && !isFiniteCoordinate(params.deltaX)) return 'scroll_ref deltaX must be a number'
    if (params.deltaY !== undefined && !isFiniteCoordinate(params.deltaY)) return 'scroll_ref deltaY must be a number'
  }
  if (op === 'wait_for') return validateWaitForParams(params)
  if (op === 'move_mouse' || op === 'click') {
    return isFiniteCoordinate(params.x) && isFiniteCoordinate(params.y) ? null : `${op} requires finite x and y coordinates`
  }
  if (op === 'drag') {
    const path = params.path
    if (!Array.isArray(path)) return 'drag requires path to be an array'
    if (path.length < 2) return 'drag requires at least two path points'
    if (path.length > 100) return 'drag supports at most 100 path points'
    return path.every(isCoordinatePoint) ? null : 'drag path entries must be coordinate pairs or { x, y } objects'
  }
  if (op === 'type') {
    if (typeof params.text !== 'string') return 'type requires text'
    return params.text.length <= 2_000 ? null : 'type text is too long'
  }
  if (op === 'press_key') return typeof params.key === 'string' && params.key.length > 0 ? null : 'press_key requires key'
  if (op === 'scroll') {
    if (params.deltaX !== undefined && !isFiniteCoordinate(params.deltaX)) return 'scroll deltaX must be a number'
    if (params.deltaY !== undefined && !isFiniteCoordinate(params.deltaY)) return 'scroll deltaY must be a number'
  }
  if (op === 'wait' && params.seconds !== undefined && !isFiniteCoordinate(params.seconds)) return 'wait seconds must be a number'
  if (op === 'screenshot' && params.quality !== undefined && !isFiniteCoordinate(params.quality)) return 'screenshot quality must be a number'
  return null
}

function validateRefParams(op: string, params: Record<string, unknown>): string | null {
  if (typeof params.observationId !== 'string' || params.observationId.length === 0) return `${op} requires observationId`
  if (typeof params.ref !== 'string' || params.ref.length === 0) return `${op} requires ref`
  return null
}

function validateWaitForParams(params: Record<string, unknown>): string | null {
  const condition = params.condition
  if (typeof condition !== 'string' || condition.length === 0) return 'wait_for requires condition'
  const allowed = new Set(['app_active', 'window_title_contains', 'element_exists', 'element_focused', 'element_enabled', 'text_present', 'screen_stable', 'dialog_present'])
  if (!allowed.has(condition)) return 'wait_for condition is invalid'
  if (params.timeoutSeconds !== undefined && !isFiniteCoordinate(params.timeoutSeconds)) return 'wait_for timeoutSeconds must be a number'
  if (condition.startsWith('element_')) {
    if (typeof params.observationId !== 'string' || params.observationId.length === 0) return `${condition} requires observationId`
    if (typeof params.ref !== 'string' || params.ref.length === 0) return `${condition} requires ref`
  }
  if ((condition === 'window_title_contains' || condition === 'text_present' || condition === 'dialog_present') && typeof params.text !== 'string') {
    return `${condition} requires text`
  }
  return null
}

function validateRunSteps(value: unknown): Array<{ op: string; params?: Record<string, unknown>; delayMs?: number; waitUntil?: Record<string, unknown> }> {
  if (!Array.isArray(value)) throw new Error('run_steps requires steps to be an array.')
  if (value.length > MAX_RUN_STEPS) throw new Error(`run_steps supports at most ${MAX_RUN_STEPS} steps.`)
  return value.map((step, index) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      throw new Error(`run_steps step ${index + 1} must be an object.`)
    }
    const item = step as Record<string, unknown>
    if (typeof item.op !== 'string' || !DIRECT_OPS.has(item.op)) {
      throw new Error(`run_steps step ${index + 1} uses an unsupported operation.`)
    }
    const params = stripComputerIntentFields(objectParams(item.params))
    const validationError = validateDesktopOpParams(item.op, params)
    if (validationError) throw new Error(`run_steps step ${index + 1}: ${validationError}.`)
    if (item.delayMs !== undefined && !isFiniteCoordinate(item.delayMs)) {
      throw new Error(`run_steps step ${index + 1}: delayMs must be a number.`)
    }
    let waitUntil: Record<string, unknown> | undefined
    if (item.waitUntil !== undefined) {
      waitUntil = objectParams(item.waitUntil)
      if (waitUntil !== item.waitUntil) throw new Error(`run_steps step ${index + 1}: waitUntil must be an object.`)
      const waitError = validateWaitForParams(waitUntil)
      if (waitError) throw new Error(`run_steps step ${index + 1} waitUntil: ${waitError}.`)
    }
    return {
      op: item.op,
      params,
      ...(item.delayMs !== undefined ? { delayMs: Number(item.delayMs) } : {}),
      ...(waitUntil ? { waitUntil } : {}),
    }
  })
}

function missingPermissionNames(permissions: Record<string, unknown> | null | undefined): string[] {
  const missing: string[] = []
  const screenRecording = permissions?.screenRecording
  const accessibility = permissions?.accessibility
  if (screenRecording !== 'granted') missing.push('Screen & System Audio Recording')
  if (accessibility !== 'granted') missing.push('Accessibility')
  return missing
}

function actionContext(context: unknown): ComputerActionContext {
  return context as ComputerActionContext
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function localComputerReadinessOutput(cfg: ComputerControlActionConfig, sessionId: string): Record<string, unknown> {
  const connectionState = cfg.connectionState ?? 'waiting_for_connection'
  const missingPermissions = connectionState === 'connected' ? missingPermissionNames(cfg.permissions) : []
  const needsLocalConfirmation = cfg.requiresLocalConfirmation === true || cfg.userReclaimLock === true
  const ready = connectionState === 'connected'
    && cfg.handoffState !== 'revoked'
    && !needsLocalConfirmation
    && missingPermissions.length === 0
  const nextAction = ready
    ? 'proceed'
    : needsLocalConfirmation
      ? 'local_confirmation'
      : missingPermissions.length > 0
        ? 'grant_permissions'
      : (connectionState === 'revoked' || connectionState === 'unavailable'
        ? 'start_session'
        : cfg.signedInCompanion?.available
          ? 'open_signed_in_companion'
          : 'run_local_companion')
  return {
    sessionId,
    platform: cfg.platform ?? 'macos',
    targetScope: cfg.targetScope ?? 'app_window',
    connectionState,
    ready,
    nextAction,
    handoffState: cfg.handoffState,
    localRunnerConnected: cfg.localRunnerConnected === true,
    localRunnerUrl: cfg.localRunnerUrl,
    localRunnerCommand: cfg.localRunnerCommand,
    localRunnerCommandRole: cfg.localRunnerCommand ? 'setup_recovery_fallback' : undefined,
    oneTimeFallbackUrl: cfg.localRunnerUrl,
    oneTimeFallbackCommand: cfg.localRunnerCommand,
    lastSeenAt: cfg.localRunnerLastSeenAt ?? null,
    connectedAt: cfg.localRunnerConnectedAt ?? null,
    disconnectReason: cfg.localRunnerDisconnectReason ?? null,
    localRunnerInfo: cfg.localRunnerInfo ?? null,
    permissions: cfg.permissions ?? null,
    missingPermissions,
    capabilities: cfg.capabilities ?? null,
    deviceInfo: cfg.deviceInfo ?? null,
    localTargetPolicy: cfg.localTargetPolicy ?? null,
    signedInCompanion: cfg.signedInCompanion ?? { available: false },
    userReclaimLock: cfg.userReclaimLock === true,
    requiresLocalConfirmation: needsLocalConfirmation,
    instruction: ready
      ? 'The local computer companion is connected. Desktop actions can proceed.'
      : cfg.recoveryInstruction ?? (needsLocalConfirmation
        ? 'The local user has control on their Mac. Wait for local confirmation before resuming agent desktop actions.'
        : missingPermissions.length > 0
          ? `Ask the local user to grant ${missingPermissions.join(' and ')} in the Weavz Local Computer Control companion, then call ensure_connected again.`
        : cfg.signedInCompanion?.available
          ? 'Open Weavz Local Computer Control on the signed-in Mac, turn on "Allow Weavz to control this computer", then call ensure_connected again.'
          : 'Ask the local user to sign in to Weavz Local Computer Control, grant permissions, and turn on local access. Use the one-time command only as a setup or recovery fallback, then call ensure_connected before desktop actions.'),
  }
}

export function getComputerRunner(context: unknown) {
  const props = actionContext(context).propsValue
  const cfg = props.__computerControlConfig as ComputerControlActionConfig | undefined
  if (!cfg) throw new Error('Local Computer Control is not configured on this deployment.')
  const client = createComputerControlClient({
    workerUrl: cfg.workerUrl,
    secret: cfg.secret,
    workerBinding: cfg.workerBinding,
    headers: cfg.headers,
  })
  if (!client) throw new Error('Local Computer Control is not configured on this deployment.')
  if (!cfg.sessionId) throw new Error('No active local computer session was found. Start a session first or omit sessionId on an action that can create one.')
  return {
    cfg,
    sessionId: cfg.sessionId,
    client,
    async op(op: string, params: Record<string, unknown> = {}, options: { intent?: unknown } = {}): Promise<Record<string, any>> {
      const result = await client.op(cfg.sessionId as string, op, stripComputerIntentFields(params), {
        intent: sanitizeComputerIntent(options.intent),
      })
      if (result.status !== 200) {
        const message = result.body?.error || `Computer op '${op}' failed (${result.status})`
        throw new Error(message)
      }
      return (result.body ?? {}) as Record<string, any>
    },
  }
}

const startSessionAction = createAction({
  name: 'start_session',
  displayName: 'Start Session',
  description: 'Start a user-approved local computer control session. The local Mac companion owns the allowed apps and scope. Prefer the signed-in Weavz Local Computer Control app; the returned command is a one-time fallback for setup or recovery. Call ensure_connected before control actions.',
  requireAuth: false,
  props: {},
  async run(context) {
    const { cfg, sessionId } = getComputerRunner(context)
    return {
      ...localComputerReadinessOutput(cfg, sessionId),
      sessionId,
      experimental: true,
      message: cfg.signedInCompanion?.available
        ? 'Weavz Local Computer Control is signed in on this Mac. Keep the app open, turn on local access, then call ensure_connected before desktop actions.'
        : 'Sign in to the Weavz Local Computer Control app and grant permissions. If the app is not signed in yet, use the one-time companion command as a fallback, then call ensure_connected before desktop actions.',
    }
  },
})

const ensureConnectedAction = createAction({
  name: 'ensure_connected',
  displayName: 'Ensure Connected',
  description: 'Preflight local computer readiness. If nextAction is grant_permissions, ask the local user to use the companion permission buttons and retry; if local_confirmation, wait for the local confirmation before acting.',
  requireAuth: false,
  props: {
    timeoutSeconds: Property.Number({
      displayName: 'Timeout seconds',
      description: 'How long to wait for the local companion before returning recovery instructions. Defaults to 8 seconds.',
      required: false,
      defaultValue: 8,
    }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    const { cfg, sessionId } = getComputerRunner(context)
    return localComputerReadinessOutput(cfg, sessionId)
  },
})

const sessionStatusAction = createAction({
  name: 'session_status',
  displayName: 'Session Status',
  description: 'Get the current local computer session state, permissions, capabilities, and companion status.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    const { cfg, client, sessionId } = getComputerRunner(context)
    const state = await client.getState(sessionId).catch(() => null)
    const body = state?.body ?? {}
    const liveCfg: ComputerControlActionConfig = {
      ...cfg,
      handoffState: body.handoffState ?? cfg.handoffState,
      connectionState: body.localRunnerConnectionState ?? cfg.connectionState,
      localRunnerConnected: body.localRunnerConnected ?? cfg.localRunnerConnected,
      localRunnerConnectedAt: body.localRunnerConnectedAt ?? cfg.localRunnerConnectedAt,
      localRunnerLastSeenAt: body.localRunnerLastSeenAt ?? cfg.localRunnerLastSeenAt,
      localRunnerDisconnectReason: body.localRunnerDisconnectReason ?? cfg.localRunnerDisconnectReason,
      localRunnerInfo: body.localRunnerInfo ?? cfg.localRunnerInfo,
      permissions: body.permissions ?? cfg.permissions,
      capabilities: body.capabilities ?? cfg.capabilities,
      deviceInfo: body.deviceInfo ?? cfg.deviceInfo,
      localTargetPolicy: body.localTargetPolicy ?? cfg.localTargetPolicy,
      userReclaimLock: body.userReclaimLock ?? cfg.userReclaimLock,
    }
    return localComputerReadinessOutput(liveCfg, sessionId)
  },
})

const snapshotAction = createAction({
  name: 'snapshot',
  displayName: 'Snapshot',
  description: 'Capture sanitized local target metadata and compact semantic element refs when available. Use observe for screenshot plus richer Mac UI semantics.',
  requireAuth: false,
  props: { intent: intentProp, sessionId: sessionIdProp },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('snapshot', {}, { intent: props.intent })
  },
})

const observeAction = createAction({
  name: 'observe',
  displayName: 'Observe',
  description: 'Observe the selected Mac target with an agent-optimized screenshot, app/window metadata, focused element, cursor, display transform, and normalized accessibility element refs. Pass targetRef from list_targets to inspect an approved running app/window without activating it. Prefer observe before semantic ref actions.',
  requireAuth: false,
  props: {
    includeScreenshot: Property.Checkbox({ displayName: 'Include screenshot', required: false, defaultValue: true }),
    quality: Property.Number({ displayName: 'JPEG quality', description: '1-100. Defaults to 60.', required: false, defaultValue: 60 }),
    targetRef: Property.ShortText({ displayName: 'Target ref', description: 'Optional targetRef returned by list_targets. Use it to observe a locally approved app/window without bringing it frontmost.', required: false }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('observe', {
      includeScreenshot: props.includeScreenshot,
      quality: Math.round(clampNumber(props.quality, 60, 1, 100)),
      targetRef: props.targetRef,
    }, {
      intent: props.intent,
    })
  },
})

const screenshotAction = createAction({
  name: 'screenshot',
  displayName: 'Screenshot',
  description: 'Take an agent-optimized screenshot of the selected local target. App/window sessions capture the selected window; display sessions require local confirmation.',
  requireAuth: false,
  props: {
    quality: Property.Number({ displayName: 'JPEG quality', description: '1-100. Defaults to 60.', required: false, defaultValue: 60 }),
    fullResolution: Property.Checkbox({ displayName: 'Full resolution', required: false, defaultValue: false }),
    saveToFilesystem: Property.Checkbox({ displayName: 'Save to Filesystem', description: 'Also write the screenshot to Filesystem and return a URL.', required: false, defaultValue: false }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const quality = Math.round(clampNumber(actionContext(context).propsValue.quality, 60, 1, 100))
    const result = await getComputerRunner(context).op('screenshot', {
      quality,
      fullResolution: actionContext(context).propsValue.fullResolution,
    }, {
      intent: actionContext(context).propsValue.intent,
    })
    const imageContent = typeof result.imageContent === 'string'
      ? result.imageContent
      : (typeof result.base64 === 'string' ? result.base64 : undefined)
    const mimeType = typeof result.mimeType === 'string' ? result.mimeType : 'image/jpeg'
    if (!imageContent) return result
    const output: Record<string, unknown> = {
      mimeType,
      width: typeof result.width === 'number' ? result.width : undefined,
      height: typeof result.height === 'number' ? result.height : undefined,
      imageContent,
    }
    for (const key of ['coordinateSpace', 'originX', 'originY', 'screenBounds']) {
      if (result[key] !== undefined) output[key] = result[key]
    }
    const files = actionContext(context).files
    if (actionContext(context).propsValue.saveToFilesystem === true && files?.write) {
      output.url = await files.write({
        fileName: `local-computer-screenshot-${Date.now()}.jpg`,
        data: base64ToBytes(imageContent),
        contentType: mimeType,
      })
    }
    return output
  },
})

const listTargetsAction = createAction({
  name: 'list_targets',
  displayName: 'List Targets',
  description: 'List locally approved Mac app/window targets the agent can request. Use this before activate_target instead of Spotlight or Finder.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    return getComputerRunner(context).op('list_targets', {})
  },
})

const activateTargetAction = createAction({
  name: 'activate_target',
  displayName: 'Activate Target',
  description: 'Launch or focus a locally approved Mac app/window target returned by list_targets, then verify it is frontmost. Blocked targets require local user handling.',
  requireAuth: false,
  props: {
    targetRef: Property.ShortText({ displayName: 'Target ref', description: 'targetRef returned by list_targets.', required: true }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('activate_target', { targetRef: props.targetRef }, { intent: props.intent })
  },
})

const observationIdProp = Property.ShortText({
  displayName: 'Observation ID',
  description: 'observationId returned by observe or snapshot. Re-observe after navigation, focus changes, or stale-ref errors.',
  required: true,
})

const elementRefProp = Property.ShortText({
  displayName: 'Element ref',
  description: 'Element ref returned by observe or snapshot.',
  required: true,
})

const focusRefAction = createAction({
  name: 'focus_ref',
  displayName: 'Focus Element',
  description: 'Focus an observed Mac UI element by ref. The companion re-resolves and verifies the element before acting.',
  requireAuth: false,
  props: {
    observationId: observationIdProp,
    ref: elementRefProp,
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('focus_ref', { observationId: props.observationId, ref: props.ref }, { intent: props.intent })
  },
})

const pressRefAction = createAction({
  name: 'press_ref',
  displayName: 'Press Element',
  description: 'Press an observed Mac UI control by ref using Accessibility when possible, with bounded coordinate fallback only for the same verified element.',
  requireAuth: false,
  props: {
    observationId: observationIdProp,
    ref: elementRefProp,
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('press_ref', { observationId: props.observationId, ref: props.ref }, { intent: props.intent })
  },
})

const setTextRefAction = createAction({
  name: 'set_text_ref',
  displayName: 'Set Text Element',
  description: 'Set text in an observed editable, non-secure Mac UI field. Secure/password-like fields are rejected and should use request_human.',
  requireAuth: false,
  props: {
    observationId: observationIdProp,
    ref: elementRefProp,
    text: Property.LongText({ displayName: 'Text', required: true }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('set_text_ref', {
      observationId: props.observationId,
      ref: props.ref,
      text: props.text,
    }, {
      intent: props.intent,
    })
  },
})

const selectRefAction = createAction({
  name: 'select_ref',
  displayName: 'Select Element',
  description: 'Select, toggle, expand, or collapse an observed Mac UI element by ref when supported.',
  requireAuth: false,
  props: {
    observationId: observationIdProp,
    ref: elementRefProp,
    selection: Property.StaticDropdown({
      displayName: 'Selection',
      required: false,
      defaultValue: 'select',
      options: {
        options: [
          { label: 'Select', value: 'select' },
          { label: 'Check', value: 'check' },
          { label: 'Uncheck', value: 'uncheck' },
          { label: 'Toggle', value: 'toggle' },
          { label: 'Expand', value: 'expand' },
          { label: 'Collapse', value: 'collapse' },
        ],
      },
    }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    const params = {
      observationId: props.observationId,
      ref: props.ref,
      selection: props.selection ?? 'select',
    }
    const validationError = validateDesktopOpParams('select_ref', params)
    if (validationError) throw new Error(validationError)
    return getComputerRunner(context).op('select_ref', params, {
      intent: props.intent,
    })
  },
})

const scrollRefAction = createAction({
  name: 'scroll_ref',
  displayName: 'Scroll Element',
  description: 'Scroll an observed Mac scroll area, list, table, or control by ref. Falls back to bounded wheel input over the verified element when needed.',
  requireAuth: false,
  props: {
    observationId: observationIdProp,
    ref: elementRefProp,
    deltaX: Property.Number({ displayName: 'Delta X', required: false, defaultValue: 0 }),
    deltaY: Property.Number({ displayName: 'Delta Y', required: false, defaultValue: 600 }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('scroll_ref', {
      observationId: props.observationId,
      ref: props.ref,
      deltaX: props.deltaX,
      deltaY: props.deltaY,
    }, {
      intent: props.intent,
    })
  },
})

const clickAction = createAction({
  name: 'click',
  displayName: 'Click',
  description: 'Click bounded coordinates inside the selected local target.',
  requireAuth: false,
  props: {
    x: Property.Number({ displayName: 'X', description: 'X coordinate in screenshot/display space.', required: true }),
    y: Property.Number({ displayName: 'Y', description: 'Y coordinate in screenshot/display space.', required: true }),
    button: Property.StaticDropdown({
      displayName: 'Button',
      required: false,
      defaultValue: 'left',
      options: { options: [{ label: 'Left', value: 'left' }, { label: 'Right', value: 'right' }, { label: 'Middle', value: 'middle' }] },
    }),
    doubleClick: Property.Checkbox({ displayName: 'Double click', required: false, defaultValue: false }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('click', {
      x: props.x,
      y: props.y,
      button: props.button,
      doubleClick: props.doubleClick,
    }, {
      intent: props.intent,
    })
  },
})

const moveMouseAction = createAction({
  name: 'move_mouse',
  displayName: 'Move Mouse',
  description: 'Move the cursor to bounded coordinates inside the selected local target without clicking.',
  requireAuth: false,
  props: {
    x: Property.Number({ displayName: 'X', description: 'X coordinate in screenshot/display space.', required: true }),
    y: Property.Number({ displayName: 'Y', description: 'Y coordinate in screenshot/display space.', required: true }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('move_mouse', { x: props.x, y: props.y }, { intent: props.intent })
  },
})

const dragAction = createAction({
  name: 'drag',
  displayName: 'Drag',
  description: 'Drag the mouse along a bounded path of screenshot/display coordinates inside the selected local target.',
  requireAuth: false,
  props: {
    path: Property.Json({
      displayName: 'Path',
      description: 'Array of coordinate pairs or objects, for example [{ "x": 120, "y": 180 }, { "x": 360, "y": 180 }].',
      required: true,
    }),
    durationMs: Property.Number({ displayName: 'Duration milliseconds', description: 'Optional total drag duration. Defaults to 400 ms.', required: false, defaultValue: 400 }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('drag', {
      path: props.path,
      durationMs: props.durationMs,
    }, {
      intent: props.intent,
    })
  },
})

const typeAction = createAction({
  name: 'type',
  displayName: 'Type',
  description: 'Type text into the focused field. Secure fields and terminal/admin targets are rejected by the local companion.',
  requireAuth: false,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    submit: Property.Checkbox({ displayName: 'Submit with Enter', required: false, defaultValue: false }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('type', { text: props.text, submit: props.submit }, { intent: props.intent })
  },
})

const pressKeyAction = createAction({
  name: 'press_key',
  displayName: 'Press Key',
  description: 'Press a key or key chord in the selected local target. Supports Enter, Escape, Tab, Space, arrows, Home, End, PageUp, PageDown, Delete, function keys F1-F12, letters, digits, and common punctuation.',
  requireAuth: false,
  props: {
    key: Property.ShortText({ displayName: 'Key', description: 'Examples: Enter, Escape, Tab, ArrowDown, a.', required: true }),
    modifiers: Property.Array({ displayName: 'Modifiers', description: 'Optional modifiers such as cmd, shift, option, control.', required: false }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('press_key', { key: props.key, modifiers: props.modifiers }, { intent: props.intent })
  },
})

const scrollAction = createAction({
  name: 'scroll',
  displayName: 'Scroll',
  description: 'Scroll inside the selected local target.',
  requireAuth: false,
  props: {
    deltaX: Property.Number({ displayName: 'Delta X', required: false, defaultValue: 0 }),
    deltaY: Property.Number({ displayName: 'Delta Y', required: false, defaultValue: 600 }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('scroll', { deltaX: props.deltaX, deltaY: props.deltaY }, { intent: props.intent })
  },
})

const waitAction = createAction({
  name: 'wait',
  displayName: 'Wait',
  description: 'Wait for a short amount of time or for the local companion to settle after a UI change.',
  requireAuth: false,
  props: {
    seconds: Property.Number({ displayName: 'Seconds', required: false, defaultValue: 1 }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getComputerRunner(context).op('wait', {
      seconds: clampNumber(actionContext(context).propsValue.seconds, 1, 0, 30),
    }, {
      intent: actionContext(context).propsValue.intent,
    })
  },
})

const waitForAction = createAction({
  name: 'wait_for',
  displayName: 'Wait For',
  description: 'Wait for a Mac UI condition such as app_active, element_exists, element_focused, text_present, window_title_contains, dialog_present, or screen_stable. Prefer this over blind sleeps.',
  requireAuth: false,
  props: {
    condition: Property.StaticDropdown({
      displayName: 'Condition',
      required: true,
      options: {
        options: [
          { label: 'App active', value: 'app_active' },
          { label: 'Window title contains', value: 'window_title_contains' },
          { label: 'Element exists', value: 'element_exists' },
          { label: 'Element focused', value: 'element_focused' },
          { label: 'Element enabled', value: 'element_enabled' },
          { label: 'Text present', value: 'text_present' },
          { label: 'Dialog present', value: 'dialog_present' },
          { label: 'Screen stable', value: 'screen_stable' },
        ],
      },
    }),
    observationId: Property.ShortText({ displayName: 'Observation ID', required: false }),
    ref: Property.ShortText({ displayName: 'Element ref', required: false }),
    text: Property.ShortText({ displayName: 'Text', required: false }),
    bundleIdentifier: Property.ShortText({ displayName: 'Bundle identifier', required: false }),
    applicationName: Property.ShortText({ displayName: 'Application name', required: false }),
    timeoutSeconds: Property.Number({ displayName: 'Timeout seconds', required: false, defaultValue: 8 }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    const params = {
      condition: props.condition,
      observationId: props.observationId,
      ref: props.ref,
      text: props.text,
      bundleIdentifier: props.bundleIdentifier,
      applicationName: props.applicationName,
      timeoutSeconds: clampNumber(props.timeoutSeconds, 8, 0.1, 30),
    }
    const validationError = validateWaitForParams(params)
    if (validationError) throw new Error(validationError)
    return getComputerRunner(context).op('wait_for', params, { intent: props.intent })
  },
})

const runStepsAction = createAction({
  name: 'run_steps',
  displayName: 'Run Steps',
  description: 'Run up to 50 deterministic desktop operations in one session round trip. Supports semantic ref actions, per-step delayMs, and per-step waitUntil conditions. Returns per-step ok/result/error entries and can include a final observation or screenshot.',
  requireAuth: false,
  props: {
    steps: Property.Json({ displayName: 'Steps', description: '[{ "op": "observe" }, { "op": "press_ref", "params": { "observationId": "...", "ref": "..." }, "delayMs": 150 }]', required: true }),
    stopOnError: Property.Checkbox({ displayName: 'Stop on error', required: false, defaultValue: true }),
    includeFinalSnapshot: Property.Checkbox({ displayName: 'Include final snapshot', required: false, defaultValue: false }),
    includeFinalScreenshot: Property.Checkbox({ displayName: 'Include final screenshot', required: false, defaultValue: false }),
    intent: intentProp,
    sessionId: sessionIdProp,
  },
  async run(context) {
    const props = actionContext(context).propsValue
    return getComputerRunner(context).op('run_steps', {
      steps: validateRunSteps(props.steps),
      stopOnError: props.stopOnError,
      includeFinalSnapshot: props.includeFinalSnapshot,
      includeFinalScreenshot: props.includeFinalScreenshot,
    }, {
      intent: props.intent,
    })
  },
})

const requestHumanAction = createAction({
  name: 'request_human',
  displayName: 'Request Human Takeover',
  description: 'Hand control to the local user for login, MFA, sensitive prompts, or manual review.',
  requireAuth: false,
  props: {
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    const { cfg, sessionId } = getComputerRunner(context)
    return {
      ...localComputerReadinessOutput({ ...cfg, handoffState: cfg.handoffState ?? 'user' }, sessionId),
      sessionId,
      message: 'The local user has control on their Mac. Call resume after the user has completed the manual step.',
    }
  },
})

const resumeAction = createAction({
  name: 'resume',
  displayName: 'Resume Agent Control',
  description: 'Request agent control again. If the local user reclaimed control, local confirmation is required.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    const { cfg, sessionId } = getComputerRunner(context)
    return localComputerReadinessOutput(cfg, sessionId)
  },
})

const endSessionAction = createAction({
  name: 'end_session',
  displayName: 'End Session',
  description: 'End the local computer control session and disconnect the companion.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    const { cfg, sessionId } = getComputerRunner(context)
    return { ...localComputerReadinessOutput({ ...cfg, connectionState: 'revoked', handoffState: 'revoked' }, sessionId), released: cfg.released ?? false }
  },
})

export const agentLocalComputerControlActions = [
  startSessionAction,
  ensureConnectedAction,
  sessionStatusAction,
  snapshotAction,
  observeAction,
  screenshotAction,
  listTargetsAction,
  activateTargetAction,
  focusRefAction,
  pressRefAction,
  setTextRefAction,
  selectRefAction,
  scrollRefAction,
  moveMouseAction,
  clickAction,
  dragAction,
  typeAction,
  pressKeyAction,
  scrollAction,
  waitAction,
  waitForAction,
  runStepsAction,
  requestHumanAction,
  resumeAction,
  endSessionAction,
]

export const localComputerControl = createPiece({
  displayName: 'Local Computer Control',
  description:
    'Let agents work inside approved apps on a signed-in Mac when the task depends on local state, desktop software, or device trust. The user stays in control with visible sessions, permission gates, human takeover, and bounded actions for selected apps and windows.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/browser.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: agentLocalComputerControlActions,
  triggers: [],
})
