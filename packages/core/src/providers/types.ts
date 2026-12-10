import type { Database } from '../db/client'

// ============================================================================
// PROVIDER INTERFACES
// ============================================================================

export interface QueueProvider {
  send(queueName: string, data: unknown, options?: { delaySeconds?: number }): Promise<void>
}

export interface CacheProvider {
  get(key: string): Promise<string | null>
  set(key: string, value: string, ttlSeconds: number): Promise<void>
  setNx(key: string, value: string, ttlSeconds: number): Promise<boolean>
  delete(key: string): Promise<void>
  /**
   * Atomically increment a numeric key and return the new value.
   * If the key doesn't exist, it's initialized to 0 before incrementing.
   * Used for rate limiting counters.
   */
  incr(key: string): Promise<number>
}

export interface RateLimitDecision {
  allowed: boolean
  // Some hosted limiters do not expose a remaining count.
  remaining?: number
  resetAt: number
}

export interface RateLimitProvider {
  check(key: string, limit: number): Promise<RateLimitDecision>
}

export interface StorageFile {
  key: string
  size: number
  lastModified: Date
}

export interface StorageProvider {
  put(key: string, data: ArrayBuffer | Uint8Array | string, contentType?: string): Promise<void>
  get(key: string): Promise<ArrayBuffer | null>
  delete(key: string): Promise<void>
  list(prefix: string): Promise<string[]>
  listWithSizes(prefix: string): Promise<StorageFile[]>
}

export interface SchedulerProvider {
  upsertRepeatingJob(params: {
    jobId: string
    queueName: string
    data: unknown
    cronExpression: string
    timezone?: string
  }): Promise<void>
  removeRepeatingJob(jobId: string): Promise<void>
}

export interface AiBinding {
  run(model: string, input: unknown): Promise<unknown>
}

// ============================================================================
// RUNTIME CONFIG
// ============================================================================

export interface RuntimeConfig {
  encryptionKey: string
  publicUrl: string
  dashboardUrl?: string
  betterAuthSecret: string
  betterAuthUrl: string
  serviceKey?: string
  serviceKeys?: string[]
  storageEndpoint?: string
  storageAccountId?: string
  storageAccessKeyId?: string
  storageSecretAccessKey?: string
  storageBucketName?: string
  storageRegion?: string
  githubClientId?: string
  githubClientSecret?: string
  githubMarketplaceWebhookSecret?: string
  googleClientId?: string
  googleClientSecret?: string
  microsoftClientId?: string
  microsoftClientSecret?: string
  appleClientId?: string
  appleClientSecret?: string
  signingSecrets?: Record<string, string>

  // Notification delivery (Cloudflare native binding or REST transport).
  emailProvider?: import('./email').EmailProvider
  emailFrom?: string
  productEmailsEnabledAt?: string
  productEmailFrom?: string
  productEmailReplyTo?: string
  productEmailRecipientAllowlist?: string[]
  // Separate opt-in re-engagement. Missing configuration disables campaigns.
  reminderEmailProvider?: import('./email').EmailProvider
  reminderEmailsEnabledAt?: string
  reminderEmailFrom?: string
  reminderEmailRecipientAllowlist?: string[]
  reminderEmailPostalAddress?: string

  // Recognized internal product admins.
  productAdminEmails?: string[]

  // Platform OAuth apps — auto-seeded for all orgs
  pieceOAuthApps?: Record<string, { clientId: string; clientSecret: string }>

  // Sandbox worker (for Advanced Code piece)
  sandboxWorkerUrl?: string
  sandboxWorkerSecret?: string
  sandboxCallbackUrl?: string
  sandboxWorkerBinding?: { fetch: (request: Request) => Promise<Response> }

  // MCP Code Mode sandbox worker. Falls back to sandboxWorker* when unset.
  mcpSandboxWorkerUrl?: string
  mcpSandboxWorkerSecret?: string
  mcpSandboxWorkerBinding?: { fetch: (request: Request) => Promise<Response> }
  mcpCodeSandboxPoolSize?: number

  // Browser sandbox worker (headed Chromium + human/agent handoff). The API control plane drives
  // its per-session Durable Objects over HTTP with this URL + edge secret.
  browserSandboxWorkerUrl?: string
  browserSandboxWorkerSecret?: string
  browserSandboxWorkerBinding?: { fetch: (request: Request) => Promise<Response> }
  browserStealthSandboxWorkerUrl?: string
  browserStealthSandboxWorkerSecret?: string
  browserStealthSandboxWorkerBinding?: { fetch: (request: Request) => Promise<Response> }
  localBrowserExtensionInstallUrl?: string

  // Computer control worker (local desktop companion sessions). The API control plane drives its
  // per-session Durable Objects over HTTP with this URL + edge secret.
  computerControlWorkerUrl?: string
  computerControlWorkerSecret?: string
  computerControlWorkerBinding?: { fetch: (request: Request) => Promise<Response> }

  // Stripe billing
  stripeSecretKey?: string
  stripeWebhookSecret?: string
  stripePriceIdPro?: string
  stripePriceIdProAnnual?: string
  stripePriceIdTeam?: string
  stripePriceIdTeamAnnual?: string
  stripePriceIdScale?: string
  stripePriceIdScaleAnnual?: string

  // Stripe metered overage price IDs
  stripePriceIdConnectionOverage?: string
  stripePriceIdMcpServerOverage?: string
  stripePriceIdMemberOverage?: string
  stripePriceIdSandboxHours?: string

  // Billing behavior
  billingCountPlayground?: boolean
  publicWebhookRateLimitPerMinute?: number

  // Dashboard voice transcription (session-only playground helper)
  voiceTranscriptionProvider?: string
  voiceTranscriptionApiKey?: string
  voiceTranscriptionBaseUrl?: string
  voiceTranscriptionModel?: string
  voiceTranscriptionAiBinding?: AiBinding

  // Shard workers (service bindings for npm integration execution)
  shardAuthSecret?: string
  shardBindings?: Record<string, { fetch: (request: Request) => Promise<Response> }>

  // Native executor sidecar (service binding for irreducible Node/Linux integrations)
  nativeExecutorAuthSecret?: string
  nativeExecutorBinding?: { fetch: (request: Request) => Promise<Response> }

  // Operational observability
  otelEnabled?: boolean
  otelExporterOtlpEndpoint?: string
  otelExporterOtlpHeaders?: string
  otelServiceName?: string
  otelServiceVersion?: string
  otelEnvironment?: string
  otelSampleRate?: number
  otelSlowRequestMs?: number
  logLevel?: string
}

// ============================================================================
// RUNTIME — the single dependency all business logic uses
// ============================================================================

/**
 * Base runtime interface with required providers.
 * All workers have access to DB, config, and cache.
 */
export interface BaseRuntime {
  db: Database
  config: RuntimeConfig
  cache: CacheProvider
  rateLimiter?: RateLimitProvider
  /**
   * CF Workers ExecutionContext for ctx.waitUntil() support.
   * Used to ensure fire-and-forget promises (usage tracking, webhooks)
   * complete even after response is sent.
   * Undefined in Node.js runtime (not needed).
   */
  executionCtx?: ExecutionContext
}

/**
 * Full runtime with all providers.
 * Used by Execution Worker which needs access to queues, storage, and scheduler.
 */
export interface Runtime extends BaseRuntime {
  queue: QueueProvider
  storage: StorageProvider
  scheduler: SchedulerProvider
}

/**
 * Gateway runtime with minimal providers.
 * API Gateway only needs DB, config, and cache - no queues/storage/scheduler.
 */
export type GatewayRuntime = BaseRuntime

/**
 * Cloudflare Workers ExecutionContext interface
 * Minimal typing for ctx.waitUntil() support
 */
export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void
  passThroughOnException(): void
}
