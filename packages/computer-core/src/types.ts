export type ComputerPlatform = 'macos'

export type ComputerSessionStatus = 'pending' | 'active' | 'paused' | 'revoked' | 'error'

export type ComputerHandoffState = 'agent' | 'user' | 'paused' | 'revoked'

export type ComputerAuthority = 'agent' | 'user' | 'none'

export type ComputerHandoffEvent = 'to_agent' | 'to_user' | 'pause' | 'revoke'

export type ComputerConnectionState =
  | 'connected'
  | 'waiting_for_connection'
  | 'disconnected'
  | 'revoked'
  | 'unavailable'

export type ComputerTargetScope = 'app_window' | 'display'

export interface ComputerLocalTargetPolicySummary {
  accessMode?: 'selected_applications' | 'all_applications' | 'full_computer'
  targetScope?: ComputerTargetScope
  allowAllApplications?: boolean
  selectedApplicationCount?: number
  selectedHighRiskApplicationCount?: number
  allowsHighRiskApplications?: boolean
  autoPauseOnFocusLoss?: boolean
  capabilities?: Record<string, boolean>
}

export interface ComputerPermissionState {
  screenRecording?: 'granted' | 'missing' | 'unknown'
  accessibility?: 'granted' | 'missing' | 'unknown'
  inputMonitoring?: 'granted' | 'missing' | 'unknown' | 'not_required'
}

export interface ComputerRunnerHello {
  type: 'hello'
  protocolVersion: 1
  platform: ComputerPlatform
  appVersion?: string
  device?: Record<string, unknown>
  permissions?: ComputerPermissionState
  capabilities?: Record<string, unknown>
  targetPolicy?: ComputerLocalTargetPolicySummary
}

export interface ComputerConfigureMessage {
  type: 'configure'
  targetScope: ComputerTargetScope
  allowedApplications?: string[]
  autoPauseOnFocusLoss: boolean
}

export interface ComputerAuthorityMessage {
  type: 'authority'
  authority: ComputerAuthority
  handoffState: ComputerHandoffState
  userReclaimLock?: boolean
}

export interface ComputerOpMessage {
  type: 'op'
  id: string
  op: string
  params: Record<string, unknown>
  intent?: string
}

export interface ComputerOpResultMessage {
  type: 'op_result'
  id: string
  ok: boolean
  result?: Record<string, unknown>
  error?: string
}

export interface ComputerCancelOpMessage {
  type: 'cancel_op'
  id?: string
  reason?: string
}

export interface ComputerShutdownMessage {
  type: 'shutdown'
  reason?: string
}

export interface ComputerPermissionUpdateMessage {
  type: 'permissions'
  permissions?: ComputerPermissionState
}

export interface ComputerTargetPolicyUpdateMessage {
  type: 'target_policy'
  targetPolicy?: ComputerLocalTargetPolicySummary
}
