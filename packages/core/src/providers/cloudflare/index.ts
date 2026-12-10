import { resendEmailProvider, cloudflareEmailProvider, type CloudflareEmailBinding } from '../email'
import type { AiBinding, Runtime, RuntimeConfig } from '../types'
import { createCfDb } from '../../db/client-cloudflare'
import { createCfQueueProvider, type CfQueueBindings } from './queue'
import { createCfCacheProvider } from './cache'
import { createCfStorageProvider } from './storage'
import { createCfSchedulerProvider } from './scheduler'
import { createCfRateLimitProvider, type CfRateLimitBindings } from './rate-limiter'
export { createCfSchedulerProvider }

export interface CfBindings extends CfRateLimitBindings {
  HYPERDRIVE: Hyperdrive
  DEDUP_KV: KVNamespace
  FILES_BUCKET: R2Bucket
  AI?: AiBinding
  WEBHOOK_QUEUE: Queue
  POLLING_QUEUE: Queue
  LIFECYCLE_QUEUE: Queue
  RENEWAL_QUEUE: Queue
  // Sandbox worker (separate CF Worker with containers)
  SANDBOX_WORKER?: { fetch: (request: Request) => Promise<Response> }
  SANDBOX_WORKER_URL?: string
  SANDBOX_WORKER_SECRET?: string
  SANDBOX_CALLBACK_URL?: string
  // Lightweight MCP Code Mode sandbox worker
  MCP_SANDBOX_WORKER?: { fetch: (request: Request) => Promise<Response> }
  MCP_SANDBOX_WORKER_URL?: string
  MCP_SANDBOX_WORKER_SECRET?: string
  MCP_CODE_SANDBOX_POOL_SIZE?: string
  // Browser sandbox worker
  BROWSER_SANDBOX_WORKER?: { fetch: (request: Request) => Promise<Response> }
  BROWSER_SANDBOX_WORKER_URL?: string
  BROWSER_SANDBOX_WORKER_SECRET?: string
  BROWSER_STEALTH_SANDBOX_WORKER?: { fetch: (request: Request) => Promise<Response> }
  BROWSER_STEALTH_SANDBOX_WORKER_URL?: string
  BROWSER_STEALTH_SANDBOX_WORKER_SECRET?: string
  LOCAL_BROWSER_EXTENSION_INSTALL_URL?: string
  // Computer control worker
  COMPUTER_CONTROL_WORKER?: { fetch: (request: Request) => Promise<Response> }
  COMPUTER_CONTROL_WORKER_URL?: string
  COMPUTER_CONTROL_WORKER_SECRET?: string
  // Secrets
  ENCRYPTION_KEY: string
  PUBLIC_URL: string
  BETTER_AUTH_SECRET: string
  BETTER_AUTH_URL: string
  DASHBOARD_URL?: string
  SERVICE_KEY?: string
  SERVICE_KEYS?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  GITHUB_MARKETPLACE_WEBHOOK_SECRET?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  MICROSOFT_CLIENT_ID?: string
  MICROSOFT_CLIENT_SECRET?: string
  APPLE_CLIENT_ID?: string
  APPLE_CLIENT_SECRET?: string
  EMAIL_FROM?: string
  EMAIL?: CloudflareEmailBinding
  PRODUCT_EMAILS_ENABLED_AT?: string
  PRODUCT_EMAIL_FROM?: string
  PRODUCT_EMAIL_REPLY_TO?: string
  PRODUCT_EMAIL_RECIPIENT_ALLOWLIST?: string
  PRODUCT_ADMIN_EMAILS?: string
  REMINDER_RESEND_API_KEY?: string
  REMINDER_EMAILS_ENABLED_AT?: string
  REMINDER_EMAIL_FROM?: string
  REMINDER_EMAIL_RECIPIENT_ALLOWLIST?: string
  REMINDER_EMAIL_POSTAL_ADDRESS?: string
  // Storage API credentials (for presigned URLs)
  STORAGE_ENDPOINT?: string
  STORAGE_ACCOUNT_ID?: string
  STORAGE_ACCESS_KEY_ID?: string
  STORAGE_SECRET_ACCESS_KEY?: string
  STORAGE_BUCKET_NAME?: string
  // Platform OAuth apps — Google (5 bucketed apps)
  PIECE_OAUTH_GOOGLE_WORKSPACE_CLIENT_ID?: string
  PIECE_OAUTH_GOOGLE_WORKSPACE_CLIENT_SECRET?: string
  PIECE_OAUTH_GOOGLE_DRIVE_CLIENT_ID?: string
  PIECE_OAUTH_GOOGLE_DRIVE_CLIENT_SECRET?: string
  PIECE_OAUTH_GOOGLE_CLOUD_CLIENT_ID?: string
  PIECE_OAUTH_GOOGLE_CLOUD_CLIENT_SECRET?: string
  PIECE_OAUTH_GOOGLE_MARKETING_CLIENT_ID?: string
  PIECE_OAUTH_GOOGLE_MARKETING_CLIENT_SECRET?: string
  PIECE_OAUTH_GOOGLE_EDUCATION_CLIENT_ID?: string
  PIECE_OAUTH_GOOGLE_EDUCATION_CLIENT_SECRET?: string
  // Platform OAuth apps — Microsoft (2 platform-managed apps)
  PIECE_OAUTH_MICROSOFT_365_CLIENT_ID?: string
  PIECE_OAUTH_MICROSOFT_365_CLIENT_SECRET?: string
  PIECE_OAUTH_MICROSOFT_TEAMS_CLIENT_ID?: string
  PIECE_OAUTH_MICROSOFT_TEAMS_CLIENT_SECRET?: string
  // Platform OAuth apps — other providers
  PIECE_OAUTH_SLACK_CLIENT_ID?: string
  PIECE_OAUTH_SLACK_CLIENT_SECRET?: string
  PIECE_OAUTH_GITHUB_CLIENT_ID?: string
  PIECE_OAUTH_GITHUB_CLIENT_SECRET?: string
  PIECE_OAUTH_NOTION_CLIENT_ID?: string
  PIECE_OAUTH_NOTION_CLIENT_SECRET?: string
  PIECE_OAUTH_HUBSPOT_CLIENT_ID?: string
  PIECE_OAUTH_HUBSPOT_CLIENT_SECRET?: string
  PIECE_OAUTH_SALESFORCE_CLIENT_ID?: string
  PIECE_OAUTH_SALESFORCE_CLIENT_SECRET?: string
  PIECE_OAUTH_PIPEDRIVE_CLIENT_ID?: string
  PIECE_OAUTH_PIPEDRIVE_CLIENT_SECRET?: string
  PIECE_OAUTH_ZOHO_CLIENT_ID?: string
  PIECE_OAUTH_ZOHO_CLIENT_SECRET?: string
  PIECE_OAUTH_MAILCHIMP_CLIENT_ID?: string
  PIECE_OAUTH_MAILCHIMP_CLIENT_SECRET?: string
  PIECE_OAUTH_QUICKBOOKS_CLIENT_ID?: string
  PIECE_OAUTH_QUICKBOOKS_CLIENT_SECRET?: string
  PIECE_OAUTH_XERO_CLIENT_ID?: string
  PIECE_OAUTH_XERO_CLIENT_SECRET?: string
  PIECE_OAUTH_FACEBOOK_PAGES_CLIENT_ID?: string
  PIECE_OAUTH_FACEBOOK_PAGES_CLIENT_SECRET?: string
  PIECE_OAUTH_FACEBOOK_LEADS_CLIENT_ID?: string
  PIECE_OAUTH_FACEBOOK_LEADS_CLIENT_SECRET?: string
  PIECE_OAUTH_INSTAGRAM_CLIENT_ID?: string
  PIECE_OAUTH_INSTAGRAM_CLIENT_SECRET?: string
  PIECE_OAUTH_WRIKE_CLIENT_ID?: string
  PIECE_OAUTH_WRIKE_CLIENT_SECRET?: string
  PIECE_OAUTH_TWITTER_CLIENT_ID?: string
  PIECE_OAUTH_TWITTER_CLIENT_SECRET?: string
  PIECE_OAUTH_REDDIT_CLIENT_ID?: string
  PIECE_OAUTH_REDDIT_CLIENT_SECRET?: string
  PIECE_OAUTH_PINTEREST_CLIENT_ID?: string
  PIECE_OAUTH_PINTEREST_CLIENT_SECRET?: string
  PIECE_OAUTH_HELPSCOUT_CLIENT_ID?: string
  PIECE_OAUTH_HELPSCOUT_CLIENT_SECRET?: string
  PIECE_OAUTH_ASANA_CLIENT_ID?: string
  PIECE_OAUTH_ASANA_CLIENT_SECRET?: string
  PIECE_OAUTH_CLICKUP_CLIENT_ID?: string
  PIECE_OAUTH_CLICKUP_CLIENT_SECRET?: string
  PIECE_OAUTH_DROPBOX_CLIENT_ID?: string
  PIECE_OAUTH_DROPBOX_CLIENT_SECRET?: string
  PIECE_OAUTH_FIGMA_CLIENT_ID?: string
  PIECE_OAUTH_FIGMA_CLIENT_SECRET?: string
  PIECE_OAUTH_FORMSTACK_CLIENT_ID?: string
  PIECE_OAUTH_FORMSTACK_CLIENT_SECRET?: string
  PIECE_OAUTH_INTERCOM_CLIENT_ID?: string
  PIECE_OAUTH_INTERCOM_CLIENT_SECRET?: string
  PIECE_OAUTH_LINKEDIN_CLIENT_ID?: string
  PIECE_OAUTH_LINKEDIN_CLIENT_SECRET?: string
  PIECE_OAUTH_SPOTIFY_CLIENT_ID?: string
  PIECE_OAUTH_SPOTIFY_CLIENT_SECRET?: string
  PIECE_OAUTH_TODOIST_CLIENT_ID?: string
  PIECE_OAUTH_TODOIST_CLIENT_SECRET?: string
  // Shard workers (service bindings)
  SHARD_AUTH_SECRET?: string
  // Dynamic shard bindings: SHARD_1, SHARD_2, etc.
  [key: `SHARD_${string}`]: { fetch: (request: Request) => Promise<Response> } | string | undefined
  // Native executor sidecar (service binding)
  NATIVE_EXECUTOR?: { fetch: (request: Request) => Promise<Response> }
  NATIVE_EXECUTOR_AUTH_SECRET?: string
  // Signing secrets
  SLACK_SIGNING_SECRET?: string
  APPROVAL_WEBHOOK_SIGNING_SECRET?: string
  // Stripe billing
  STRIPE_SECRET_KEY?: string
  STRIPE_WEBHOOK_SECRET?: string
  STRIPE_PRICE_ID_PRO?: string
  STRIPE_PRICE_ID_PRO_ANNUAL?: string
  STRIPE_PRICE_ID_TEAM?: string
  STRIPE_PRICE_ID_TEAM_ANNUAL?: string
  STRIPE_PRICE_ID_SCALE?: string
  STRIPE_PRICE_ID_SCALE_ANNUAL?: string
  STRIPE_PRICE_ID_CONNECTION_OVERAGE?: string
  STRIPE_PRICE_ID_MCP_SERVER_OVERAGE?: string
  STRIPE_PRICE_ID_MEMBER_OVERAGE?: string
  STRIPE_PRICE_ID_SANDBOX_HOURS?: string
  BILLING_COUNT_PLAYGROUND?: string
  // Dashboard voice transcription
  VOICE_TRANSCRIPTION_PROVIDER?: string
  VOICE_TRANSCRIPTION_API_KEY?: string
  VOICE_TRANSCRIPTION_BASE_URL?: string
  VOICE_TRANSCRIPTION_MODEL?: string
  OPENROUTER_API_KEY?: string
  OPENAI_API_KEY?: string
  // Operational observability
  OTEL_ENABLED?: string
  OTEL_EXPORTER_OTLP_ENDPOINT?: string
  OTEL_EXPORTER_OTLP_HEADERS?: string
  OTEL_SERVICE_NAME?: string
  OTEL_SERVICE_VERSION?: string
  OTEL_ENVIRONMENT?: string
  OTEL_SAMPLE_RATE?: string
  OTEL_SLOW_REQUEST_MS?: string
  LOG_LEVEL?: string
}

function parseCfCsv(value: string | undefined): string[] | undefined {
  if (!value) return undefined
  const items = value.split(',').map(item => item.trim()).filter(Boolean)
  return items.length > 0 ? items : undefined
}

function parseCfNumber(value: string | undefined): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function parseCfPieceOAuthApps(bindings: CfBindings): Record<string, { clientId: string; clientSecret: string }> | undefined {
  const providerMap: Record<string, { idKey: keyof CfBindings; secretKey: keyof CfBindings; pieces: string[] }> = {
    // Google — 5 bucketed OAuth apps
    GOOGLE_WORKSPACE: { idKey: 'PIECE_OAUTH_GOOGLE_WORKSPACE_CLIENT_ID', secretKey: 'PIECE_OAUTH_GOOGLE_WORKSPACE_CLIENT_SECRET', pieces: ['gmail', 'google-calendar', 'google-contacts', 'google-tasks', 'google-meet', 'googlechat'] },
    GOOGLE_DRIVE: { idKey: 'PIECE_OAUTH_GOOGLE_DRIVE_CLIENT_ID', secretKey: 'PIECE_OAUTH_GOOGLE_DRIVE_CLIENT_SECRET', pieces: ['google-drive', 'google-docs', 'google-sheets', 'google-slides', 'google-forms'] },
    GOOGLE_CLOUD: { idKey: 'PIECE_OAUTH_GOOGLE_CLOUD_CLIENT_ID', secretKey: 'PIECE_OAUTH_GOOGLE_CLOUD_CLIENT_SECRET', pieces: ['gcloud-pubsub', 'google-cloud-storage'] },
    GOOGLE_MARKETING: { idKey: 'PIECE_OAUTH_GOOGLE_MARKETING_CLIENT_ID', secretKey: 'PIECE_OAUTH_GOOGLE_MARKETING_CLIENT_SECRET', pieces: ['google-analytics', 'google-search-console', 'youtube'] },
    GOOGLE_EDUCATION: { idKey: 'PIECE_OAUTH_GOOGLE_EDUCATION_CLIENT_ID', secretKey: 'PIECE_OAUTH_GOOGLE_EDUCATION_CLIENT_SECRET', pieces: ['google-classroom'] },
    // Microsoft — 2 platform-managed OAuth apps (Dynamics + PowerBI are customer-only)
    MICROSOFT_365: { idKey: 'PIECE_OAUTH_MICROSOFT_365_CLIENT_ID', secretKey: 'PIECE_OAUTH_MICROSOFT_365_CLIENT_SECRET', pieces: ['microsoft-outlook', 'microsoft-outlook-calendar', 'microsoft-excel-365', 'microsoft-onedrive', 'microsoft-sharepoint', 'microsoft-todo', 'microsoft-onenote'] },
    MICROSOFT_TEAMS: { idKey: 'PIECE_OAUTH_MICROSOFT_TEAMS_CLIENT_ID', secretKey: 'PIECE_OAUTH_MICROSOFT_TEAMS_CLIENT_SECRET', pieces: ['microsoft-teams', 'microsoft-365-planner'] },
    SLACK: { idKey: 'PIECE_OAUTH_SLACK_CLIENT_ID', secretKey: 'PIECE_OAUTH_SLACK_CLIENT_SECRET', pieces: ['slack'] },
    GITHUB: { idKey: 'PIECE_OAUTH_GITHUB_CLIENT_ID', secretKey: 'PIECE_OAUTH_GITHUB_CLIENT_SECRET', pieces: ['github'] },
    NOTION: { idKey: 'PIECE_OAUTH_NOTION_CLIENT_ID', secretKey: 'PIECE_OAUTH_NOTION_CLIENT_SECRET', pieces: ['notion'] },
    HUBSPOT: { idKey: 'PIECE_OAUTH_HUBSPOT_CLIENT_ID', secretKey: 'PIECE_OAUTH_HUBSPOT_CLIENT_SECRET', pieces: ['hubspot'] },
    SALESFORCE: { idKey: 'PIECE_OAUTH_SALESFORCE_CLIENT_ID', secretKey: 'PIECE_OAUTH_SALESFORCE_CLIENT_SECRET', pieces: ['salesforce'] },
    PIPEDRIVE: { idKey: 'PIECE_OAUTH_PIPEDRIVE_CLIENT_ID', secretKey: 'PIECE_OAUTH_PIPEDRIVE_CLIENT_SECRET', pieces: ['pipedrive'] },
    ZOHO: { idKey: 'PIECE_OAUTH_ZOHO_CLIENT_ID', secretKey: 'PIECE_OAUTH_ZOHO_CLIENT_SECRET', pieces: ['zoho-crm', 'zoho-books', 'zoho-campaigns', 'zoho-desk', 'zoho-invoice', 'zoho-mail'] },
    MAILCHIMP: { idKey: 'PIECE_OAUTH_MAILCHIMP_CLIENT_ID', secretKey: 'PIECE_OAUTH_MAILCHIMP_CLIENT_SECRET', pieces: ['mailchimp'] },
    QUICKBOOKS: { idKey: 'PIECE_OAUTH_QUICKBOOKS_CLIENT_ID', secretKey: 'PIECE_OAUTH_QUICKBOOKS_CLIENT_SECRET', pieces: ['quickbooks'] },
    XERO: { idKey: 'PIECE_OAUTH_XERO_CLIENT_ID', secretKey: 'PIECE_OAUTH_XERO_CLIENT_SECRET', pieces: ['xero'] },
    FACEBOOK_PAGES: { idKey: 'PIECE_OAUTH_FACEBOOK_PAGES_CLIENT_ID', secretKey: 'PIECE_OAUTH_FACEBOOK_PAGES_CLIENT_SECRET', pieces: ['facebook-pages'] },
    FACEBOOK_LEADS: { idKey: 'PIECE_OAUTH_FACEBOOK_LEADS_CLIENT_ID', secretKey: 'PIECE_OAUTH_FACEBOOK_LEADS_CLIENT_SECRET', pieces: ['facebook-leads'] },
    INSTAGRAM: { idKey: 'PIECE_OAUTH_INSTAGRAM_CLIENT_ID', secretKey: 'PIECE_OAUTH_INSTAGRAM_CLIENT_SECRET', pieces: ['instagram-business'] },
    WRIKE: { idKey: 'PIECE_OAUTH_WRIKE_CLIENT_ID', secretKey: 'PIECE_OAUTH_WRIKE_CLIENT_SECRET', pieces: ['wrike'] },
    TWITTER: { idKey: 'PIECE_OAUTH_TWITTER_CLIENT_ID', secretKey: 'PIECE_OAUTH_TWITTER_CLIENT_SECRET', pieces: ['twitter'] },
    REDDIT: { idKey: 'PIECE_OAUTH_REDDIT_CLIENT_ID', secretKey: 'PIECE_OAUTH_REDDIT_CLIENT_SECRET', pieces: ['reddit'] },
    PINTEREST: { idKey: 'PIECE_OAUTH_PINTEREST_CLIENT_ID', secretKey: 'PIECE_OAUTH_PINTEREST_CLIENT_SECRET', pieces: ['pinterest'] },
    HELPSCOUT: { idKey: 'PIECE_OAUTH_HELPSCOUT_CLIENT_ID', secretKey: 'PIECE_OAUTH_HELPSCOUT_CLIENT_SECRET', pieces: ['help-scout'] },
    ASANA: { idKey: 'PIECE_OAUTH_ASANA_CLIENT_ID', secretKey: 'PIECE_OAUTH_ASANA_CLIENT_SECRET', pieces: ['asana'] },
    CLICKUP: { idKey: 'PIECE_OAUTH_CLICKUP_CLIENT_ID', secretKey: 'PIECE_OAUTH_CLICKUP_CLIENT_SECRET', pieces: ['clickup'] },
    DROPBOX: { idKey: 'PIECE_OAUTH_DROPBOX_CLIENT_ID', secretKey: 'PIECE_OAUTH_DROPBOX_CLIENT_SECRET', pieces: ['dropbox'] },
    FIGMA: { idKey: 'PIECE_OAUTH_FIGMA_CLIENT_ID', secretKey: 'PIECE_OAUTH_FIGMA_CLIENT_SECRET', pieces: ['figma'] },
    FORMSTACK: { idKey: 'PIECE_OAUTH_FORMSTACK_CLIENT_ID', secretKey: 'PIECE_OAUTH_FORMSTACK_CLIENT_SECRET', pieces: ['formstack'] },
    INTERCOM: { idKey: 'PIECE_OAUTH_INTERCOM_CLIENT_ID', secretKey: 'PIECE_OAUTH_INTERCOM_CLIENT_SECRET', pieces: ['intercom'] },
    LINKEDIN: { idKey: 'PIECE_OAUTH_LINKEDIN_CLIENT_ID', secretKey: 'PIECE_OAUTH_LINKEDIN_CLIENT_SECRET', pieces: ['linkedin', 'linkedin-ads'] },
    SPOTIFY: { idKey: 'PIECE_OAUTH_SPOTIFY_CLIENT_ID', secretKey: 'PIECE_OAUTH_SPOTIFY_CLIENT_SECRET', pieces: ['spotify'] },
    TODOIST: { idKey: 'PIECE_OAUTH_TODOIST_CLIENT_ID', secretKey: 'PIECE_OAUTH_TODOIST_CLIENT_SECRET', pieces: ['todoist'] },
  }
  const apps: Record<string, { clientId: string; clientSecret: string }> = {}
  for (const { idKey, secretKey, pieces } of Object.values(providerMap)) {
    const clientId = bindings[idKey] as string | undefined
    const clientSecret = bindings[secretKey] as string | undefined
    if (clientId && clientSecret) {
      for (const piece of pieces) {
        apps[piece] = { clientId, clientSecret }
      }
    }
  }
  return Object.keys(apps).length > 0 ? apps : undefined
}

export function createCfRuntime(bindings: CfBindings, executionCtx?: ExecutionContext): Runtime {
  const db = createCfDb(bindings.HYPERDRIVE.connectionString)

  const config: RuntimeConfig = {
    encryptionKey: bindings.ENCRYPTION_KEY,
    publicUrl: bindings.PUBLIC_URL,
    betterAuthSecret: bindings.BETTER_AUTH_SECRET,
    betterAuthUrl: bindings.BETTER_AUTH_URL,
    dashboardUrl: bindings.DASHBOARD_URL,
    serviceKey: bindings.SERVICE_KEY,
    serviceKeys: parseCfCsv(bindings.SERVICE_KEYS),
    storageEndpoint: bindings.STORAGE_ENDPOINT,
    storageAccountId: bindings.STORAGE_ACCOUNT_ID,
    storageAccessKeyId: bindings.STORAGE_ACCESS_KEY_ID,
    storageSecretAccessKey: bindings.STORAGE_SECRET_ACCESS_KEY,
    storageBucketName: bindings.STORAGE_BUCKET_NAME,
    githubClientId: bindings.GITHUB_CLIENT_ID,
    githubClientSecret: bindings.GITHUB_CLIENT_SECRET,
    githubMarketplaceWebhookSecret: bindings.GITHUB_MARKETPLACE_WEBHOOK_SECRET,
    googleClientId: bindings.GOOGLE_CLIENT_ID,
    googleClientSecret: bindings.GOOGLE_CLIENT_SECRET,
    microsoftClientId: bindings.MICROSOFT_CLIENT_ID,
    microsoftClientSecret: bindings.MICROSOFT_CLIENT_SECRET,
    appleClientId: bindings.APPLE_CLIENT_ID,
    appleClientSecret: bindings.APPLE_CLIENT_SECRET,
    emailProvider: bindings.EMAIL ? cloudflareEmailProvider(bindings.EMAIL) : undefined,
    emailFrom: bindings.EMAIL_FROM,
    productEmailsEnabledAt: bindings.PRODUCT_EMAILS_ENABLED_AT,
    productEmailFrom: bindings.PRODUCT_EMAIL_FROM,
    productEmailReplyTo: bindings.PRODUCT_EMAIL_REPLY_TO,
    productEmailRecipientAllowlist: bindings.PRODUCT_EMAIL_RECIPIENT_ALLOWLIST?.split(',').map(v => v.trim().toLowerCase()).filter(Boolean),
    productAdminEmails: parseCfCsv(bindings.PRODUCT_ADMIN_EMAILS),
    reminderEmailProvider: bindings.REMINDER_RESEND_API_KEY ? resendEmailProvider(bindings.REMINDER_RESEND_API_KEY) : undefined,
    reminderEmailsEnabledAt: bindings.REMINDER_EMAILS_ENABLED_AT,
    reminderEmailFrom: bindings.REMINDER_EMAIL_FROM,
    reminderEmailPostalAddress: bindings.REMINDER_EMAIL_POSTAL_ADDRESS,
    reminderEmailRecipientAllowlist: bindings.REMINDER_EMAIL_RECIPIENT_ALLOWLIST?.split(',').map(value => value.trim().toLowerCase()).filter(Boolean),
    signingSecrets: {
      ...(bindings.SLACK_SIGNING_SECRET
        ? { SLACK_SIGNING_SECRET: bindings.SLACK_SIGNING_SECRET }
        : {}),
      ...(bindings.APPROVAL_WEBHOOK_SIGNING_SECRET
        ? { APPROVAL_WEBHOOK_SIGNING_SECRET: bindings.APPROVAL_WEBHOOK_SIGNING_SECRET }
        : {}),
    },
    pieceOAuthApps: parseCfPieceOAuthApps(bindings),
    sandboxWorkerUrl: bindings.SANDBOX_WORKER_URL,
    sandboxWorkerSecret: bindings.SANDBOX_WORKER_SECRET,
    sandboxCallbackUrl: bindings.SANDBOX_CALLBACK_URL,
    sandboxWorkerBinding: bindings.SANDBOX_WORKER && typeof bindings.SANDBOX_WORKER.fetch === 'function'
      ? bindings.SANDBOX_WORKER
      : undefined,
    mcpSandboxWorkerUrl: bindings.MCP_SANDBOX_WORKER_URL,
    mcpSandboxWorkerSecret: bindings.MCP_SANDBOX_WORKER_SECRET,
    mcpSandboxWorkerBinding: bindings.MCP_SANDBOX_WORKER && typeof bindings.MCP_SANDBOX_WORKER.fetch === 'function'
      ? bindings.MCP_SANDBOX_WORKER
      : undefined,
    mcpCodeSandboxPoolSize: parseCfNumber(bindings.MCP_CODE_SANDBOX_POOL_SIZE),
    browserSandboxWorkerUrl: bindings.BROWSER_SANDBOX_WORKER_URL,
    browserSandboxWorkerSecret: bindings.BROWSER_SANDBOX_WORKER_SECRET,
    browserSandboxWorkerBinding: bindings.BROWSER_SANDBOX_WORKER && typeof bindings.BROWSER_SANDBOX_WORKER.fetch === 'function'
      ? bindings.BROWSER_SANDBOX_WORKER
      : undefined,
    browserStealthSandboxWorkerUrl: bindings.BROWSER_STEALTH_SANDBOX_WORKER_URL,
    browserStealthSandboxWorkerSecret: bindings.BROWSER_STEALTH_SANDBOX_WORKER_SECRET,
    browserStealthSandboxWorkerBinding: bindings.BROWSER_STEALTH_SANDBOX_WORKER && typeof bindings.BROWSER_STEALTH_SANDBOX_WORKER.fetch === 'function'
      ? bindings.BROWSER_STEALTH_SANDBOX_WORKER
      : undefined,
    localBrowserExtensionInstallUrl: bindings.LOCAL_BROWSER_EXTENSION_INSTALL_URL,
    computerControlWorkerUrl: bindings.COMPUTER_CONTROL_WORKER_URL,
    computerControlWorkerSecret: bindings.COMPUTER_CONTROL_WORKER_SECRET,
    computerControlWorkerBinding: bindings.COMPUTER_CONTROL_WORKER && typeof bindings.COMPUTER_CONTROL_WORKER.fetch === 'function'
      ? bindings.COMPUTER_CONTROL_WORKER
      : undefined,
    shardAuthSecret: bindings.SHARD_AUTH_SECRET as string | undefined,
    stripeSecretKey: bindings.STRIPE_SECRET_KEY,
    stripeWebhookSecret: bindings.STRIPE_WEBHOOK_SECRET,
    stripePriceIdPro: bindings.STRIPE_PRICE_ID_PRO,
    stripePriceIdProAnnual: bindings.STRIPE_PRICE_ID_PRO_ANNUAL,
    stripePriceIdTeam: bindings.STRIPE_PRICE_ID_TEAM,
    stripePriceIdTeamAnnual: bindings.STRIPE_PRICE_ID_TEAM_ANNUAL,
    stripePriceIdScale: bindings.STRIPE_PRICE_ID_SCALE,
    stripePriceIdScaleAnnual: bindings.STRIPE_PRICE_ID_SCALE_ANNUAL,
    stripePriceIdConnectionOverage: bindings.STRIPE_PRICE_ID_CONNECTION_OVERAGE,
    stripePriceIdMcpServerOverage: bindings.STRIPE_PRICE_ID_MCP_SERVER_OVERAGE,
    stripePriceIdMemberOverage: bindings.STRIPE_PRICE_ID_MEMBER_OVERAGE,
    stripePriceIdSandboxHours: bindings.STRIPE_PRICE_ID_SANDBOX_HOURS,
    billingCountPlayground: bindings.BILLING_COUNT_PLAYGROUND === 'true',
    voiceTranscriptionProvider: bindings.VOICE_TRANSCRIPTION_PROVIDER,
    voiceTranscriptionApiKey: bindings.VOICE_TRANSCRIPTION_API_KEY || bindings.OPENROUTER_API_KEY || bindings.OPENAI_API_KEY,
    voiceTranscriptionBaseUrl: bindings.VOICE_TRANSCRIPTION_BASE_URL,
    voiceTranscriptionModel: bindings.VOICE_TRANSCRIPTION_MODEL,
    voiceTranscriptionAiBinding: bindings.AI,
    nativeExecutorAuthSecret: bindings.NATIVE_EXECUTOR_AUTH_SECRET,
    otelEnabled: bindings.OTEL_ENABLED === 'true',
    otelExporterOtlpEndpoint: bindings.OTEL_EXPORTER_OTLP_ENDPOINT,
    otelExporterOtlpHeaders: bindings.OTEL_EXPORTER_OTLP_HEADERS,
    otelServiceName: bindings.OTEL_SERVICE_NAME,
    otelServiceVersion: bindings.OTEL_SERVICE_VERSION,
    otelEnvironment: bindings.OTEL_ENVIRONMENT,
    otelSampleRate: bindings.OTEL_SAMPLE_RATE ? Number(bindings.OTEL_SAMPLE_RATE) : undefined,
    otelSlowRequestMs: bindings.OTEL_SLOW_REQUEST_MS ? Number(bindings.OTEL_SLOW_REQUEST_MS) : undefined,
    logLevel: bindings.LOG_LEVEL,
  }

  // Extract shard service bindings (SHARD_1, SHARD_2, etc.)
  const shardBindings: Record<string, { fetch: (request: Request) => Promise<Response> }> = {}
  for (const key of Object.keys(bindings)) {
    if (key.startsWith('SHARD_') && key !== 'SHARD_AUTH_SECRET') {
      const binding = (bindings as unknown as Record<string, unknown>)[key]
      if (binding && typeof (binding as any).fetch === 'function') {
        shardBindings[key] = binding as { fetch: (request: Request) => Promise<Response> }
      }
    }
  }
  if (Object.keys(shardBindings).length > 0) {
    config.shardBindings = shardBindings
  }
  if (bindings.NATIVE_EXECUTOR && typeof bindings.NATIVE_EXECUTOR.fetch === 'function') {
    config.nativeExecutorBinding = bindings.NATIVE_EXECUTOR
  }

  const queueBindings: CfQueueBindings = {
    WEBHOOK_QUEUE: bindings.WEBHOOK_QUEUE,
    POLLING_QUEUE: bindings.POLLING_QUEUE,
    LIFECYCLE_QUEUE: bindings.LIFECYCLE_QUEUE,
    RENEWAL_QUEUE: bindings.RENEWAL_QUEUE,
  }

  return {
    queue: createCfQueueProvider(queueBindings),
    cache: createCfCacheProvider(bindings.DEDUP_KV),
    rateLimiter: bindings.RATE_LIMIT_60 ? createCfRateLimitProvider(bindings) : undefined,
    storage: createCfStorageProvider(bindings.FILES_BUCKET),
    scheduler: createCfSchedulerProvider(),
    db,
    config,
    executionCtx,
  }
}
