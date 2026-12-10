import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'
import {
  base64ToBytes,
  browserActionContext,
  type BrowserSandboxActionConfig,
  type BrowserControlState,
  type BrowserRequiredAction,
  browserRecoveryForAction,
  getBrowserRunner,
  sessionIdProp,
  targetProp,
} from './shared'

function isLocalRunnerBackend(backend: string): boolean {
  return backend === 'local_chrome' || backend === 'chrome_extension'
}

function browserRecoveryMessage(params: {
  action: BrowserRequiredAction
  handoffState?: string
  localInstruction?: string
}): string {
  if (params.action === 'proceed') return 'Browser actions can proceed.'
  if (params.action === 'resume') {
    if (params.handoffState === 'paused') return 'Browser automation is paused. Resume before running browser actions.'
    return 'Human currently holds browser control. Resume before running browser actions.'
  }
  if (params.action === 'connect') {
    return params.localInstruction || 'Browser runtime is not connected. Connect it, then call ensure_connected before browser actions.'
  }
  if (params.action === 'wait') return 'Browser session is starting. Wait briefly, then call session_status again.'
  return 'Browser session is no longer usable. Start a new session before browser actions.'
}

function browserReadinessOutput(cfg: BrowserSandboxActionConfig, sessionId: string): Record<string, unknown> {
  const backend = cfg.backend ?? 'container'
  const localRuntime = backend === 'chrome_extension'
    ? 'chrome_extension'
    : (backend === 'local_chrome' ? 'managed_profile' : undefined)
  const connectionState = cfg.connectionState ?? (isLocalRunnerBackend(backend) ? 'waiting_for_connection' : 'connected')
  const browserReady = connectionState !== 'unavailable'
    && connectionState !== 'revoked'
    && (!isLocalRunnerBackend(backend) || connectionState === 'connected')
  const handoffState = cfg.handoffState ?? (browserReady ? 'agent' : undefined)
  const localInstruction = cfg.recoveryInstruction ?? (browserReady
    ? (backend === 'chrome_extension'
        ? 'The Weavz Local Browser Extension is connected. Browser actions can proceed.'
        : 'The local browser companion is connected. Browser actions can proceed.')
    : (backend === 'chrome_extension'
        ? 'Open the Weavz Local Browser Extension, sign in, and call ensure_connected before browser actions.'
        : 'Run the local browser companion command, then call ensure_connected before browser actions.'))

  let controlState: BrowserControlState
  let nextAction: BrowserRequiredAction
  let reason: string | undefined
  if (connectionState === 'revoked' || handoffState === 'revoked') {
    controlState = 'expired'
    nextAction = 'start_session'
    reason = 'session_expired'
  } else if (connectionState === 'unavailable') {
    controlState = 'error'
    nextAction = 'start_session'
    reason = 'browser_runtime_unavailable'
  } else if (!browserReady) {
    controlState = connectionState === 'waiting_for_connection' ? 'needs_connection' : 'needs_connection'
    nextAction = 'connect'
    reason = isLocalRunnerBackend(backend) ? 'local_runtime_not_connected' : 'browser_starting'
  } else if (handoffState === 'user') {
    controlState = 'human_control'
    nextAction = 'resume'
    reason = 'human_handoff'
  } else if (handoffState === 'paused') {
    controlState = 'needs_human'
    nextAction = 'resume'
    reason = 'browser_paused'
  } else {
    controlState = 'agent_control'
    nextAction = 'proceed'
  }

  const canExecuteBrowserActions = browserReady && controlState === 'agent_control'
  const holder = handoffState === 'user'
    ? 'user'
    : (canExecuteBrowserActions ? 'agent' : 'none')
  const recoveryMessage = browserRecoveryMessage({
    action: nextAction,
    handoffState,
    localInstruction,
  })
  const recovery = canExecuteBrowserActions
    ? undefined
    : browserRecoveryForAction(cfg, nextAction, recoveryMessage, nextAction === 'resume' ? 'browser_control_required' : 'browser_recovery_required')
  const localRunnerFields = isLocalRunnerBackend(backend) ? {
    runtime: localRuntime,
    localRunnerConnected: cfg.localRunnerConnected === true,
    localRunnerUrl: cfg.localRunnerUrl,
    lastSeenAt: cfg.localRunnerLastSeenAt ?? null,
    connectedAt: cfg.localRunnerConnectedAt ?? null,
    disconnectReason: cfg.localRunnerDisconnectReason ?? null,
    localRunnerInfo: cfg.localRunnerInfo ?? null,
    instruction: localInstruction,
    connectionAction: browserReady
      ? undefined
      : (backend === 'chrome_extension' ? 'open_extension' : 'run_local_companion'),
  } : {}
  const managedProfileFields = backend === 'local_chrome' ? {
    localRunnerCommand: cfg.localRunnerCommand,
    localProfileId: cfg.localProfileId,
  } : {}
  const extensionFields = backend === 'chrome_extension' ? {
    extensionConnected: cfg.localRunnerConnected === true,
    extensionInstallUrl: cfg.extensionInstallUrl,
  } : {}
  return {
    sessionId,
    backend,
    connectionState,
    browserReady,
    ready: canExecuteBrowserActions,
    canExecuteBrowserActions,
    browserControlState: controlState,
    nextAction,
    recommendedNextCommand: recovery?.recommendedNextCommand,
    control: {
      holder,
      agentCanAct: canExecuteBrowserActions,
      requiredAction: nextAction,
      ...(reason ? { reason } : {}),
    },
    ...(recovery ? { recovery } : {}),
    ...(handoffState ? { handoffState } : {}),
    ...localRunnerFields,
    ...managedProfileFields,
    ...extensionFields,
  }
}

const snapshotAction = createAction({
  name: 'snapshot',
  displayName: 'Snapshot Page',
  description: 'Capture the page accessibility tree with element refs. Read this, then act by ref.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    return getBrowserRunner(context).op('snapshot')
  },
})

const readTextAction = createAction({
  name: 'read_text',
  displayName: 'Read Text',
  description: 'Get the visible text of the page or a target element.',
  requireAuth: false,
  props: {
    target: Property.ShortText({ displayName: 'Target', description: 'Optional element ref or selector.', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('read_text', { target: context.propsValue.target })
  },
})

const readHtmlAction = createAction({
  name: 'read_html',
  displayName: 'Read HTML',
  description: 'Get the HTML of the page or a target element.',
  requireAuth: false,
  props: {
    target: Property.ShortText({ displayName: 'Target', description: 'Optional element ref or selector.', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('read_html', { target: context.propsValue.target })
  },
})

const screenshotAction = createAction({
  name: 'screenshot',
  displayName: 'Screenshot',
  description: 'Take a screenshot of the page or an element. Returns inline image content, with an optional Filesystem URL.',
  requireAuth: false,
  props: {
    fullPage: Property.Checkbox({ displayName: 'Full page', required: false, defaultValue: false }),
    fullResolution: Property.Checkbox({ displayName: 'Full resolution', description: 'Use original device scale. Leave off for an agent-optimized image.', required: false, defaultValue: false }),
    quality: Property.Number({ displayName: 'JPEG quality', description: '1-100. Defaults to 60 for agent-friendly output size.', required: false, defaultValue: 60 }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      description: 'Fast viewport uses the browser frame capture path for the common current-view screenshot.',
      required: false,
      defaultValue: 'fast_viewport',
      options: {
        options: [
          { label: 'Fast viewport', value: 'fast_viewport' },
          { label: 'Playwright exact', value: 'playwright' },
        ],
      },
    }),
    saveToFilesystem: Property.Checkbox({ displayName: 'Save to Filesystem', description: 'Also write the screenshot to Filesystem and return a URL. Leave off for faster agent/MCP use.', required: false, defaultValue: false }),
    target: Property.ShortText({ displayName: 'Target', description: 'Optional element ref or selector.', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    const result = await getBrowserRunner(context).op('screenshot', {
      fullPage: context.propsValue.fullPage,
      fullResolution: context.propsValue.fullResolution,
      quality: context.propsValue.quality,
      mode: context.propsValue.mode,
      target: context.propsValue.target,
    })
    const imageContent = typeof result.imageContent === 'string'
      ? result.imageContent
      : (typeof result.base64 === 'string' ? result.base64 : undefined)
    const mimeType = typeof result.mimeType === 'string'
      ? result.mimeType
      : (typeof result.contentType === 'string' ? result.contentType : 'image/jpeg')
    if (!imageContent) return result

    const output: Record<string, unknown> = {
      mimeType,
      width: typeof result.width === 'number' ? result.width : undefined,
      height: typeof result.height === 'number' ? result.height : undefined,
      imageContent,
    }
    const files = browserActionContext(context).files
    if (context.propsValue.saveToFilesystem === true && files?.write) {
      const url = await files.write({
        fileName: `screenshot-${Date.now()}.jpg`,
        data: base64ToBytes(imageContent),
        contentType: mimeType,
      })
      output.url = url
    }
    return output
  },
})

const runStepsAction = createAction({
  name: 'run_steps',
  displayName: 'Run Steps',
  description: 'Run several deterministic browser operations in one session round trip. Use for scripted navigation and extraction flows.',
  requireAuth: false,
  props: {
    steps: Property.Json({
      displayName: 'Steps',
      description: '[{ "op": "navigate", "params": { "url": "https://example.com" } }, { "op": "snapshot" }]',
      required: true,
    }),
    stopOnError: Property.Checkbox({ displayName: 'Stop on error', required: false, defaultValue: true }),
    includeFinalSnapshot: Property.Checkbox({ displayName: 'Include final snapshot', required: false, defaultValue: false }),
    includeFinalScreenshot: Property.Checkbox({ displayName: 'Include final screenshot', description: 'Adds a final inline MCP image. Screenshot steps inside the batch are summarized to avoid large JSON blobs.', required: false, defaultValue: false }),
    finalScreenshotQuality: Property.Number({ displayName: 'Final screenshot quality', description: '1-100. Defaults to 60.', required: false, defaultValue: 60 }),
    finalScreenshotFullPage: Property.Checkbox({ displayName: 'Final screenshot full page', required: false, defaultValue: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('run_steps', {
      steps: context.propsValue.steps,
      stopOnError: context.propsValue.stopOnError,
      includeFinalSnapshot: context.propsValue.includeFinalSnapshot,
      includeFinalScreenshot: context.propsValue.includeFinalScreenshot,
      finalScreenshotQuality: context.propsValue.finalScreenshotQuality,
      finalScreenshotFullPage: context.propsValue.finalScreenshotFullPage,
    })
  },
})

const currentPageAction = createAction({
  name: 'current_page',
  displayName: 'Current Page',
  description: 'Get the current URL and title.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    return getBrowserRunner(context).op('current_page')
  },
})

const navigateAction = createAction({
  name: 'navigate',
  displayName: 'Navigate',
  description: 'Go to a URL.',
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('navigate', { url: context.propsValue.url })
  },
})

const navigateBackAction = createAction({
  name: 'navigate_back',
  displayName: 'Navigate Back',
  description: 'Go back to the previous page.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    return getBrowserRunner(context).op('navigate_back')
  },
})

const clickAction = createAction({
  name: 'click',
  displayName: 'Click',
  description: 'Click an element by ref from snapshot or selector.',
  requireAuth: false,
  props: {
    target: targetProp,
    button: Property.StaticDropdown({
      displayName: 'Button',
      required: false,
      defaultValue: 'left',
      options: {
        options: [
          { label: 'Left', value: 'left' },
          { label: 'Right', value: 'right' },
          { label: 'Middle', value: 'middle' },
        ],
      },
    }),
    doubleClick: Property.Checkbox({ displayName: 'Double click', required: false, defaultValue: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('click', {
      target: context.propsValue.target,
      button: context.propsValue.button,
      doubleClick: context.propsValue.doubleClick,
    })
  },
})

const typeAction = createAction({
  name: 'type',
  displayName: 'Type',
  description: 'Type text into an element by ref or selector. Optionally submit with Enter.',
  requireAuth: false,
  props: {
    target: targetProp,
    text: Property.LongText({ displayName: 'Text', required: true }),
    submit: Property.Checkbox({ displayName: 'Submit', required: false, defaultValue: false }),
    slowly: Property.Checkbox({ displayName: 'Type slowly', required: false, defaultValue: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('type', {
      target: context.propsValue.target,
      text: context.propsValue.text,
      submit: context.propsValue.submit,
      slowly: context.propsValue.slowly,
    })
  },
})

const fillFormAction = createAction({
  name: 'fill_form',
  displayName: 'Fill Form',
  description: 'Fill multiple fields at once. Each field has a target, type, and value.',
  requireAuth: false,
  props: {
    fields: Property.Json({
      displayName: 'Fields',
      description: '[{ "target": "e5", "type": "textbox", "value": "..." }]',
      required: true,
    }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('fill_form', { fields: context.propsValue.fields })
  },
})

const selectOptionAction = createAction({
  name: 'select_option',
  displayName: 'Select Option',
  description: 'Select one or more options in a dropdown.',
  requireAuth: false,
  props: {
    target: targetProp,
    values: Property.Array({ displayName: 'Values', required: true }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('select_option', {
      target: context.propsValue.target,
      values: context.propsValue.values,
    })
  },
})

const hoverAction = createAction({
  name: 'hover',
  displayName: 'Hover',
  description: 'Hover over an element.',
  requireAuth: false,
  props: { target: targetProp, sessionId: sessionIdProp },
  async run(context) {
    return getBrowserRunner(context).op('hover', { target: context.propsValue.target })
  },
})

const dragAction = createAction({
  name: 'drag',
  displayName: 'Drag and Drop',
  description: 'Drag one element onto another.',
  requireAuth: false,
  props: {
    startTarget: Property.ShortText({ displayName: 'From', description: 'Element ref or selector.', required: true }),
    endTarget: Property.ShortText({ displayName: 'To', description: 'Element ref or selector.', required: true }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('drag', {
      startTarget: context.propsValue.startTarget,
      endTarget: context.propsValue.endTarget,
    })
  },
})

const pressKeyAction = createAction({
  name: 'press_key',
  displayName: 'Press Key',
  description: 'Press a keyboard key, such as Enter, Backspace, ArrowDown, or a.',
  requireAuth: false,
  props: {
    key: Property.ShortText({ displayName: 'Key', required: true }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('press_key', { key: context.propsValue.key })
  },
})

const fileUploadAction = createAction({
  name: 'file_upload',
  displayName: 'Upload File',
  description: 'Set a file on an upload input.',
  requireAuth: false,
  props: {
    target: targetProp,
    file: Property.File({ displayName: 'File', description: 'File URL, base64 payload, data URL, Blob, or inline file object.', required: true }),
    fileName: Property.ShortText({ displayName: 'File name', description: 'Optional filename override.', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    const explicitName = typeof context.propsValue.fileName === 'string' ? context.propsValue.fileName : undefined
    const file = await resolveFileInput(context.propsValue.file, { defaultFilename: explicitName || 'upload' })
    return getBrowserRunner(context).op('file_upload', {
      target: context.propsValue.target,
      files: [{ name: file.filename, mimeType: file.mimeType, base64: file.base64 }],
    })
  },
})

const evaluateAction = createAction({
  name: 'evaluate',
  displayName: 'Evaluate JavaScript',
  description: 'Run a JavaScript function on the page or a target element and return its result.',
  requireAuth: false,
  props: {
    function: Property.LongText({ displayName: 'Function', description: 'For example: () => document.title', required: true }),
    target: Property.ShortText({ displayName: 'Target', description: 'Optional element ref or selector.', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('evaluate', {
      function: context.propsValue.function,
      target: context.propsValue.target,
    })
  },
})

const waitForAction = createAction({
  name: 'wait_for',
  displayName: 'Wait For',
  description: 'Wait for text to appear/disappear with an optional timeout in seconds. With only time, sleep for that many seconds.',
  requireAuth: false,
  props: {
    text: Property.ShortText({ displayName: 'Text appears', required: false }),
    textGone: Property.ShortText({ displayName: 'Text disappears', required: false }),
    time: Property.Number({ displayName: 'Seconds', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('wait_for', {
      text: context.propsValue.text,
      textGone: context.propsValue.textGone,
      time: context.propsValue.time,
    })
  },
})

const handleDialogAction = createAction({
  name: 'handle_dialog',
  displayName: 'Handle Dialog',
  description: 'Accept or dismiss a pending JavaScript dialog.',
  requireAuth: false,
  props: {
    accept: Property.Checkbox({ displayName: 'Accept', required: true, defaultValue: true }),
    promptText: Property.ShortText({ displayName: 'Prompt text', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('handle_dialog', {
      accept: context.propsValue.accept,
      promptText: context.propsValue.promptText,
    })
  },
})

const tabsAction = createAction({
  name: 'tabs',
  displayName: 'Tabs',
  description: 'List, create, close, or select browser tabs.',
  requireAuth: false,
  props: {
    action: Property.StaticDropdown({
      displayName: 'Action',
      required: true,
      defaultValue: 'list',
      options: {
        options: [
          { label: 'List', value: 'list' },
          { label: 'New', value: 'new' },
          { label: 'Close', value: 'close' },
          { label: 'Select', value: 'select' },
        ],
      },
    }),
    index: Property.Number({ displayName: 'Tab index', required: false }),
    url: Property.ShortText({ displayName: 'URL', description: 'URL for a new tab.', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    return getBrowserRunner(context).op('tabs', {
      action: context.propsValue.action,
      index: context.propsValue.index,
      url: context.propsValue.url,
    })
  },
})

const showLiveViewAction = createAction({
  name: 'show_live_view',
  displayName: 'Show Live View',
  description: 'Mint a watch-only live view URL for the current hosted browser session without handing control away from the agent.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    const { cfg, sessionId } = getBrowserRunner(context)
    if (cfg.backend === 'local_chrome' || cfg.backend === 'chrome_extension') {
      return {
        ...browserReadinessOutput(cfg, sessionId),
        sessionId,
        localControl: true,
        localProfileId: cfg.localProfileId,
        message: cfg.backend === 'chrome_extension'
          ? "Live view is the user's Chrome window. Keep the Weavz Local Browser Extension connected to watch or control the session locally."
          : 'Live view is the connected local browser window. Keep the local browser companion running to watch or control the session locally.',
      }
    }
    return {
      ...browserReadinessOutput(cfg, sessionId),
      sessionId,
      handoffState: cfg.handoffState ?? 'agent',
      viewerUrl: cfg.viewerUrl,
      controlMode: 'watch_only',
      message: cfg.handoffState === 'user'
        ? 'The live view is watch-only. A separate human handoff link currently holds control.'
        : 'The live view is watch-only. Use request_human when a person needs to type, click, or complete a sensitive step.',
    }
  },
})

const requestHumanAction = createAction({
  name: 'request_human',
  displayName: 'Request Human Takeover',
  description: 'Hand control to a human for login, MFA, or CAPTCHA. Hosted sessions return a viewer URL; local sessions use the local browser window.',
  requireAuth: false,
  props: {
    reason: Property.ShortText({ displayName: 'Reason', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    const { cfg, sessionId } = getBrowserRunner(context)
    if (cfg.backend === 'local_chrome' || cfg.backend === 'chrome_extension') {
      return {
        ...browserReadinessOutput(cfg, sessionId),
        sessionId,
        handoffState: cfg.handoffState ?? 'user',
        localControl: true,
        localProfileId: cfg.localProfileId,
        message: cfg.backend === 'chrome_extension'
          ? 'Use Chrome to complete login, MFA, or CAPTCHA, then call resume.'
          : 'Use the connected local browser window to complete login, MFA, or CAPTCHA, then call resume.',
      }
    }
    return { ...browserReadinessOutput(cfg, sessionId), sessionId, handoffState: cfg.handoffState ?? 'user', viewerUrl: cfg.viewerUrl }
  },
})

const resumeAction = createAction({
  name: 'resume',
  displayName: 'Resume Agent Control',
  description: 'Take control back from the human and continue automating.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    const { cfg, sessionId } = getBrowserRunner(context)
    return { ...browserReadinessOutput(cfg, sessionId), sessionId, handoffState: cfg.handoffState ?? 'agent' }
  },
})

const ensureConnectedAction = createAction({
  name: 'ensure_connected',
  displayName: 'Ensure Connected',
  description: 'Preflight browser readiness. For local browser sessions, briefly waits for the extension or companion and returns whether to proceed or recover.',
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
    const { cfg, sessionId } = getBrowserRunner(context)
    return browserReadinessOutput(cfg, sessionId)
  },
})

const sessionStatusAction = createAction({
  name: 'session_status',
  displayName: 'Session Status',
  description: 'Get the current handoff state and page.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    const { cfg, client, op, sessionId } = getBrowserRunner(context)
    const state = await client.getState(sessionId).catch(() => null)
    const body = state?.body ?? {}
    const liveStateAvailable = state?.status === 200 && body.configured === true
    const liveConnectionState = liveStateAvailable
      ? body.localRunnerConnectionState ?? cfg.connectionState
      : (state?.status === 410 || body.handoffState === 'revoked' ? 'revoked' : 'unavailable')
    const liveCfg: BrowserSandboxActionConfig = {
      ...cfg,
      handoffState: liveStateAvailable ? body.handoffState ?? cfg.handoffState : (state?.status === 410 ? 'revoked' : cfg.handoffState),
      connectionState: liveConnectionState,
      localRunnerConnected: liveStateAvailable ? body.localRunnerConnected ?? cfg.localRunnerConnected : false,
      localRunnerConnectedAt: liveStateAvailable ? body.localRunnerConnectedAt ?? cfg.localRunnerConnectedAt : cfg.localRunnerConnectedAt,
      localRunnerLastSeenAt: liveStateAvailable ? body.localRunnerLastSeenAt ?? cfg.localRunnerLastSeenAt : cfg.localRunnerLastSeenAt,
      localRunnerDisconnectReason: liveStateAvailable
        ? body.localRunnerDisconnectReason ?? cfg.localRunnerDisconnectReason
        : (typeof body.error === 'string' ? body.error : cfg.localRunnerDisconnectReason),
      localRunnerInfo: liveStateAvailable ? body.localRunnerInfo ?? cfg.localRunnerInfo : cfg.localRunnerInfo,
    }
    const readiness = browserReadinessOutput(liveCfg, sessionId)
    const page = readiness.canExecuteBrowserActions === false
      ? {}
      : await op('current_page').catch(() => ({}))
    return { ...readiness, sessionId, handoffState: liveCfg.handoffState, ...page }
  },
})

const startSessionAction = createAction({
  name: 'start_session',
  displayName: 'Start Session',
  description: 'Start a fresh browser session. Hosted sessions return a viewer link; Chrome extension sessions wait for the extension; managed-profile sessions return a companion command.',
  requireAuth: false,
  props: {
    allowedHosts: Property.Array({ displayName: 'Allowed hosts', description: 'Restrict browsing to these hosts. Empty means unrestricted.', required: false }),
    headless: Property.Checkbox({ displayName: 'Headless', required: false, defaultValue: true }),
  },
  async run(context) {
    const { sessionId, cfg } = getBrowserRunner(context)
    if (cfg.backend === 'local_chrome') {
      return {
        ...browserReadinessOutput(cfg, sessionId),
        sessionId,
        backend: cfg.backend,
        experimental: true,
        localRunnerUrl: cfg.localRunnerUrl,
        localRunnerCommand: cfg.localRunnerCommand,
        localProfileId: cfg.localProfileId,
        message: 'Run the local browser companion command, then call ensure_connected before navigate, snapshot, click, type, or other browser actions.',
      }
    }
    if (cfg.backend === 'chrome_extension') {
      return {
        ...browserReadinessOutput(cfg, sessionId),
        sessionId,
        backend: cfg.backend,
        extensionInstallUrl: cfg.extensionInstallUrl,
        localRunnerUrl: cfg.localRunnerUrl,
        message: 'Open the Weavz Local Browser Extension, sign in to Weavz, then call ensure_connected before navigate, snapshot, click, type, or other browser actions.',
      }
    }
    return { ...browserReadinessOutput(cfg, sessionId), sessionId, viewerUrl: cfg.viewerUrl }
  },
})

const endSessionAction = createAction({
  name: 'end_session',
  displayName: 'End Session',
  description: 'End the browser session and snapshot its profile.',
  requireAuth: false,
  props: { sessionId: sessionIdProp },
  async run(context) {
    const { cfg, sessionId } = getBrowserRunner(context)
    return { ...browserReadinessOutput({ ...cfg, connectionState: 'revoked' }, sessionId), sessionId, backend: cfg.backend, released: cfg.released ?? false, profileKey: cfg.profileKey ?? null }
  },
})

export const agentBrowserActions = [
  snapshotAction,
  readTextAction,
  readHtmlAction,
  screenshotAction,
  runStepsAction,
  currentPageAction,
  navigateAction,
  navigateBackAction,
  clickAction,
  typeAction,
  fillFormAction,
  selectOptionAction,
  hoverAction,
  dragAction,
  pressKeyAction,
  fileUploadAction,
  evaluateAction,
  waitForAction,
  handleDialogAction,
  tabsAction,
  showLiveViewAction,
  requestHumanAction,
  resumeAction,
  ensureConnectedAction,
  sessionStatusAction,
  startSessionAction,
  endSessionAction,
]

export const agentBrowser = createPiece({
  displayName: 'Agent Browser',
  description:
    'Give agents a governed web browser for real web work: open sites, read pages, click, type, upload files, capture screenshots, and hand off login or MFA to a person. Sessions can preserve sign-in state and provide live-view links so teams can supervise sensitive workflows.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/browser.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: agentBrowserActions,
  triggers: [],
})
