// ============================================================================
// TRIGGER STRATEGIES
// ============================================================================

export enum TriggerStrategy {
  WEBHOOK = 'WEBHOOK',
  POLLING = 'POLLING',
  APP_WEBHOOK = 'APP_WEBHOOK',
  SCHEDULE = 'SCHEDULE',
}

// ============================================================================
// TRIGGER HOOK TYPES
// ============================================================================

export enum TriggerHookType {
  ON_ENABLE = 'ON_ENABLE',
  ON_DISABLE = 'ON_DISABLE',
  HANDSHAKE = 'HANDSHAKE',
  RENEW = 'RENEW',
  TEST = 'TEST',
  RUN = 'RUN',
}

// ============================================================================
// TRIGGER PAYLOAD
// ============================================================================

export interface TriggerPayload<T = unknown> {
  body: T
  rawBody?: unknown
  headers: Record<string, string>
  queryParams: Record<string, string>
}

export function createTriggerPayload<T = unknown>(params: {
  body: T
  headers: Record<string, string>
  queryParams: Record<string, string>
  rawBody?: unknown
}): TriggerPayload<T> {
  return {
    body: params.body,
    rawBody: params.rawBody,
    headers: params.headers,
    queryParams: params.queryParams,
  }
}

// ============================================================================
// WEBHOOK HANDSHAKE
// ============================================================================

export enum HandshakeStrategy {
  NONE = 'NONE',
  HEADER_PRESENT = 'HEADER_PRESENT',
  QUERY_PRESENT = 'QUERY_PRESENT',
  BODY_PARAM_PRESENT = 'BODY_PARAM_PRESENT',
}

export interface HandshakeConfiguration {
  strategy: HandshakeStrategy
  paramName?: string
}

export interface HandshakeResponse {
  status: number
  body?: unknown
  headers?: Record<string, string>
}

// ============================================================================
// WEBHOOK RENEWAL
// ============================================================================

export enum WebhookRenewStrategy {
  NONE = 'NONE',
  CRON = 'CRON',
}

export interface WebhookRenewConfiguration {
  strategy: WebhookRenewStrategy
  cronExpression?: string
}

// ============================================================================
// SCHEDULE CONFIGURATION
// ============================================================================

export interface ScheduleOptions {
  cronExpression: string
  timezone?: string
}

// ============================================================================
// TRIGGER HOOK RESULTS
// ============================================================================

export interface OnEnableResult {
  webhookUrl?: string
  scheduleOptions?: ScheduleOptions
  listeners?: Array<{ event: string; identifierValue: string }>
}

export interface OnDisableResult {}

export interface HandshakeResult {
  success: boolean
  response?: HandshakeResponse
}

export interface RenewResult {
  success: boolean
}

export interface TestResult {
  success: boolean
  output: unknown[]
}

export interface RunResult {
  success: boolean
  output: unknown[]
}

// ============================================================================
// TRIGGER CONTEXT
// ============================================================================

export interface TriggerStore {
  get<T>(key: string): Promise<T | null>
  put<T>(key: string, value: T): Promise<void>
  delete(key: string): Promise<void>
}

export interface AppEventListeners {
  createListeners(params: { events: string[]; identifierValue: string }): void
}

export interface BaseTriggerContext {
  store: TriggerStore
  auth: unknown
  propsValue: Record<string, unknown>
  project: { id: string; externalId?: string }
  server: {
    apiUrl: string
    publicUrl: string
    token: string
  }
}

export interface WebhookTriggerContext extends BaseTriggerContext {
  webhookUrl: string
  payload: TriggerPayload
}

export interface PollingTriggerContext extends BaseTriggerContext {
  setSchedule(options: ScheduleOptions): void
  payload: TriggerPayload<{}>
}

export interface AppWebhookTriggerContext extends BaseTriggerContext {
  webhookUrl: string
  app: AppEventListeners
  payload: TriggerPayload
}

// ============================================================================
// TRIGGER DEFINITION
// ============================================================================

export interface PieceTriggerDefinition {
  name: string
  displayName: string
  description: string
  type: TriggerStrategy
  props: Record<string, unknown>
  requireAuth: boolean
  handshakeConfiguration?: HandshakeConfiguration
  renewConfiguration?: WebhookRenewConfiguration
  sampleData?: unknown
}

export interface FlowTriggerConfig {
  name: string
  displayName: string
  type: 'INTEGRATION_TRIGGER' | 'WEBHOOK' | 'SCHEDULE'
  settings: {
    integrationName: string
    integrationVersion?: string
    triggerName: string
    connectionExternalId?: string
    input: Record<string, unknown>
  }
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

export function isWebhookTrigger(type: TriggerStrategy): boolean {
  return type === TriggerStrategy.WEBHOOK || type === TriggerStrategy.APP_WEBHOOK
}

export function requiresScheduling(type: TriggerStrategy): boolean {
  return type === TriggerStrategy.POLLING || type === TriggerStrategy.SCHEDULE
}

export function extractDedupeKey(item: unknown): string | null {
  if (
    typeof item === 'object' &&
    item !== null &&
    '_dedupe_key' in item &&
    typeof (item as Record<string, unknown>)._dedupe_key === 'string'
  ) {
    return (item as Record<string, unknown>)._dedupe_key as string
  }
  return null
}

export function removeDedupeKey<T>(item: T): T {
  if (typeof item === 'object' && item !== null && '_dedupe_key' in item) {
    const { _dedupe_key, ...rest } = item as Record<string, unknown>
    return rest as T
  }
  return item
}
