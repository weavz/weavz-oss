import { Hono } from 'hono'
import { createCfRuntime, type CfBindings } from '@weavz/core/providers/cloudflare'
import { createAuth, buildAuthConfig } from '@weavz/core/auth'
import { buildPlanLimits } from '@weavz/core/billing'
import { seedPlatformOAuthApps } from '@weavz/core/connections'
import { registerAdvancedCodePiece, registerEmbeddedIntegrationLoaders } from '@weavz/core/integrations'
import { CUSTOM_EMBEDDED_INTEGRATION_LOADERS } from '@weavz/core/integrations/custom-loaders'
import { app } from '@weavz/api/app'
import { handleQueueBatch } from '@weavz/api/queue-handler'
import { handleScheduled } from '@weavz/api/scheduled-handler'
import type { Variables } from '@weavz/api/helpers'

// Register lazy custom integration loaders so custom implementations stay local
// to the execution worker without importing every custom module during startup.
registerEmbeddedIntegrationLoaders(CUSTOM_EMBEDDED_INTEGRATION_LOADERS)

let planLimitsInitialized = false
let advancedCodeRegistrationPromise: Promise<void> | null = null
let advancedCodeRegistered = false
let platformOAuthSeedPromise: Promise<void> | null = null
let platformOAuthSeeded = false

function initializeWorkerRuntime(runtime: ReturnType<typeof createCfRuntime>, env: CfBindings, ctx: ExecutionContext) {
  if (!planLimitsInitialized) {
    planLimitsInitialized = true
    buildPlanLimits(env as unknown as Record<string, string | undefined>)
  }

  if (
    !advancedCodeRegistered
    && !advancedCodeRegistrationPromise
    && (runtime.config.sandboxWorkerBinding || runtime.config.sandboxWorkerUrl)
    && runtime.config.sandboxWorkerSecret
  ) {
    advancedCodeRegistrationPromise = registerAdvancedCodePiece()
      .then(() => {
        advancedCodeRegistered = true
        console.log('[CF Execution] Advanced Code piece registered')
      })
      .catch(err => {
        console.error('[CF Execution] Advanced Code failed:', err)
        throw err
      })
      .finally(() => {
        advancedCodeRegistrationPromise = null
      })
  }
  if (advancedCodeRegistrationPromise) {
    ctx.waitUntil(advancedCodeRegistrationPromise.catch(() => {}))
  }

  if (runtime.config.pieceOAuthApps && !platformOAuthSeeded && !platformOAuthSeedPromise) {
    platformOAuthSeedPromise = seedPlatformOAuthApps(runtime.db, runtime.config.encryptionKey, runtime.config.pieceOAuthApps)
      .then(() => {
        platformOAuthSeeded = true
        console.log('[CF Execution] OAuth apps seeded')
      })
      .catch(err => {
        console.error('[CF Execution] OAuth seed failed:', err)
        throw err
      })
      .finally(() => {
        platformOAuthSeedPromise = null
      })
  }
  if (platformOAuthSeedPromise) {
    ctx.waitUntil(platformOAuthSeedPromise.catch(() => {}))
  }
}

const cfApp = new Hono<{ Bindings: CfBindings; Variables: Variables }>()

cfApp.use('*', async (c, next) => {
  // Cast core Runtime to api-local Runtime (structurally identical, different schema type paths)
  const runtime = createCfRuntime(c.env, c.executionCtx) as any
  c.set('runtime', runtime)
  initializeWorkerRuntime(runtime, c.env, c.executionCtx)

  // BetterAuth needs fresh DB adapter per Hyperdrive connection
  // (Hyperdrive returns different connection strings per request for pooling)
  const authConfig = buildAuthConfig(runtime.config, runtime.cache)
  if (authConfig) {
    c.set('auth', createAuth(runtime.db, authConfig) as any)
  }

  return next()
})

cfApp.route('/', app)

export default {
  fetch: cfApp.fetch,

  async queue(batch: MessageBatch, env: CfBindings, ctx: ExecutionContext) {
    const runtime = createCfRuntime(env, ctx)
    initializeWorkerRuntime(runtime, env, ctx)
    await handleQueueBatch(batch, runtime)
  },

  async scheduled(event: ScheduledEvent, env: CfBindings, ctx: ExecutionContext) {
    const runtime = createCfRuntime(env, ctx)
    initializeWorkerRuntime(runtime, env, ctx)
    await handleScheduled(event, runtime)
  },
}
