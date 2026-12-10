import { getIntegrationAction, normalizeInlineFileInputs } from '@weavz/core/integrations'
import type { DecryptedConnection } from '@weavz/core/connections'
import type { Runtime } from '@weavz/core/providers'
import { createStore } from '../triggers/store'
import { connections } from '@weavz/core/db'
import { eq, and } from 'drizzle-orm'
import { isBillingEnforced, SandboxQuotaExceededError, withPrepaidCodeSandbox } from '@weavz/core/billing'
import { scopeAuthForAction } from './scope-auth'
import { writeExecutionFile } from '../files/execution-files'
import {
  buildAdvancedCodeExecutionPlan,
  createSandboxClient,
  type AdvancedCodeExecutionPlan,
  type AdvancedCodeSettings,
  type SandboxUsageMeter,
  SandboxStorageUnavailableError,
} from '@weavz/core/sandbox'
import { markSandboxDestroyed, trackSandboxInstance } from '../sandbox/instances'
import {
  assertBrowserSessionAccess,
  resolveExistingSession,
  resolveOrCreateSession,
  createBrowserSession,
  mintSessionUrls,
  localProfileIdFor,
  readBrowserSessionRuntimeState,
  applyHandoff,
  endBrowserSession,
  resolveBrowserSessionPersistence,
  type BrowserSessionRuntimeState,
} from '../browser-sandbox/session-manager'
import type { BrowserSandboxFlavor } from '../browser-sandbox/client'
import {
  assertComputerSessionAccess,
  resolveExistingComputerSession,
  resolveOrCreateComputerSession,
  createComputerSession,
  mintComputerSessionUrls,
  readComputerSessionRuntimeState,
  syncComputerSessionRuntimeState,
  applyComputerHandoff,
  endComputerSession,
  computerSessionParamsFromInput,
  computerRecoveryMessageWithCompanion,
  readSignedInComputerCompanion,
  type SignedInComputerCompanion,
  type ComputerSessionRuntimeState,
} from '../computer-control/session-manager'
import { applyActionInputDefaults } from './defaults'
import {
  createPersistenceHelpers,
  resolveAdvancedCodeSettingsFromWorkspaceSettings,
  resolveExecutionWorkspaceIntegrationSettings,
} from './persistence'
import { localBrowserSettingsFromWorkspaceSettings } from '@weavz/core/workspace-integration-settings'
import { executeHostedComputerAction } from '../computer-control/hosted-session-manager'
import type { ObservabilityContext } from '@weavz/core/observability'
import { outboundHeaderRecordWithObservability } from '../observability/propagation'
import type { BackendKind } from '@weavz/browser-core'

export interface ExecuteActionParams {
  integrationName: string
  actionName: string
  input: Record<string, unknown>
  auth: DecryptedConnection | null
  orgId: string
  workspaceId?: string
  workspaceIntegrationId?: string | null
  integrationAlias?: string | null
  workspaceIntegrationSettings?: unknown
  endUserId?: string
  observability?: ObservabilityContext
  /** Set by authenticated dashboard/MCP request context, never action input. */
  billingExemptPlayground?: boolean
  /** Internal request-local preflight, never read from action input. */
  storagePreflightComplete?: boolean
}

export interface ExecuteActionResult {
  success: boolean
  output: unknown
  duration: number
}

type AdvancedCodeSandboxConfig = {
  workerUrl?: string
  workerBinding?: { fetch: (request: Request) => Promise<Response> }
  secret?: string
  orgId: string
  workspaceId?: string
  endUserId?: string
  headers?: HeadersInit
  meter?: SandboxUsageMeter
  storagePreflightComplete?: boolean
}

const STEALTH_BROWSER_INTEGRATIONS = new Set(['agent-browser-stealth', 'agent-browser-stealth-ai'])
const CONTAINER_BROWSER_INTEGRATIONS = new Set(['agent-browser', 'agent-browser-ai', ...STEALTH_BROWSER_INTEGRATIONS])
const LOCAL_BROWSER_INTEGRATION_NAME = 'agent-local-browser-control'
const BROWSER_ACTIONS_REQUIRING_EXISTING_SESSION = new Set(['resume', 'end_session', 'session_status', 'show_live_view'])
const BROWSER_LOCAL_ACTIONS_WITHOUT_CONNECTED_COMPANION = new Set([
  'start_session',
  'ensure_connected',
  'session_status',
  'show_live_view',
  'request_human',
  'resume',
  'end_session',
])
const COMPUTER_INTEGRATION_NAME = 'local-computer-control'
const COMPUTER_AI_INTEGRATION_NAME = 'local-computer-control-agent'
const LEGACY_COMPUTER_INTEGRATION_NAME = 'agent-local-computer-control'
const LEGACY_COMPUTER_AI_INTEGRATION_NAME = 'agent-local-computer-ai'
const COMPUTER_INTEGRATIONS = new Set([
  COMPUTER_INTEGRATION_NAME,
  COMPUTER_AI_INTEGRATION_NAME,
  LEGACY_COMPUTER_INTEGRATION_NAME,
  LEGACY_COMPUTER_AI_INTEGRATION_NAME,
])
const COMPUTER_AGENT_INTEGRATIONS = new Set([
  COMPUTER_AI_INTEGRATION_NAME,
  LEGACY_COMPUTER_AI_INTEGRATION_NAME,
])
const COMPUTER_ACTIONS_REQUIRING_EXISTING_SESSION = new Set(['resume', 'end_session', 'session_status'])
const COMPUTER_ACTIONS_WITHOUT_CONNECTED_COMPANION = new Set([
  'start_session',
  'ensure_connected',
  'session_status',
  'request_human',
  'resume',
  'end_session',
  'act',
  'plan',
  'observe_goal',
  'extract_from_screen',
  'run_recipe',
  'stop_task',
])

type StructuredRecovery = {
  code?: unknown
  recoverable?: unknown
  recommendedAction?: unknown
  recommendedNextCommand?: unknown
  command?: unknown
  message?: unknown
}

function codeSafeActionTarget(value: string): string {
  return value.replace(/[^a-zA-Z0-9_$]/g, '_').replace(/^([^a-zA-Z_$])/, '_$1')
}

function browserActionTarget(params: ExecuteActionParams): string {
  return params.integrationAlias || params.integrationName
}

function browserRecoveryCommand(params: ExecuteActionParams, actionName: string): string {
  return `${codeSafeActionTarget(browserActionTarget(params))}.${codeSafeActionTarget(actionName)}`
}

function browserStructuredRecoveryError(params: ExecuteActionParams, message: string, action: 'connect' | 'resume' | 'start_session') {
  const commandAction = action === 'connect' ? 'ensure_connected' : action
  const recommendedNextCommand = browserRecoveryCommand(params, commandAction)
  const code = action === 'resume' ? 'browser_control_required' : 'browser_recovery_required'
  const recovery = {
    code,
    recoverable: true,
    recommendedAction: action,
    recommendedNextCommand,
    command: `weavz run ${recommendedNextCommand}`,
    message,
  }
  return Object.assign(new Error(message), {
    code,
    recoverable: true,
    recommendedAction: action,
    recovery,
  })
}

function structuredRecoveryFromError(error: unknown): {
  code?: string
  recoverable?: boolean
  recommendedAction?: string
  recovery?: StructuredRecovery
} | null {
  if (!error || typeof error !== 'object') return null
  const record = error as Record<string, unknown>
  const recovery = record.recovery && typeof record.recovery === 'object'
    ? record.recovery as StructuredRecovery
    : undefined
  const code = typeof record.code === 'string'
    ? record.code
    : (typeof recovery?.code === 'string' ? recovery.code : undefined)
  if (!code && !recovery) return null
  return {
    ...(code ? { code } : {}),
    ...(typeof record.recoverable === 'boolean' ? { recoverable: record.recoverable } : {}),
    ...(typeof record.recommendedAction === 'string' ? { recommendedAction: record.recommendedAction } : {}),
    ...(recovery ? { recovery } : {}),
  }
}

function stringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  return items.length > 0 ? items : undefined
}

function browserBackendForIntegration(integrationName: string, workspaceIntegrationSettings: unknown): BackendKind | undefined {
  if (CONTAINER_BROWSER_INTEGRATIONS.has(integrationName)) return 'container'
  if (integrationName !== LOCAL_BROWSER_INTEGRATION_NAME) return undefined
  const settings = localBrowserSettingsFromWorkspaceSettings(workspaceIntegrationSettings)
  return settings.runtime === 'managed_profile' ? 'local_chrome' : 'chrome_extension'
}

function browserSandboxFlavorForIntegration(integrationName: string): BrowserSandboxFlavor {
  return STEALTH_BROWSER_INTEGRATIONS.has(integrationName) ? 'stealth' : 'default'
}

function hasBrowserSandboxRuntime(runtime: Runtime, flavor: BrowserSandboxFlavor): boolean {
  if (flavor === 'stealth') {
    return !!runtime.config.browserStealthSandboxWorkerSecret
      && !!(runtime.config.browserStealthSandboxWorkerBinding || runtime.config.browserStealthSandboxWorkerUrl)
  }
  return !!runtime.config.browserSandboxWorkerSecret
    && !!(runtime.config.browserSandboxWorkerBinding || runtime.config.browserSandboxWorkerUrl)
}

function isLocalRunnerBackend(backend?: BackendKind): boolean {
  return backend === 'local_chrome' || backend === 'chrome_extension'
}

function localRecoveryMessage(params: {
  state?: BrowserSessionRuntimeState
  localRunnerUrl?: string
  localRunnerCommand?: string
  backend: BackendKind
  extensionInstallUrl?: string
}): string {
  const state = params.state?.connectionState || 'waiting_for_connection'
  const lastSeen = params.state?.localRunnerLastSeenAt ? ` Last seen at ${params.state.localRunnerLastSeenAt}.` : ''
  const reason = params.state?.localRunnerDisconnectReason ? ` Disconnect reason: ${params.state.localRunnerDisconnectReason}.` : ''
  if (params.backend === 'chrome_extension') {
    if (state === 'revoked') {
      return 'Weavz Local Browser Extension session is revoked. Start a new Local Browser for Agents session before browser actions.'
    }
    const install = params.extensionInstallUrl ? ` Install or open the extension: ${params.extensionInstallUrl}` : ''
    return `Weavz Local Browser Extension is ${state}; do not call browser actions until ensure_connected reports connected.${lastSeen}${reason} Open the extension, sign in to Weavz, and keep Chrome running.${install}`
  }
  if (state === 'revoked' || state === 'unavailable') {
    return `Local browser session is ${state}. Start a new Local Browser for Agents session before browser actions.`
  }
  const command = params.localRunnerCommand
    ? ` Run: ${params.localRunnerCommand}`
    : ' Call start_session to get a local browser companion command.'
  return `Local browser companion is ${state}; do not call browser actions until ensure_connected reports connected.${lastSeen}${reason}${command}`
}

function clampEnsureConnectedTimeout(value: unknown): number {
  const seconds = Number(value ?? 8)
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return Math.min(Math.floor(seconds * 1000), 15_000)
}

/**
 * Execute a single integration action with resolved connection + input.
 */
export async function preflightAdvancedCodeStorage(
  runtime: Runtime,
  params: Pick<ExecuteActionParams, 'integrationName' | 'orgId' | 'workspaceId' | 'workspaceIntegrationId' | 'workspaceIntegrationSettings' | 'endUserId' | 'observability'>,
): Promise<void> {
  if (params.integrationName !== 'advanced-code') return
  const settings = await resolveExecutionWorkspaceIntegrationSettings(runtime, params)
  const plan = await buildAdvancedCodeExecutionPlan({
    settings: resolveAdvancedCodeSettingsFromWorkspaceSettings(settings), orgId: params.orgId,
    workspaceId: params.workspaceId, endUserId: params.endUserId,
  })
  if (!plan.storagePath) return
  const client = createSandboxClient(runtime.config.sandboxWorkerUrl, runtime.config.sandboxWorkerSecret, runtime.config.sandboxWorkerBinding)
  if (!client?.assertStorageAvailable) throw new SandboxStorageUnavailableError()
  await client.assertStorageAvailable(outboundHeaderRecordWithObservability(undefined, params.observability))
}

export async function executeIntegrationAction(
  runtime: Runtime,
  params: ExecuteActionParams
): Promise<ExecuteActionResult> {
  const { integrationName, actionName, input, auth, orgId, workspaceId, endUserId } = params

  const action = await getIntegrationAction(integrationName, actionName)
  if (!action) {
    throw new Error(`Action not found: ${integrationName}/${actionName}`)
  }

  const workspaceIntegrationSettings = await resolveExecutionWorkspaceIntegrationSettings(runtime, params)

  // Inject sandbox config for Advanced Code integration
  let resolvedInput = normalizeInlineFileInputs(applyActionInputDefaults(action, input))
  const advancedCodeSettings = integrationName === 'advanced-code'
    ? resolveAdvancedCodeSettingsFromWorkspaceSettings(workspaceIntegrationSettings)
    : null
  const hasSandboxRuntime = integrationName === 'advanced-code'
    && !!runtime.config.sandboxWorkerSecret
    && !!(runtime.config.sandboxWorkerBinding || runtime.config.sandboxWorkerUrl)
  let advancedCodeSandboxConfig: AdvancedCodeSandboxConfig | undefined
  if (integrationName === 'advanced-code') {
    if (!params.storagePreflightComplete) await preflightAdvancedCodeStorage(runtime, { ...params, workspaceIntegrationSettings })
    advancedCodeSandboxConfig = (runtime.config.sandboxWorkerBinding || runtime.config.sandboxWorkerUrl)
      ? {
          workerUrl: runtime.config.sandboxWorkerUrl,
          workerBinding: runtime.config.sandboxWorkerBinding,
          secret: runtime.config.sandboxWorkerSecret,
          orgId,
          workspaceId: workspaceId || undefined,
          endUserId: endUserId || undefined,
          headers: outboundHeaderRecordWithObservability(undefined, params.observability),
          storagePreflightComplete: true,
          meter: (timeoutMs, execute, options) => params.billingExemptPlayground && !runtime.config.billingCountPlayground
            ? execute(timeoutMs).then(result => result.value)
            : withPrepaidCodeSandbox(runtime, { orgId, workspaceId, endUserId }, timeoutMs, execute, options ? {
                ...options,
                stop: async lease => createSandboxClient(runtime.config.sandboxWorkerUrl, runtime.config.sandboxWorkerSecret, runtime.config.sandboxWorkerBinding)
                  ?.destroySandbox(lease.sandboxId, outboundHeaderRecordWithObservability(undefined, params.observability)),
              } : undefined),
        }
      : undefined
    resolvedInput = {
      ...resolvedInput,
      __advancedCodeSettings: advancedCodeSettings,
      __sandboxConfig: advancedCodeSandboxConfig,
    }
  }

  // Inject the browser-sandbox config for the agent-browser integration: resolve (or create) the
  // implicit per-end-user session and hand the handlers the worker client config + session id. For
  // session-control actions, mint fresh viewer links the handler returns to the caller.
  const browserBackend = browserBackendForIntegration(integrationName, workspaceIntegrationSettings)
  const isBrowserIntegration = !!browserBackend
  const browserSandboxFlavor = browserSandboxFlavorForIntegration(integrationName)
  if (isBrowserIntegration && !workspaceId) {
    throw new Error('Agent Browser actions require workspaceId')
  }
  const hasBrowserSandbox = isBrowserIntegration
    && !!workspaceId
    && hasBrowserSandboxRuntime(runtime, browserSandboxFlavor)
  if (isBrowserIntegration) {
    const inputAny = resolvedInput as Record<string, unknown>
    const headers = outboundHeaderRecordWithObservability(undefined, params.observability)
    const browserPersistence = hasBrowserSandbox
      ? resolveBrowserSessionPersistence({
          orgId,
          workspaceId: workspaceId!,
          endUserId: endUserId || undefined,
          workspaceIntegrationId: params.workspaceIntegrationId || undefined,
          integrationName,
          workspaceIntegrationSettings,
        })
      : undefined
    const sessionParams = {
      orgId,
      workspaceId: workspaceId!,
      endUserId: endUserId || undefined,
      workspaceIntegrationId: params.workspaceIntegrationId || undefined,
      ...(browserPersistence || {}),
      allowedHosts: stringArray(inputAny.allowedHosts),
      headless: inputAny.headless as boolean | undefined,
      backend: browserBackend,
      sandboxFlavor: browserSandboxFlavor,
    }
    let sessionId = (inputAny.sessionId as string) || undefined
    let viewerUrl: string | undefined
    let localRunnerUrl: string | undefined
    let localRunnerCommand: string | undefined
    let localProfileId: string | undefined
    let handoffState: string | undefined
    let released: boolean | undefined
    let profileKey: string | null | undefined
    let connectionState: BrowserSessionRuntimeState['connectionState'] | undefined
    let localRunnerConnected: boolean | undefined
    let localRunnerConnectedAt: string | null | undefined
    let localRunnerLastSeenAt: string | null | undefined
    let localRunnerDisconnectReason: string | null | undefined
    let localRunnerInfo: Record<string, unknown> | null | undefined
    let recoveryInstruction: string | undefined
    if (hasBrowserSandbox) {
      if (sessionId) {
        await assertBrowserSessionAccess(runtime, sessionId, {
          orgId,
          workspaceId: workspaceId!,
          endUserId: endUserId || undefined,
          workspaceIntegrationId: params.workspaceIntegrationId || undefined,
          persistenceKey: browserPersistence?.persistenceKey,
        })
      } else if (actionName === 'start_session') {
        const s = await createBrowserSession(runtime, sessionParams)
        sessionId = s.sessionId
        viewerUrl = s.viewerUrl
        localRunnerUrl = s.localRunnerUrl
        localRunnerCommand = s.localRunnerCommand
        localProfileId = s.localProfileId
      } else if (actionName === 'ensure_connected') {
        const s = await resolveOrCreateSession(runtime, sessionParams)
        sessionId = s.sessionId
        viewerUrl = s.viewerUrl
        localRunnerUrl = s.localRunnerUrl
        localRunnerCommand = s.localRunnerCommand
        localProfileId = s.localProfileId
      } else if (BROWSER_ACTIONS_REQUIRING_EXISTING_SESSION.has(actionName)) {
        const s = await resolveExistingSession(runtime, sessionParams)
        sessionId = s?.sessionId
        localProfileId = s?.localProfileId
      } else {
        const s = await resolveOrCreateSession(runtime, sessionParams)
        sessionId = s.sessionId
        viewerUrl = s.viewerUrl
        localRunnerUrl = s.localRunnerUrl
        localRunnerCommand = s.localRunnerCommand
        localProfileId = s.localProfileId
      }

      if (isLocalRunnerBackend(browserBackend) && sessionId) {
        if (browserBackend === 'local_chrome') {
          localProfileId = localProfileId || await localProfileIdFor(sessionParams, sessionId)
        }
        let state = await readBrowserSessionRuntimeState(runtime, sessionId, browserSandboxFlavor)
        if (actionName === 'ensure_connected' && state.connectionState !== 'connected') {
          const deadline = Date.now() + clampEnsureConnectedTimeout(inputAny.timeoutSeconds)
          while (Date.now() < deadline && state.connectionState !== 'connected') {
            await new Promise((resolve) => setTimeout(resolve, 500))
            state = await readBrowserSessionRuntimeState(runtime, sessionId, browserSandboxFlavor)
          }
        }
        if (state.connectionState === 'unavailable' && (localRunnerCommand || localRunnerUrl)) {
          state = {
            ...state,
            configured: true,
            backend: browserBackend,
            connectionState: 'waiting_for_connection',
            localProfileId: localProfileId ?? null,
            localRunnerDisconnectReason: state.localRunnerDisconnectReason || state.error || 'browser session state is not available yet',
          }
        }
        connectionState = state.connectionState
        localRunnerConnected = state.localRunnerConnected
        localRunnerConnectedAt = state.localRunnerConnectedAt
        localRunnerLastSeenAt = state.localRunnerLastSeenAt
        localRunnerDisconnectReason = state.localRunnerDisconnectReason
        localRunnerInfo = state.localRunnerInfo
        handoffState = state.handoffState || handoffState

        if (state.connectionState !== 'connected' && state.connectionState !== 'revoked' && state.connectionState !== 'unavailable' && !localRunnerCommand) {
          const recovery = await mintSessionUrls(runtime, sessionId, {
            viewer: false,
            cdp: false,
            localRunner: true,
            localProfileId: browserBackend === 'local_chrome' ? localProfileId : undefined,
          }, browserSandboxFlavor)
          localRunnerUrl = recovery?.localRunnerUrl
          localRunnerCommand = recovery?.localRunnerCommand
        }
        recoveryInstruction = localRecoveryMessage({
          state,
          localRunnerUrl,
          localRunnerCommand,
          backend: browserBackend,
          extensionInstallUrl: runtime.config.localBrowserExtensionInstallUrl,
        })

        if (!BROWSER_LOCAL_ACTIONS_WITHOUT_CONNECTED_COMPANION.has(actionName) && state.connectionState !== 'connected') {
          throw browserStructuredRecoveryError(params, recoveryInstruction, state.connectionState === 'revoked' ? 'start_session' : 'connect')
        }
      } else if (browserBackend === 'container' && sessionId) {
        connectionState = 'connected'
        localRunnerConnected = false
      }
    }
    // Session-control actions are state transitions: the API layer (which owns the DB + audit trail)
    // performs the DO handoff/revoke and records it, then injects the outcome for the stateless handler.
    if (hasBrowserSandbox && actionName === 'show_live_view' && sessionId) {
      const state = await readBrowserSessionRuntimeState(runtime, sessionId, browserSandboxFlavor)
      handoffState = state.handoffState || handoffState
      if (browserBackend === 'container') {
        const urls = await mintSessionUrls(runtime, sessionId, { viewer: false, liveView: true, cdp: false }, browserSandboxFlavor)
        viewerUrl = urls?.viewerUrl
      }
    } else if (hasBrowserSandbox && actionName === 'request_human' && sessionId) {
      const reason = typeof inputAny.reason === 'string' && inputAny.reason.trim()
        ? { reason: inputAny.reason.trim() }
        : undefined
      const h = await applyHandoff(runtime, sessionId, 'to_user', reason, browserSandboxFlavor)
      handoffState = h.handoffState
      const urls = browserBackend === 'container'
        ? await mintSessionUrls(runtime, sessionId, { viewer: true, cdp: false }, browserSandboxFlavor)
        : null
      if (urls) {
        viewerUrl = urls.viewerUrl
      }
    } else if (hasBrowserSandbox && actionName === 'resume' && sessionId) {
      const h = await applyHandoff(runtime, sessionId, 'to_agent', undefined, browserSandboxFlavor)
      handoffState = h.handoffState
    } else if (hasBrowserSandbox && actionName === 'end_session' && sessionId) {
      const e = await endBrowserSession(runtime, sessionId, browserSandboxFlavor)
      released = e.released
      profileKey = e.profileKey
    }
    const browserWorkerUrl = browserSandboxFlavor === 'stealth'
      ? runtime.config.browserStealthSandboxWorkerUrl
      : runtime.config.browserSandboxWorkerUrl
    const browserWorkerBinding = browserSandboxFlavor === 'stealth'
      ? runtime.config.browserStealthSandboxWorkerBinding
      : runtime.config.browserSandboxWorkerBinding
    const browserWorkerSecret = browserSandboxFlavor === 'stealth'
      ? runtime.config.browserStealthSandboxWorkerSecret
      : runtime.config.browserSandboxWorkerSecret
    resolvedInput = {
      ...resolvedInput,
      __browserSandboxConfig: {
        integrationName,
        integrationAlias: params.integrationAlias || null,
        workerUrl: browserWorkerUrl,
        workerBinding: browserWorkerBinding,
        secret: browserWorkerSecret,
        sessionId,
        orgId,
        workspaceId: workspaceId,
        endUserId: endUserId || undefined,
        viewerUrl,
        handoffState,
        released,
        profileKey,
        backend: browserBackend,
        connectionState,
        localRunnerConnected,
        localRunnerUrl,
        localRunnerCommand,
        localProfileId,
        localRunnerConnectedAt,
        localRunnerLastSeenAt,
        localRunnerDisconnectReason,
        localRunnerInfo,
        recoveryInstruction,
        runtime: browserBackend === 'chrome_extension'
          ? 'chrome_extension'
          : (browserBackend === 'local_chrome' ? 'managed_profile' : undefined),
        extensionInstallUrl: browserBackend === 'chrome_extension'
          ? runtime.config.localBrowserExtensionInstallUrl
          : undefined,
        headers,
      },
    }
  }

  if (integrationName === 'computer-control') {
    if (!workspaceId || !params.workspaceIntegrationId || !endUserId) throw new Error('Computer Control requires a workspace integration alias and end user')
    const result = await executeHostedComputerAction(runtime, {
      orgId, workspaceId, workspaceIntegrationId: params.workspaceIntegrationId, endUserId,
    }, actionName, resolvedInput)
    // These capabilities/results are supplied by the trusted executor, never from model input.
    resolvedInput = { ...resolvedInput, __hostedComputerConfig: { result } }
  }

  const isComputerIntegration = COMPUTER_INTEGRATIONS.has(integrationName)
  if (isComputerIntegration && !workspaceId) {
    throw new Error('Local Computer Control actions require workspaceId')
  }
  const hasComputerControl = isComputerIntegration
    && !!workspaceId
    && !!runtime.config.computerControlWorkerSecret
    && !!(runtime.config.computerControlWorkerBinding || runtime.config.computerControlWorkerUrl)
  if (isComputerIntegration) {
    const inputAny = resolvedInput as Record<string, unknown>
    const headers = outboundHeaderRecordWithObservability(undefined, params.observability)
    const sessionParams = computerSessionParamsFromInput({
      orgId,
      workspaceId: workspaceId!,
      endUserId: endUserId || undefined,
      workspaceIntegrationId: params.workspaceIntegrationId || undefined,
    }, inputAny)

    let sessionId = (inputAny.sessionId as string) || undefined
    let localRunnerUrl: string | undefined
    let localRunnerCommand: string | undefined
    let handoffState: string | undefined
    let released: boolean | undefined
    let connectionState: ComputerSessionRuntimeState['connectionState'] | undefined
    let localRunnerConnected: boolean | undefined
    let localRunnerConnectedAt: string | null | undefined
    let localRunnerLastSeenAt: string | null | undefined
    let localRunnerDisconnectReason: string | null | undefined
    let localRunnerInfo: Record<string, unknown> | null | undefined
    let permissions: Record<string, unknown> | null | undefined
    let capabilities: Record<string, unknown> | null | undefined
    let deviceInfo: Record<string, unknown> | null | undefined
    let localTargetPolicy: Record<string, unknown> | null | undefined
    let signedInCompanion: SignedInComputerCompanion | undefined
    let userReclaimLock: boolean | undefined
    let requiresLocalConfirmation: boolean | undefined
    let recoveryInstruction: string | undefined
    let targetScope = sessionParams.targetScope
    let platform = sessionParams.platform

    if (hasComputerControl) {
      signedInCompanion = await readSignedInComputerCompanion(runtime, {
        orgId,
        workspaceId: workspaceId!,
        endUserId: endUserId || undefined,
      })

      if (sessionId) {
        const row = await assertComputerSessionAccess(runtime, sessionId, {
          orgId,
          workspaceId: workspaceId!,
          endUserId: endUserId || undefined,
          workspaceIntegrationId: params.workspaceIntegrationId || undefined,
        })
        targetScope = row.targetScope as any
        platform = row.platform as any
      } else if (actionName === 'start_session') {
        const s = await createComputerSession(runtime, sessionParams)
        sessionId = s.sessionId
        localRunnerUrl = s.localRunnerUrl
        localRunnerCommand = s.localRunnerCommand
        targetScope = s.targetScope
        platform = s.platform
      } else if (actionName === 'ensure_connected') {
        const s = await resolveOrCreateComputerSession(runtime, sessionParams)
        sessionId = s.sessionId
        localRunnerUrl = s.localRunnerUrl
        localRunnerCommand = s.localRunnerCommand
        targetScope = s.targetScope
        platform = s.platform
      } else if (COMPUTER_ACTIONS_REQUIRING_EXISTING_SESSION.has(actionName)) {
        const s = await resolveExistingComputerSession(runtime, sessionParams)
        sessionId = s?.sessionId
        targetScope = s?.targetScope ?? targetScope
        platform = s?.platform ?? platform
      } else {
        const s = await resolveOrCreateComputerSession(runtime, sessionParams)
        sessionId = s.sessionId
        localRunnerUrl = s.localRunnerUrl
        localRunnerCommand = s.localRunnerCommand
        targetScope = s.targetScope
        platform = s.platform
      }

      if (sessionId) {
        let state = await readComputerSessionRuntimeState(runtime, sessionId)
        if (actionName === 'ensure_connected' && state.connectionState !== 'connected') {
          const deadline = Date.now() + clampEnsureConnectedTimeout(inputAny.timeoutSeconds)
          while (Date.now() < deadline && state.connectionState !== 'connected') {
            await new Promise((resolve) => setTimeout(resolve, 500))
            state = await readComputerSessionRuntimeState(runtime, sessionId)
          }
        }
        if (state.connectionState === 'unavailable' && localRunnerCommand) {
          state = {
            ...state,
            configured: true,
            connectionState: 'waiting_for_connection',
            localRunnerDisconnectReason: state.localRunnerDisconnectReason || state.error || 'computer session state is not available yet',
          }
        }
        await syncComputerSessionRuntimeState(runtime, sessionId, state)
        connectionState = state.connectionState
        localRunnerConnected = state.localRunnerConnected
        localRunnerConnectedAt = state.localRunnerConnectedAt
        localRunnerLastSeenAt = state.localRunnerLastSeenAt
        localRunnerDisconnectReason = state.localRunnerDisconnectReason
        localRunnerInfo = state.localRunnerInfo
        permissions = state.permissions
        capabilities = state.capabilities
        deviceInfo = state.deviceInfo
        localTargetPolicy = state.localTargetPolicy
        if (state.localTargetPolicy?.targetScope === 'display' || state.localTargetPolicy?.targetScope === 'app_window') {
          targetScope = state.localTargetPolicy.targetScope as any
        }
        userReclaimLock = state.userReclaimLock
        handoffState = state.handoffState || handoffState

        if (
          state.connectionState !== 'connected'
          && state.connectionState !== 'revoked'
          && state.connectionState !== 'unavailable'
          && !localRunnerCommand
          && !signedInCompanion?.available
        ) {
          const recovery = await mintComputerSessionUrls(runtime, sessionId)
          localRunnerUrl = recovery?.localRunnerUrl
          localRunnerCommand = recovery?.localRunnerCommand
        }
        recoveryInstruction = computerRecoveryMessageWithCompanion(state, signedInCompanion)

        if (!COMPUTER_ACTIONS_WITHOUT_CONNECTED_COMPANION.has(actionName) && (state.connectionState !== 'connected' || state.userReclaimLock)) {
          throw new Error(state.userReclaimLock ? 'Local user confirmation is required before agent control can resume.' : recoveryInstruction)
        }
      }

      if (
        hasComputerControl
        && (
          actionName === 'request_human'
          || (COMPUTER_AGENT_INTEGRATIONS.has(integrationName) && actionName === 'stop_task')
        )
        && sessionId
      ) {
        const reason = typeof inputAny.reason === 'string' && inputAny.reason.trim()
          ? { reason: inputAny.reason.trim() }
          : undefined
        const h = await applyComputerHandoff(runtime, sessionId, 'to_user', reason)
        handoffState = h.handoffState
        userReclaimLock = h.userReclaimLock
      } else if (hasComputerControl && actionName === 'resume' && sessionId) {
        const h = await applyComputerHandoff(runtime, sessionId, 'to_agent')
        handoffState = h.handoffState
        userReclaimLock = h.userReclaimLock
        requiresLocalConfirmation = h.requiresLocalConfirmation
      } else if (hasComputerControl && actionName === 'end_session' && sessionId) {
        const e = await endComputerSession(runtime, sessionId)
        released = e.released
        connectionState = 'revoked'
        handoffState = 'revoked'
      }
    }

    resolvedInput = {
      ...resolvedInput,
      __computerControlConfig: {
        workerUrl: runtime.config.computerControlWorkerUrl,
        workerBinding: runtime.config.computerControlWorkerBinding,
        secret: runtime.config.computerControlWorkerSecret,
        sessionId,
        orgId,
        workspaceId,
        endUserId: endUserId || undefined,
        localRunnerUrl,
        localRunnerCommand,
        handoffState,
        released,
        platform,
        targetScope,
        connectionState,
        localRunnerConnected,
        localRunnerConnectedAt,
        localRunnerLastSeenAt,
        localRunnerDisconnectReason,
        localRunnerInfo,
        permissions,
        capabilities,
        deviceInfo,
        localTargetPolicy,
        signedInCompanion,
        userReclaimLock,
        requiresLocalConfirmation,
        recoveryInstruction,
        headers,
      },
    }
  }

  let authValue: unknown = undefined
  if (auth && action.requireAuth) {
    authValue = scopeAuthForAction(auth.value as Record<string, unknown>)
  }

  const store = createStore(runtime.db, orgId, `action:${workspaceId || orgId}`)
  const billingEnabled = isBillingEnforced(runtime.config)

  const start = Date.now()
  const { __storage, __kvStore } = createPersistenceHelpers({
    runtime,
    orgId,
    workspaceId,
    workspaceIntegrationId: params.workspaceIntegrationId,
    workspaceIntegrationSettings,
    integrationName,
    endUserId,
    billingEnabled,
  })

  let advancedCodeSandbox: AdvancedCodeExecutionPlan | null = null
  if (hasSandboxRuntime) {
    advancedCodeSandbox = await buildAdvancedCodeExecutionPlan({
      settings: advancedCodeSettings,
      orgId,
      workspaceId: workspaceId || undefined,
      endUserId: endUserId || undefined,
    })
    resolvedInput = {
      ...resolvedInput,
      __advancedCodeExecutionPlan: advancedCodeSandbox,
    }
    await trackSandboxInstance(runtime.db, {
      orgId,
      workspaceId,
      endUserId,
      sandboxId: advancedCodeSandbox.sandboxId,
      runtime: 'advanced-code',
      persistent: advancedCodeSandbox.persistSandbox,
      storagePrefix: advancedCodeSandbox.storagePath,
    })
  }

  const context = {
    auth: authValue,
    propsValue: resolvedInput,
    store,
    project: { id: workspaceId || orgId, externalId: orgId },
    flow: { id: workspaceId || orgId },
    flows: { current: { id: workspaceId || orgId } },
    __storage,
    __kvStore,
    connections: {
      get: async (_key: string) => auth?.value || null,
    },
    server: {
      publicUrl: runtime.config.publicUrl,
      apiUrl: runtime.config.publicUrl,
    },
    files: {
      write: async ({ fileName, data, contentType }: { fileName: string; data: ArrayBuffer | Uint8Array | string; contentType?: string }) => {
        return writeExecutionFile(runtime, { orgId, workspaceId, endUserId, fileName, data, contentType })
      },
    },
    run: {
      id: crypto.randomUUID(),
      stop: () => {},
      pause: () => {},
    },
  }

  try {
    const output = await action.run(context)
    if (auth?.id) {
      // Track real usage so billing can count monthly active connections.
      try {
        await runtime.db.update(connections)
          .set({ lastUsedAt: new Date() })
          .where(and(eq(connections.id, auth.id), eq(connections.orgId, orgId)))
      } catch (err) {
        console.error('[Usage] Failed to update connection lastUsedAt:', err)
      }
    }
    const duration = Date.now() - start
    return { success: true, output, duration }
  } catch (error: unknown) {
    const duration = Date.now() - start
    if (error instanceof SandboxQuotaExceededError || error instanceof SandboxStorageUnavailableError) throw Object.assign(error, { duration })
    const message = error instanceof Error ? error.message : String(error)
    const structuredRecovery = structuredRecoveryFromError(error)
    throw Object.assign(
      new Error(`Action ${integrationName}/${actionName} failed: ${message}`),
      {
        duration,
        cause: error,
        ...(structuredRecovery || {}),
      }
    )
  } finally {
    if (advancedCodeSandbox && !advancedCodeSandbox.persistSandbox) {
      const client = createSandboxClient(
        advancedCodeSandboxConfig?.workerUrl,
        advancedCodeSandboxConfig?.secret,
        advancedCodeSandboxConfig?.workerBinding,
      )
      if (client) {
        try {
          await client.destroySandbox(advancedCodeSandbox.sandboxId, advancedCodeSandboxConfig?.headers)
          await markSandboxDestroyed(runtime.db, advancedCodeSandbox.sandboxId)
        } catch (err) {
          console.error('[Sandbox] Failed to destroy ephemeral sandbox:', err)
        }
      }
    }
  }
}
