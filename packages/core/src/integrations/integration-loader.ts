// ============================================================================
// Integration Worker — Lazy Loading Pattern (from Phase 1)
// ============================================================================
// This worker serves integration metadata and lazy-loads integration code
// on-demand via dynamic imports. Supports 1,000+ integrations with <12 MB bundle.

import type { Piece, PieceAuthProperty } from '@activepieces/pieces-framework'
import type { WeavzIntegrationCategory } from './types'
import { authMethodKeyForAuthType } from '../types/connection'
import INTEGRATION_REGISTRY from './integration-registry.json'
import { isRetiredIntegration } from './catalog-lifecycle'

// Lazy-loaded modules (loaded on first use to reduce startup bundle size).
// On CF Workers the metadata cache is 5.7 MB — deferring it cuts startup
// CPU and memory significantly.
let _metadataCache: Record<string, IntegrationMetadata> | null = null

async function loadMetadataCache(): Promise<Record<string, IntegrationMetadata>> {
  if (!_metadataCache) {
    try {
      const mod = await import('./integration-metadata-cache.json')
      _metadataCache = (mod as any).default as Record<string, IntegrationMetadata>
    } catch {
      _metadataCache = {}
    }
  }
  return _metadataCache
}

// Import core platform integrations (always embedded, available on both Node.js and CF Workers)
import { code } from './code'
import { storage } from './storage'
import { kvStore } from './kv-store'
import { aiToolkit } from './ai-toolkit'
import { dataTransformer } from './data-transformer'
import { datetime } from './datetime'
import { hashEncode } from './hash-encode'
import { agentBrowser } from './agent-browser'
import { agentBrowserAi } from './agent-browser-ai'
import { agentBrowserStealth } from './agent-browser-stealth'
import { agentBrowserStealthAi } from './agent-browser-stealth-ai'
import { agentLocalBrowserControl } from './agent-local-browser-control'
import { localComputerControl } from './local-computer-control'
import { localComputerControlAgent } from './local-computer-control-agent'
import { weavzDynamicDashboard } from './weavz-dynamic-dashboard'
// Static imports for lightweight critical integrations (always loaded at startup)
import { http } from '@activepieces/piece-http'
import { slack } from './slack'

// Core embedded integrations are always available regardless of runtime.
// Custom integrations can be registered either as eager pieces (Node.js) or
// lazy loaders (CF Workers) so Worker startup does not initialize every piece.
type WeavzPieceAuth = PieceAuthProperty | PieceAuthProperty[] | undefined
type EmbeddedIntegrationLoader = () => Promise<Piece>

const EMBEDDED_INTEGRATIONS: Record<string, Piece<WeavzPieceAuth>> = {
  code,
  storage,
  'kv-store': kvStore,
  'ai-toolkit': aiToolkit,
  'data-transformer': dataTransformer,
  datetime,
  'hash-encode': hashEncode,
  'agent-browser': agentBrowser,
  'agent-browser-ai': agentBrowserAi,
  'agent-browser-stealth': agentBrowserStealth,
  'agent-browser-stealth-ai': agentBrowserStealthAi,
  'agent-local-browser-control': agentLocalBrowserControl,
  'local-computer-control': localComputerControl,
  'local-computer-control-agent': localComputerControlAgent,
  // Transitional runtime aliases for workspace rows created before the slug rename.
  // They are intentionally omitted from the generated public registry.
  'agent-local-computer-control': localComputerControl,
  'agent-local-computer-ai': localComputerControlAgent,
  'weavz-dynamic-dashboard': weavzDynamicDashboard,
  http: http as unknown as Piece<PieceAuthProperty | undefined>,
  slack: slack as unknown as Piece<PieceAuthProperty | undefined>,
}

const LEGACY_EMBEDDED_INTEGRATION_ALIASES = new Set([
  'agent-local-computer-control',
  'agent-local-computer-ai',
])

const EMBEDDED_INTEGRATION_LOADERS: Record<string, EmbeddedIntegrationLoader> = {}

// ============================================================================
// TYPES (from api/src/lib/engine/integration-loader.ts)
// ============================================================================

export interface SerializedIntegrationProperty {
  type: string
  displayName: string
  description?: string
  required: boolean
  defaultValue?: unknown
  refreshers?: string[]
  refreshOnSearch?: boolean
  options?: {
    disabled?: boolean
    placeholder?: string
    options: Array<{ label: string; value: unknown }>
  }
  properties?: Record<string, SerializedIntegrationProperty>
}

export interface IntegrationMetadata {
  name: string
  displayName: string
  description: string
  logoUrl: string
  version: string
  categories: WeavzIntegrationCategory[]
  auth?: IntegrationAuthConfig
  authOptions: IntegrationAuthOption[]
  actions: Record<string, IntegrationActionMetadata>
  triggers: Record<string, IntegrationTriggerMetadata>
  minimumSupportedRelease?: string
  maximumSupportedRelease?: string
  hasEvents: boolean
}

export interface IntegrationAuthConfig {
  type: string
  displayName: string
  description?: string
  required: boolean
  props?: Record<string, SerializedIntegrationProperty>
  username?: { displayName: string; description?: string }
  password?: { displayName: string; description?: string }
  oauth2?: {
    authUrl: string
    tokenUrl: string
    scope: string[]
    pkce?: boolean
    pkceMethod?: 'S256' | 'plain'
    authorizationMethod?: string
    grantType?: string
    extra?: Record<string, string>
  }
}

export interface IntegrationAuthOption extends IntegrationAuthConfig {
  key: string
}

export interface IntegrationActionMetadata {
  name: string
  displayName: string
  description: string
  props: Record<string, SerializedIntegrationProperty>
  requireAuth: boolean
  outputSchema?: unknown
  sampleData?: unknown
}

export interface IntegrationTriggerMetadata {
  name: string
  displayName: string
  description: string
  type: string
  props: Record<string, SerializedIntegrationProperty>
  requireAuth: boolean
  sampleData?: unknown
  renewConfiguration?: { cronExpression: string }
}

// ============================================================================
// INTEGRATION CACHE
// ============================================================================

const loadedIntegrations = new Map<string, Piece>()
const metadataCache = new Map<string, IntegrationMetadata>()

/**
 * Register the Advanced Code piece at runtime (only when sandbox worker is configured).
 * Called from entry points after verifying a sandbox worker URL or binding is set.
 */
export async function registerAdvancedCodePiece(): Promise<void> {
  const { advancedCode } = await import('./advanced-code')
  EMBEDDED_INTEGRATIONS['advanced-code'] = advancedCode as Piece<WeavzPieceAuth>
}

/** Backward-compatible no-op: Agent Browser pieces are core embedded integrations. */
export async function registerAgentBrowserPiece(): Promise<void> {
  EMBEDDED_INTEGRATIONS['agent-browser'] = agentBrowser as Piece<WeavzPieceAuth>
  EMBEDDED_INTEGRATIONS['agent-browser-ai'] = agentBrowserAi as Piece<WeavzPieceAuth>
  EMBEDDED_INTEGRATIONS['agent-browser-stealth'] = agentBrowserStealth as Piece<WeavzPieceAuth>
  EMBEDDED_INTEGRATIONS['agent-browser-stealth-ai'] = agentBrowserStealthAi as Piece<WeavzPieceAuth>
  EMBEDDED_INTEGRATIONS['agent-local-browser-control'] = agentLocalBrowserControl as Piece<WeavzPieceAuth>
  EMBEDDED_INTEGRATIONS['local-computer-control'] = localComputerControl as Piece<WeavzPieceAuth>
  EMBEDDED_INTEGRATIONS['local-computer-control-agent'] = localComputerControlAgent as Piece<WeavzPieceAuth>
  EMBEDDED_INTEGRATIONS['agent-local-computer-control'] = localComputerControl as Piece<WeavzPieceAuth>
  EMBEDDED_INTEGRATIONS['agent-local-computer-ai'] = localComputerControlAgent as Piece<WeavzPieceAuth>
}

/**
 * Register additional embedded integrations at runtime.
 * Called by entry points to add custom integrations to the embedded set.
 *
 * - Node.js (api/src/entry/node.ts): registers ALL custom integrations
 *   from custom-embedded.ts so they're available without dynamic import.
 * - CF Workers (workers/execution/): registers ALL custom integrations
 *   (pure TypeScript, no npm deps — safe to bundle). Shard workers handle npm packages.
 */
export function registerEmbeddedIntegrations(integrations: Record<string, any>): void {
  for (const [name, piece] of Object.entries(integrations)) {
    EMBEDDED_INTEGRATIONS[name] = piece as Piece<WeavzPieceAuth>
    delete EMBEDDED_INTEGRATION_LOADERS[name]
  }
}

/**
 * Register embedded integration loaders at runtime.
 * Cloudflare Workers use this to keep custom integrations locally executable
 * without importing every custom module during script startup validation.
 */
export function registerEmbeddedIntegrationLoaders(loaders: Record<string, () => Promise<any>>): void {
  for (const [name, loader] of Object.entries(loaders)) {
    EMBEDDED_INTEGRATION_LOADERS[name] = async () => loader() as Promise<Piece>
    loadedIntegrations.delete(name)
    metadataCache.delete(name)
  }
}

/**
 * Clear all integration caches (for testing)
 */
export function clearIntegrationCache(): void {
  loadedIntegrations.clear()
  metadataCache.clear()
  _metadataCache = null
}

// ============================================================================
// DYNAMIC LOADING
// ============================================================================

/**
 * Load an integration — returns the Piece if it's registered as embedded,
 * otherwise returns null (caller should fall back to shard routing or metadata cache).
 *
 * On Node.js, ALL integrations are registered as embedded via registerEmbeddedIntegrations()
 * at startup, so this always returns a Piece.
 *
 * On CF Workers, core integrations are embedded eagerly and custom integrations
 * are registered as lazy loaders. Non-embedded integrations return null, so
 * callers fall back to:
 *   - Shard workers for execution/property resolution
 *   - Metadata cache for integration listing
 */
async function loadIntegrationDynamic(integrationName: string): Promise<Piece | null> {
  // Check cache first
  if (loadedIntegrations.has(integrationName)) {
    return loadedIntegrations.get(integrationName)!
  }

  // Return embedded integrations registered eagerly by Node.js or statically
  // defined for both runtimes.
  if (integrationName in EMBEDDED_INTEGRATIONS) {
    const piece = EMBEDDED_INTEGRATIONS[integrationName] as Piece
    loadedIntegrations.set(integrationName, piece)
    return piece
  }

  const loader = EMBEDDED_INTEGRATION_LOADERS[integrationName]
  if (loader) {
    const piece = await loader()
    EMBEDDED_INTEGRATIONS[integrationName] = piece as Piece<WeavzPieceAuth>
    loadedIntegrations.set(integrationName, piece)
    return piece
  }

  // On Node.js, try dynamic import of npm packages (installed in api/package.json).
  // On CF Workers, skip — npm packages are served by shard workers via service bindings.
  const processLike = (globalThis as unknown as { process?: { versions?: { node?: string } } }).process
  if (processLike?.versions?.node) {
    const registryEntry = (INTEGRATION_REGISTRY as Record<string, { packageName?: string; exportName?: string }>)[integrationName]
    if (registryEntry?.packageName?.startsWith('@activepieces/')) {
      try {
        const mod = await import(/* @vite-ignore */ registryEntry.packageName)
        const piece = (mod[registryEntry.exportName!] || mod.default) as Piece
        loadedIntegrations.set(integrationName, piece)
        return piece
      } catch {
        // Package not installed or failed to load — fall through
      }
    }
  }

  // Integration not available locally — return null.
  // CF Workers callers fall back to shard routing (execution/properties) or metadata cache (listing).
  return null
}

// ============================================================================
// SERIALIZATION
// ============================================================================

export function serializeProperty(propRaw: unknown): SerializedIntegrationProperty {
  const prop = propRaw as Record<string, unknown>
  const type = (prop.type as string) || 'SHORT_TEXT'

  const serialized: SerializedIntegrationProperty = {
    type,
    displayName: (prop.displayName as string) || '',
    description: prop.description as string | undefined,
    required: prop.required === true,
    defaultValue: prop.defaultValue,
  }

  // Refreshers
  if (prop.refreshers && Array.isArray(prop.refreshers) && (prop.refreshers as string[]).length > 0) {
    serialized.refreshers = prop.refreshers as string[]
  }

  if (prop.refreshOnSearch === true) {
    serialized.refreshOnSearch = true
  }

  // Static options
  if (type === 'STATIC_DROPDOWN' || type === 'STATIC_MULTI_SELECT_DROPDOWN') {
    const opts = prop.options as { disabled?: boolean; placeholder?: string; options?: Array<{ label: string; value: unknown }> } | undefined
    if (opts && Array.isArray(opts.options)) {
      serialized.options = {
        disabled: opts.disabled,
        placeholder: opts.placeholder,
        options: opts.options.map(o => ({ label: o.label, value: o.value })),
      }
    }
  }

  // Sub-properties
  if (prop.properties && typeof prop.properties === 'object') {
    const subProps: Record<string, SerializedIntegrationProperty> = {}
    for (const [subKey, subProp] of Object.entries(prop.properties as Record<string, unknown>)) {
      subProps[subKey] = serializeProperty(subProp)
    }
    if (Object.keys(subProps).length > 0) {
      serialized.properties = subProps
    }
  }

  return serialized
}

function serializeProps(propsRaw: Record<string, unknown>): Record<string, SerializedIntegrationProperty> {
  const result: Record<string, SerializedIntegrationProperty> = {}
  for (const [name, prop] of Object.entries(propsRaw)) {
    result[name] = serializeProperty(prop)
  }
  return result
}

function authInputs(authRaw: unknown): Record<string, unknown>[] {
  if (!authRaw) return []
  return (Array.isArray(authRaw) ? authRaw : [authRaw])
    .filter((auth): auth is Record<string, unknown> => !!auth && typeof auth === 'object' && !Array.isArray(auth))
}

function serializeAuthOptions(authRaw: unknown): IntegrationAuthOption[] {
  const usedKeys = new Map<string, number>()
  return authInputs(authRaw).map((authProp) => {
    const type = (authProp.type as string) || 'NONE'
    const baseKey = authMethodKeyForAuthType(type)
    const count = usedKeys.get(baseKey) || 0
    usedKeys.set(baseKey, count + 1)
    const key = count === 0 ? baseKey : `${baseKey}_${count + 1}`

    const auth: IntegrationAuthOption = {
      key,
      type,
      displayName: (authProp.displayName as string) || key,
      description: authProp.description as string | undefined,
      required: authProp.required !== false,
    }

    if (authProp.props && typeof authProp.props === 'object') {
      auth.props = serializeProps(authProp.props as Record<string, unknown>)
    }

    if (auth.type === 'BASIC_AUTH') {
      const username = authProp.username as { displayName?: string; description?: string } | undefined
      const password = authProp.password as { displayName?: string; description?: string } | undefined
      if (username) auth.username = { displayName: username.displayName || 'Username', description: username.description }
      if (password) auth.password = { displayName: password.displayName || 'Password', description: password.description }
    }

    if (auth.type.includes('OAUTH2')) {
      auth.oauth2 = {
        authUrl: (authProp.authUrl as string) || '',
        tokenUrl: (authProp.tokenUrl as string) || '',
        scope: (authProp.scope as string[]) || [],
        pkce: authProp.pkce as boolean | undefined,
        pkceMethod: authProp.pkceMethod as 'S256' | 'plain' | undefined,
        authorizationMethod: authProp.authorizationMethod as string | undefined,
        grantType: authProp.grantType as string | undefined,
        extra: authProp.extra as Record<string, string> | undefined,
      }
    }

    return auth
  })
}

function defaultAuthOption(authOptions: IntegrationAuthOption[]): IntegrationAuthOption | undefined {
  return authOptions.find(option => option.type !== 'NONE') || authOptions[0]
}

async function extractMetadata(integrationName: string, piece: Piece): Promise<IntegrationMetadata> {
  const meta = piece.metadata()
  // Example payloads are public metadata, not runtime user input. Use only the reviewed
  // release catalog, never raw package fixtures. Unknown/new pieces have no approved sample.
  const approvedSamples = (await loadMetadataCache())[integrationName]

  const authOptions = serializeAuthOptions(meta.auth)
  const auth = defaultAuthOption(authOptions)

  const actions: Record<string, IntegrationActionMetadata> = {}
  const pieceActions = meta.actions || {}
  for (const [name, action] of Object.entries(pieceActions)) {
    const act = action as Record<string, unknown>
    actions[name] = {
      name,
      displayName: (act.displayName as string) || name,
      description: (act.description as string) || '',
      props: serializeProps((act.props as Record<string, unknown>) || {}),
      requireAuth: act.requireAuth !== false,
      outputSchema: act.outputSchema,
      sampleData: approvedSamples?.actions?.[name]?.sampleData,
    }
  }

  const triggers: Record<string, IntegrationTriggerMetadata> = {}
  const pieceTriggers = meta.triggers || {}
  for (const [name, trigger] of Object.entries(pieceTriggers)) {
    const trig = trigger as Record<string, unknown>
    const renewConfig = trig.renewConfiguration as { cronExpression?: string } | undefined
    triggers[name] = {
      name,
      displayName: (trig.displayName as string) || name,
      description: (trig.description as string) || '',
      type: (trig.type as string) || 'WEBHOOK',
      props: serializeProps((trig.props as Record<string, unknown>) || {}),
      requireAuth: trig.requireAuth !== false,
      sampleData: approvedSamples?.triggers?.[name]?.sampleData,
      ...(renewConfig?.cronExpression ? { renewConfiguration: { cronExpression: renewConfig.cronExpression } } : {}),
    }
  }

  const pieceWithEvents = piece as Piece & { events?: unknown }
  const hasEvents = !!pieceWithEvents.events

  return {
    name: integrationName,
    displayName: meta.displayName,
    description: meta.description || '',
    logoUrl: '', // Render initials; do not redistribute or fetch vendor artwork.
    version: '0.0.0',
    categories: (INTEGRATION_REGISTRY as Record<string, { categories?: WeavzIntegrationCategory[] }>)[integrationName]?.categories
      || meta.categories as WeavzIntegrationCategory[] || [],
    auth,
    authOptions,
    actions,
    triggers,
    minimumSupportedRelease: meta.minimumSupportedRelease,
    maximumSupportedRelease: meta.maximumSupportedRelease,
    hasEvents,
  }
}

// ============================================================================
// PUBLIC API
// ============================================================================

export async function getIntegrationMetadata(integrationName: string): Promise<IntegrationMetadata | null> {
  if (metadataCache.has(integrationName)) {
    return metadataCache.get(integrationName)!
  }

  // Try loading the actual package (works on Node.js, embedded-only on CF Workers)
  const piece = await loadIntegrationDynamic(integrationName)
  if (piece) {
    const metadata = await extractMetadata(integrationName, piece)
    metadataCache.set(integrationName, metadata)
    return metadata
  }

  // Fallback: use pre-generated metadata cache (for CF Workers where dynamic import fails)
  const cache = await loadMetadataCache()
  const cached = cache[integrationName]
  if (cached) {
    metadataCache.set(integrationName, cached)
    return cached
  }

  return null
}

export interface IntegrationSummary {
  name: string
  displayName: string
  description: string
  logoUrl: string
  auth: { type: string } | null
  authOptions: Array<{ key: string; type: string; displayName: string }>
  categories: WeavzIntegrationCategory[]
  actionCount: number
  triggerCount: number
}

export async function listIntegrationsSummary(): Promise<IntegrationSummary[]> {
  const summaries: IntegrationSummary[] = []
  const cache = await loadMetadataCache()

  for (const integrationName of Object.keys(INTEGRATION_REGISTRY)) {
    if (isRetiredIntegration(integrationName)) continue
    const metadata = metadataCache.get(integrationName) || cache[integrationName] || await getIntegrationMetadata(integrationName)
    if (metadata) {
      metadataCache.set(integrationName, metadata)
      summaries.push({
        name: metadata.name,
        displayName: metadata.displayName,
        description: metadata.description,
        logoUrl: metadata.logoUrl,
        auth: metadata.auth ? { type: metadata.auth.type } : null,
        authOptions: metadata.authOptions.map(option => ({
          key: option.key,
          type: option.type,
          displayName: option.displayName,
        })),
        categories: metadata.categories,
        actionCount: Object.keys(metadata.actions).length,
        triggerCount: Object.keys(metadata.triggers).length,
      })
    }
  }

  summaries.sort((a, b) => a.displayName.localeCompare(b.displayName))
  return summaries
}

export async function listIntegrations(): Promise<IntegrationMetadata[]> {
  const integrations: IntegrationMetadata[] = []
  const cache = await loadMetadataCache()

  for (const integrationName of Object.keys(INTEGRATION_REGISTRY)) {
    if (isRetiredIntegration(integrationName)) continue
    const metadata = metadataCache.get(integrationName) || cache[integrationName] || await getIntegrationMetadata(integrationName)
    if (metadata) {
      metadataCache.set(integrationName, metadata)
      integrations.push(metadata)
    }
  }

  integrations.sort((a, b) => a.displayName.localeCompare(b.displayName))
  return integrations
}

export async function getIntegrationAction(
  integrationName: string,
  actionName: string
): Promise<{
  run: (context: unknown) => Promise<unknown>
  test?: (context: unknown) => Promise<unknown>
  props: Record<string, unknown>
  requireAuth: boolean
} | null> {
  const piece = await loadIntegrationDynamic(integrationName)
  if (!piece) return null

  const action = piece.getAction(actionName)
  if (!action) return null

  return {
    run: action.run as (context: unknown) => Promise<unknown>,
    test: action.test as ((context: unknown) => Promise<unknown>) | undefined,
    props: action.props as Record<string, unknown>,
    requireAuth: action.requireAuth,
  }
}

export async function getIntegrationTrigger(
  integrationName: string,
  triggerName: string
): Promise<{
  onEnable: (context: unknown) => Promise<void>
  onDisable: (context: unknown) => Promise<void>
  run: (context: unknown) => Promise<unknown[]>
  test?: (context: unknown) => Promise<unknown[]>
  onHandshake?: (context: unknown) => Promise<{ status: number; body?: unknown }>
  onRenew?: (context: unknown) => Promise<void>
  props: Record<string, unknown>
  type: string
  requireAuth: boolean
  handshakeConfiguration?: unknown
  renewConfiguration?: unknown
} | null> {
  const piece = await loadIntegrationDynamic(integrationName)
  if (!piece) return null

  const trigger = piece.getTrigger(triggerName)
  if (!trigger) return null

  return {
    onEnable: trigger.onEnable as (context: unknown) => Promise<void>,
    onDisable: trigger.onDisable as (context: unknown) => Promise<void>,
    run: trigger.run as (context: unknown) => Promise<unknown[]>,
    test: trigger.test as ((context: unknown) => Promise<unknown[]>) | undefined,
    onHandshake: trigger.onHandshake as
      | ((context: unknown) => Promise<{ status: number; body?: unknown }>)
      | undefined,
    onRenew: trigger.onRenew as ((context: unknown) => Promise<void>) | undefined,
    props: trigger.props as Record<string, unknown>,
    type: trigger.type,
    requireAuth: trigger.requireAuth,
    handshakeConfiguration: trigger.handshakeConfiguration,
    renewConfiguration: trigger.renewConfiguration,
  }
}

export async function getIntegrationAuthOptions(integrationName: string): Promise<IntegrationAuthOption[]> {
  const metadata = await getIntegrationMetadata(integrationName)
  return metadata?.authOptions || []
}

export async function getIntegrationAuthConfig(integrationName: string, authMethodKey?: string | null): Promise<IntegrationAuthOption | null> {
  const metadata = await getIntegrationMetadata(integrationName)
  if (!metadata) return null
  if (authMethodKey) return metadata.authOptions.find(option => option.key === authMethodKey) || null
  return defaultAuthOption(metadata.authOptions) || null
}

export async function getIntegrationAuthProps(integrationName: string, authMethodKey?: string | null): Promise<Record<string, unknown> | null> {
  const piece = await loadIntegrationDynamic(integrationName)
  if (!piece) return null

  const usedKeys = new Map<string, number>()
  const auth = authInputs(piece.metadata().auth).find((authProp) => {
    const baseKey = authMethodKeyForAuthType((authProp.type as string) || 'NONE')
    const count = usedKeys.get(baseKey) || 0
    usedKeys.set(baseKey, count + 1)
    const key = count === 0 ? baseKey : `${baseKey}_${count + 1}`
    return authMethodKey ? key === authMethodKey : true
  })
  const props = auth?.props
  return props && typeof props === 'object' ? props as Record<string, unknown> : null
}


/**
 * Helper function to check if an integration is registered
 */
export function isIntegrationRegistered(integrationName: string): boolean {
  return integrationName in INTEGRATION_REGISTRY || integrationName in EMBEDDED_INTEGRATIONS || integrationName in EMBEDDED_INTEGRATION_LOADERS
}

/**
 * Helper function to get all registered integration names
 */
export function getRegisteredIntegrations(): string[] {
  return [...new Set([
    ...Object.keys(EMBEDDED_INTEGRATIONS).filter(name => !LEGACY_EMBEDDED_INTEGRATION_ALIASES.has(name)),
    ...Object.keys(EMBEDDED_INTEGRATION_LOADERS).filter(name => !LEGACY_EMBEDDED_INTEGRATION_ALIASES.has(name)),
    ...Object.keys(INTEGRATION_REGISTRY),
  ])].filter(name => !isRetiredIntegration(name))
}

// ============================================================================
// EVENT PROCESSORS (App-level webhooks)
// ============================================================================

// Re-export types from @activepieces/shared for app-level event handling
export type { EventPayload, ParseEventResponse } from '@activepieces/shared'

/**
 * Get event processors for an integration (if it has app-level webhook support)
 */
export async function getIntegrationEventProcessors(integrationName: string): Promise<{
  verify: (params: { webhookSecret: string; payload: any; appWebhookUrl: string }) => boolean | Promise<boolean>
  parseAndReply: (params: { payload: any; server: { publicUrl: string } }) => any
} | null> {
  const piece = await loadIntegrationDynamic(integrationName)
  if (!piece) return null

  // Check if piece has events (app-level webhooks)
  const pieceWithEvents = piece as any
  if (!pieceWithEvents.events) return null

  return pieceWithEvents.events as any
}
