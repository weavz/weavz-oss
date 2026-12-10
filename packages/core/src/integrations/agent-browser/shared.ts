import { Property } from '@activepieces/pieces-framework'
import { createBrowserSandboxClient } from '../../lib/browser-sandbox/client'

export interface BrowserSandboxActionConfig {
  integrationName?: string
  integrationAlias?: string | null
  workerUrl?: string
  secret?: string
  workerBinding?: { fetch: (request: Request) => Promise<Response> }
  sessionId?: string
  viewerUrl?: string
  localRunnerUrl?: string
  localRunnerCommand?: string
  localProfileId?: string
  backend?: 'container' | 'local_chrome' | 'chrome_extension'
  runtime?: 'chrome_extension' | 'managed_profile'
  extensionInstallUrl?: string
  connectionState?: 'connected' | 'waiting_for_connection' | 'disconnected' | 'revoked' | 'not_applicable' | 'unavailable'
  localRunnerConnected?: boolean
  localRunnerConnectedAt?: string | null
  localRunnerLastSeenAt?: string | null
  localRunnerDisconnectReason?: string | null
  localRunnerInfo?: Record<string, unknown> | null
  recoveryInstruction?: string
  headers?: HeadersInit
  handoffState?: 'agent' | 'user' | 'paused' | 'revoked'
  released?: boolean
  profileKey?: string | null
}

export type BrowserControlState =
  | 'agent_control'
  | 'human_control'
  | 'starting'
  | 'needs_connection'
  | 'needs_human'
  | 'expired'
  | 'error'

export type BrowserRequiredAction = 'proceed' | 'resume' | 'wait' | 'connect' | 'start_session'

export interface BrowserRecovery {
  code: string
  recoverable: boolean
  recommendedAction: BrowserRequiredAction
  recommendedNextCommand?: string
  command?: string
  message: string
}

function browserActionTarget(cfg: BrowserSandboxActionConfig): string {
  return cfg.integrationAlias || cfg.integrationName || 'agent-browser'
}

function codeSafeActionTarget(value: string): string {
  return value.replace(/[^a-zA-Z0-9_$]/g, '_').replace(/^([^a-zA-Z_$])/, '_$1')
}

function browserActionCommand(cfg: BrowserSandboxActionConfig, action: string): string {
  return `${codeSafeActionTarget(browserActionTarget(cfg))}.${codeSafeActionTarget(action)}`
}

export function browserRecoveryForAction(
  cfg: BrowserSandboxActionConfig,
  action: BrowserRequiredAction,
  message: string,
  code = action === 'resume' ? 'browser_control_required' : 'browser_recovery_required',
): BrowserRecovery {
  const recommendedNextCommand = action === 'proceed'
    ? undefined
    : browserActionCommand(cfg, action === 'connect' ? 'ensure_connected' : action)
  return {
    code,
    recoverable: action !== 'proceed',
    recommendedAction: action,
    recommendedNextCommand,
    command: recommendedNextCommand ? `weavz run ${recommendedNextCommand}` : undefined,
    message,
  }
}

export class BrowserActionRecoveryError extends Error {
  readonly code: string
  readonly recoverable: boolean
  readonly recommendedAction: BrowserRequiredAction
  readonly recovery: BrowserRecovery

  constructor(message: string, recovery: BrowserRecovery) {
    super(message)
    this.name = 'BrowserActionRecoveryError'
    this.code = recovery.code
    this.recoverable = recovery.recoverable
    this.recommendedAction = recovery.recommendedAction
    this.recovery = recovery
  }
}

function browserControlErrorMessage(cfg: BrowserSandboxActionConfig, op: string): string {
  const resume = browserActionCommand(cfg, 'resume')
  return `Human currently holds browser control. Run ${resume} before ${op}.`
}

function isBrowserControlError(status: number, message: string): boolean {
  return status === 409 && /agent does not hold control|human currently holds browser control/i.test(message)
}

function isBrowserSessionExpiredError(status: number, message: string): boolean {
  return status === 410 || /session revoked|session expired|session is not configured/i.test(message)
}

export interface BrowserActionContext {
  propsValue: Record<string, unknown>
  auth?: unknown
  files?: {
    write: (file: {
      fileName: string
      data: ArrayBuffer | Uint8Array | string
      contentType?: string
    }) => Promise<string>
  }
}

export const sessionIdProp = Property.ShortText({
  displayName: 'Session ID',
  description: 'Target a specific browser session. Omit to use the auto-managed session for this end user.',
  required: false,
})

export const targetProp = Property.ShortText({
  displayName: 'Target',
  description: 'An element ref from snapshot, such as "e5", or a CSS selector.',
  required: true,
})

export function browserActionContext(context: unknown): BrowserActionContext {
  return context as BrowserActionContext
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function getBrowserRunner(context: unknown) {
  const props = browserActionContext(context).propsValue
  const cfg = props.__browserSandboxConfig as BrowserSandboxActionConfig | undefined

  if (!cfg) {
    throw new Error('Agent Browser is not configured on this deployment.')
  }

  const client = createBrowserSandboxClient({
    workerUrl: cfg.workerUrl,
    secret: cfg.secret,
    workerBinding: cfg.workerBinding,
    headers: cfg.headers,
  })
  if (!client) {
    throw new Error('Agent Browser is not configured on this deployment.')
  }
  if (!cfg.sessionId) {
    throw new Error('No active browser session was found. Start a browser session first or omit sessionId on a browser action that can create one.')
  }

  return {
    cfg,
    sessionId: cfg.sessionId,
    client,
    async op(op: string, params: Record<string, unknown> = {}): Promise<Record<string, any>> {
      const result = await client.op(cfg.sessionId as string, op, params)
      if (result.status !== 200) {
        let message = result.body?.error || `Browser op '${op}' failed (${result.status})`
        if (isBrowserControlError(result.status, String(message))) {
          const recovery = browserRecoveryForAction(
            cfg,
            'resume',
            browserControlErrorMessage(cfg, op),
            'browser_control_required',
          )
          throw new BrowserActionRecoveryError(recovery.message, recovery)
        }
        if (isBrowserSessionExpiredError(result.status, String(message))) {
          const recovery = browserRecoveryForAction(
            cfg,
            'start_session',
            `Browser session is no longer usable. Start a new session before ${op}.`,
            'browser_recovery_required',
          )
          throw new BrowserActionRecoveryError(recovery.message, recovery)
        }
        if (cfg.backend === 'local_chrome' && cfg.localRunnerCommand && String(message).includes('local browser companion')) {
          message = `${message}. Run: ${cfg.localRunnerCommand}`
        }
        throw new Error(message)
      }
      return (result.body ?? {}) as Record<string, any>
    },
  }
}
