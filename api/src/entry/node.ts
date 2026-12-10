import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import fs from 'node:fs'
import { app } from '../app'
import { createNodeRuntime, type NodeRuntimeConfig } from '@weavz/core/providers'
import { processProductEmails } from '../lib/product-emails'
import { startNodeWorkers } from '../node/workers/node-workers'
import type { Runtime } from '@weavz/core/providers'
import { createAuth, buildAuthConfig, type Auth } from '@weavz/core/auth'
import { seedPlatformOAuthApps } from '@weavz/core/connections'
import { buildPlanLimits } from '@weavz/core/billing'
import { registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { CUSTOM_EMBEDDED_INTEGRATIONS } from '@weavz/core/integrations/custom-embedded'
import { mysqlNodeAdapter } from '../lib/integrations/mysql-node-adapter'
import { postgresNodeAdapter } from '../lib/integrations/postgres-node-adapter'
import type { Variables } from '../routes/_helpers'
import { getPublicAuthProviders } from '../lib/auth-providers'
import { registerNodeDashboardFallbackRoutes, registerNodeDashboardIndexRoutes, seedNodeDashboardHtml } from '../lib/node-dashboard'

// Register ALL custom integrations for Node.js (no bundle size limits).
// On CF Workers, this is skipped — custom integrations are served by shard workers.
registerEmbeddedIntegrations(CUSTOM_EMBEDDED_INTEGRATIONS)
registerEmbeddedIntegrations({ mysql: mysqlNodeAdapter, postgres: postgresNodeAdapter })

function requiredEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

function parseCsvEnv(name: string): string[] | undefined {
  const value = process.env[name]
  if (!value) return undefined
  const items = value.split(',').map(item => item.trim()).filter(Boolean)
  return items.length > 0 ? items : undefined
}

function parseNumberEnv(name: string): number | undefined {
  const value = process.env[name]
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

// Parse platform OAuth apps from env: PIECE_OAUTH_{PROVIDER}_CLIENT_ID/SECRET
function parseIntegrationOAuthApps(): Record<string, { clientId: string; clientSecret: string }> | undefined {
  const providerToIntegrations: Record<string, string[]> = {
    // Google — 5 bucketed OAuth apps (GCP project: weavz-488621)
    GOOGLE_WORKSPACE: ['gmail', 'google-calendar', 'google-contacts', 'google-tasks', 'google-meet', 'googlechat'],
    GOOGLE_DRIVE: ['google-drive', 'google-docs', 'google-sheets', 'google-slides', 'google-forms'],
    GOOGLE_CLOUD: ['gcloud-pubsub', 'google-cloud-storage'],
    GOOGLE_MARKETING: ['google-analytics', 'google-search-console', 'youtube'],
    GOOGLE_EDUCATION: ['google-classroom'],
    // Microsoft — 2 platform-managed OAuth apps (Dynamics + PowerBI are customer-only)
    MICROSOFT_365: ['microsoft-outlook', 'microsoft-outlook-calendar', 'microsoft-excel-365', 'microsoft-onedrive', 'microsoft-sharepoint', 'microsoft-todo', 'microsoft-onenote'],
    MICROSOFT_TEAMS: ['microsoft-teams', 'microsoft-365-planner'],
    SLACK: ['slack'],
    GITHUB: ['github'],
    NOTION: ['notion'],
    HUBSPOT: ['hubspot'],
    SALESFORCE: ['salesforce'],
    PIPEDRIVE: ['pipedrive'],
    ZOHO: ['zoho-crm', 'zoho-books', 'zoho-campaigns', 'zoho-desk', 'zoho-invoice', 'zoho-mail'],
    MAILCHIMP: ['mailchimp'],
    QUICKBOOKS: ['quickbooks'],
    XERO: ['xero'],
    FACEBOOK_PAGES: ['facebook-pages'],
    FACEBOOK_LEADS: ['facebook-leads'],
    INSTAGRAM: ['instagram-business'],
    WRIKE: ['wrike'],
    TWITTER: ['twitter'],
    REDDIT: ['reddit'],
    PINTEREST: ['pinterest'],
    HELPSCOUT: ['help-scout'],
    ASANA: ['asana'],
    CLICKUP: ['clickup'],
    DROPBOX: ['dropbox'],
    FIGMA: ['figma'],
    FORMSTACK: ['formstack'],
    INTERCOM: ['intercom'],
    LINKEDIN: ['linkedin', 'linkedin-ads'],
    SPOTIFY: ['spotify'],
    TODOIST: ['todoist'],
  }
  const apps: Record<string, { clientId: string; clientSecret: string }> = {}
  for (const [provider, integrations] of Object.entries(providerToIntegrations)) {
    const clientId = process.env[`PIECE_OAUTH_${provider}_CLIENT_ID`]
    const clientSecret = process.env[`PIECE_OAUTH_${provider}_CLIENT_SECRET`]
    if (clientId && clientSecret) {
      for (const integration of integrations) {
        apps[integration] = { clientId, clientSecret }
      }
    }
  }
  return Object.keys(apps).length > 0 ? apps : undefined
}

const nodeConfig: NodeRuntimeConfig = {
  databaseUrl: requiredEnv('DATABASE_URL'),
  redisUrl: requiredEnv('REDIS_URL'),
  encryptionKey: requiredEnv('ENCRYPTION_KEY'),
  publicUrl: requiredEnv('PUBLIC_URL'),

  storageEndpoint: requiredEnv('STORAGE_ENDPOINT'),
  storageAccessKeyId: requiredEnv('STORAGE_ACCESS_KEY_ID'),
  storageSecretAccessKey: requiredEnv('STORAGE_SECRET_ACCESS_KEY'),
  storageBucketName: process.env.STORAGE_BUCKET_NAME || 'weavz-files',
  storageRegion: process.env.STORAGE_REGION,
  storageAccountId: process.env.STORAGE_ACCOUNT_ID,

  signingSecrets: {
    ...(process.env.SLACK_SIGNING_SECRET
      ? { SLACK_SIGNING_SECRET: process.env.SLACK_SIGNING_SECRET }
      : {}),
    ...(process.env.APPROVAL_WEBHOOK_SIGNING_SECRET
      ? { APPROVAL_WEBHOOK_SIGNING_SECRET: process.env.APPROVAL_WEBHOOK_SIGNING_SECRET }
      : {}),
  },

  serviceKey: process.env.SERVICE_KEY,
  serviceKeys: parseCsvEnv('SERVICE_KEYS'),

  // BetterAuth (optional — if not set, session auth is disabled)
  betterAuthSecret: process.env.BETTER_AUTH_SECRET || '',
  betterAuthUrl: process.env.BETTER_AUTH_URL || '',
  dashboardUrl: process.env.DASHBOARD_URL,
  cloudflareEmailAccountId: process.env.CLOUDFLARE_EMAIL_ACCOUNT_ID,
  cloudflareEmailApiToken: process.env.CLOUDFLARE_EMAIL_API_TOKEN,
  emailFrom: process.env.EMAIL_FROM,
  productEmailsEnabledAt: process.env.PRODUCT_EMAILS_ENABLED_AT,
  reminderResendApiKey: process.env.REMINDER_RESEND_API_KEY,
  reminderEmailsEnabledAt: process.env.REMINDER_EMAILS_ENABLED_AT,
  reminderEmailFrom: process.env.REMINDER_EMAIL_FROM,
  reminderEmailPostalAddress: process.env.REMINDER_EMAIL_POSTAL_ADDRESS,
  reminderEmailRecipientAllowlist: process.env.REMINDER_EMAIL_RECIPIENT_ALLOWLIST?.split(','),
  productEmailFrom: process.env.PRODUCT_EMAIL_FROM,
  productEmailReplyTo: process.env.PRODUCT_EMAIL_REPLY_TO,
  productAdminEmails: parseCsvEnv('PRODUCT_ADMIN_EMAILS'),

  githubClientId: process.env.GITHUB_CLIENT_ID,
  githubClientSecret: process.env.GITHUB_CLIENT_SECRET,
  githubMarketplaceWebhookSecret: process.env.GITHUB_MARKETPLACE_WEBHOOK_SECRET,
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,
  microsoftClientId: process.env.MICROSOFT_CLIENT_ID,
  microsoftClientSecret: process.env.MICROSOFT_CLIENT_SECRET,
  appleClientId: process.env.APPLE_CLIENT_ID,
  appleClientSecret: process.env.APPLE_CLIENT_SECRET,

  // Platform OAuth apps (seeded for all orgs)
  pieceOAuthApps: parseIntegrationOAuthApps(),

  // Sandbox worker (for Advanced Code piece)
  sandboxWorkerUrl: process.env.SANDBOX_WORKER_URL,
  sandboxWorkerSecret: process.env.SANDBOX_WORKER_SECRET,
  sandboxCallbackUrl: process.env.SANDBOX_CALLBACK_URL,
  mcpSandboxWorkerUrl: process.env.MCP_SANDBOX_WORKER_URL,
  mcpSandboxWorkerSecret: process.env.MCP_SANDBOX_WORKER_SECRET,
  mcpCodeSandboxPoolSize: parseNumberEnv('MCP_CODE_SANDBOX_POOL_SIZE'),
  browserSandboxWorkerUrl: process.env.BROWSER_SANDBOX_WORKER_URL,
  browserSandboxWorkerSecret: process.env.BROWSER_SANDBOX_WORKER_SECRET,
  browserStealthSandboxWorkerUrl: process.env.BROWSER_STEALTH_SANDBOX_WORKER_URL,
  browserStealthSandboxWorkerSecret: process.env.BROWSER_STEALTH_SANDBOX_WORKER_SECRET,
  localBrowserExtensionInstallUrl: process.env.LOCAL_BROWSER_EXTENSION_INSTALL_URL,
  computerControlWorkerUrl: process.env.COMPUTER_CONTROL_WORKER_URL,
  computerControlWorkerSecret: process.env.COMPUTER_CONTROL_WORKER_SECRET,

  // Stripe billing
  stripeSecretKey: process.env.STRIPE_SECRET_KEY,
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  stripePriceIdPro: process.env.STRIPE_PRICE_ID_PRO,
  stripePriceIdProAnnual: process.env.STRIPE_PRICE_ID_PRO_ANNUAL,
  stripePriceIdTeam: process.env.STRIPE_PRICE_ID_TEAM,
  stripePriceIdTeamAnnual: process.env.STRIPE_PRICE_ID_TEAM_ANNUAL,
  stripePriceIdScale: process.env.STRIPE_PRICE_ID_SCALE,
  stripePriceIdScaleAnnual: process.env.STRIPE_PRICE_ID_SCALE_ANNUAL,
  stripePriceIdConnectionOverage: process.env.STRIPE_PRICE_ID_CONNECTION_OVERAGE,
  stripePriceIdMcpServerOverage: process.env.STRIPE_PRICE_ID_MCP_SERVER_OVERAGE,
  stripePriceIdMemberOverage: process.env.STRIPE_PRICE_ID_MEMBER_OVERAGE,
  stripePriceIdSandboxHours: process.env.STRIPE_PRICE_ID_SANDBOX_HOURS,
  billingCountPlayground: process.env.BILLING_COUNT_PLAYGROUND === 'true',

  // Dashboard voice transcription. Defaults are resolved at request time so
  // self-hosted deployments can choose OpenRouter, OpenAI, or an internal proxy.
  voiceTranscriptionProvider: process.env.VOICE_TRANSCRIPTION_PROVIDER,
  voiceTranscriptionApiKey: process.env.VOICE_TRANSCRIPTION_API_KEY || process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY,
  voiceTranscriptionBaseUrl: process.env.VOICE_TRANSCRIPTION_BASE_URL,
  voiceTranscriptionModel: process.env.VOICE_TRANSCRIPTION_MODEL,

  // Operational observability
  otelEnabled: process.env.OTEL_ENABLED === 'true',
  otelExporterOtlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
  otelExporterOtlpHeaders: process.env.OTEL_EXPORTER_OTLP_HEADERS,
  otelServiceName: process.env.OTEL_SERVICE_NAME,
  otelServiceVersion: process.env.OTEL_SERVICE_VERSION,
  otelEnvironment: process.env.OTEL_ENVIRONMENT,
  otelSampleRate: parseNumberEnv('OTEL_SAMPLE_RATE'),
  otelSlowRequestMs: parseNumberEnv('OTEL_SLOW_REQUEST_MS'),
  logLevel: process.env.LOG_LEVEL,
}

const { runtime: coreRuntime, redis, close: closeQueues } = createNodeRuntime(nodeConfig)
// Cast core Runtime to api-local Runtime (structurally identical, different schema type paths)
const runtime = coreRuntime as unknown as Runtime

// ── Initialize plan limits (apply env overrides) ────────────────────
buildPlanLimits(process.env as Record<string, string | undefined>)

// ── Create BetterAuth instance (if configured) ──────────────────────
const authConfig = buildAuthConfig(runtime.config, runtime.cache)
// Cast db back to core type for BetterAuth (dual drizzle-orm instances in monorepo)
const auth: Auth | undefined = authConfig ? createAuth(coreRuntime.db, authConfig) : undefined
if (auth) console.log('[Auth] BetterAuth enabled')
else console.log('[Auth] BetterAuth not configured (set BETTER_AUTH_SECRET to enable)')

// ── Register Advanced Code piece (if sandbox worker configured) ──
if (runtime.config.sandboxWorkerUrl) {
  import('@weavz/core/integrations').then(({ registerAdvancedCodePiece }) =>
    registerAdvancedCodePiece().then(() =>
      console.log('[Integrations] Advanced Code piece registered (sandbox worker configured)')
    )
  )
}

// ── Seed platform OAuth apps (if configured) ──
if (runtime.config.pieceOAuthApps) {
  seedPlatformOAuthApps(coreRuntime.db, runtime.config.encryptionKey, runtime.config.pieceOAuthApps)
    .then(() => console.log('[OAuth Seed] Platform OAuth apps seeded'))
    .catch(err => console.error('[OAuth Seed] Failed:', err))
}

// ── Wrap app with runtime + auth middleware (must be BEFORE routes) ──
const nodeApp = new Hono<{ Variables: Variables }>()

nodeApp.use('*', async (c, next) => {
  c.set('runtime', runtime)
  if (auth) c.set('auth', auth)
  await next()
})

// A same-origin self-hosted dashboard can seed its public auth-provider
// availability synchronously. Cross-origin/legacy HTML remains unchanged.
const dashboardRoot = './public'
const dashboardIndexPath = `${dashboardRoot}/index.html`
const dashboardIndexTemplate = fs.existsSync(dashboardIndexPath)
  ? fs.readFileSync(dashboardIndexPath, 'utf8')
  : null
const publicAuthProviders = getPublicAuthProviders(runtime.config)
const renderDashboardIndex = () => seedNodeDashboardHtml(
  dashboardIndexTemplate!,
  publicAuthProviders,
  Date.now(),
)

if (dashboardIndexTemplate !== null) {
  registerNodeDashboardIndexRoutes(nodeApp, renderDashboardIndex)
}

nodeApp.route('/', app)

// Keep API misses as API responses. In Docker, the dashboard SPA fallback is
// mounted below; without this guard unknown API paths return index.html.
nodeApp.all('/api/*', (c) => c.json({ error: 'Not found', code: 'NOT_FOUND' }, 404))

// ── Serve static dashboard files (Docker: dashboard build output in ./public) ──
if (dashboardIndexTemplate !== null) {
  registerNodeDashboardFallbackRoutes(nodeApp, dashboardRoot, renderDashboardIndex)
  // SPA fallback — non-API routes serve index.html
  console.log('[Static] Serving dashboard from ./public')
}

// ── Start BullMQ workers ──────────────────────────────────────────────
const workers = startNodeWorkers(runtime, redis)
let emailSweep: Promise<unknown> | undefined
const emailTimer = setInterval(() => {
  if (!emailSweep) emailSweep = processProductEmails(runtime)
    .catch(() => console.error('[ProductEmail] sweep failed'))
    .finally(() => { emailSweep = undefined })
}, 60_000)
emailTimer.unref()

// ── Start HTTP server ─────────────────────────────────────────────────
const port = parseInt(process.env.PORT || '3000', 10)
serve({ fetch: nodeApp.fetch, port }, (info) => {
  console.log(`[Server] Listening on http://localhost:${info.port}`)
})

// ── Graceful shutdown ─────────────────────────────────────────────────
async function shutdown() {
  clearInterval(emailTimer)
  await emailSweep
  console.log('[Shutdown] Closing workers...')
  await Promise.all(workers.map((w) => w.close()))
  console.log('[Shutdown] Closing BullMQ queue pool...')
  await closeQueues()
  console.log('[Shutdown] Closing Redis...')
  redis.disconnect()
  console.log('[Shutdown] Done')
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
