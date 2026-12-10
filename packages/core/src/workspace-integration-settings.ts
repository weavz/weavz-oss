import { normalizeExternalIdSegment } from './storage'

export const ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS = 300
export const ADVANCED_CODE_MAX_TIMEOUT_SECONDS = 300
export const ADVANCED_CODE_MIN_TIMEOUT_SECONDS = 1

export type PersistenceScope = 'end_user' | 'workspace' | 'external'
export type PersistentStorageMountScope = PersistenceScope | 'none'
export type AdvancedCodeSandboxPersistence = 'ephemeral' | 'persistent'
export type LocalBrowserRuntime = 'chrome_extension' | 'managed_profile'

export const PERSISTENCE_SCOPE_LABELS: Record<PersistenceScope, string> = {
  end_user: 'Current end user',
  workspace: 'Shared workspace',
  external: 'Custom namespace',
}

export const PERSISTENCE_SCOPE_OPTIONS = [
  { label: PERSISTENCE_SCOPE_LABELS.end_user, value: 'end_user' },
  { label: PERSISTENCE_SCOPE_LABELS.workspace, value: 'workspace' },
  { label: PERSISTENCE_SCOPE_LABELS.external, value: 'external' },
] as const

export const PERSISTENT_STORAGE_MOUNT_OPTIONS = [
  { label: 'None', value: 'none' },
  ...PERSISTENCE_SCOPE_OPTIONS,
] as const

export function persistenceScopeLabel(scope: string | undefined): string {
  if (scope === 'end_user' || scope === 'workspace' || scope === 'external') {
    return PERSISTENCE_SCOPE_LABELS[scope]
  }
  return scope || 'Current end user'
}

export function persistentStorageMountLabel(scope: string | undefined): string {
  return scope === 'none' ? 'None' : persistenceScopeLabel(scope)
}

export interface AdvancedCodeSettings {
  timeoutSeconds: number
  sandboxPersistence: AdvancedCodeSandboxPersistence
  storageMountScope: PersistentStorageMountScope
  storageExternalId?: string
}

export interface PersistenceSettings {
  scope: PersistenceScope
  externalId?: string
}

export interface LocalBrowserSettings {
  runtime: LocalBrowserRuntime
}

export interface WorkspaceIntegrationSettings {
  advancedCode?: AdvancedCodeSettings
  persistence?: PersistenceSettings
  localBrowser?: LocalBrowserSettings
}

export const PERSISTENCE_SETTINGS_INTEGRATION_NAMES = [
  'storage',
  'kv-store',
  'agent-memory',
  'agent-scratchpad',
  'sequential-thinking',
  'agent-browser',
  'agent-browser-ai',
  'agent-browser-stealth',
  'agent-browser-stealth-ai',
  'agent-local-browser-control',
] as const

const PERSISTENCE_SETTINGS_INTEGRATIONS = new Set<string>(PERSISTENCE_SETTINGS_INTEGRATION_NAMES)
const LOCAL_BROWSER_SETTINGS_INTEGRATION = 'agent-local-browser-control'

const ADVANCED_CODE_DEFAULT_SETTINGS: AdvancedCodeSettings = {
  timeoutSeconds: ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS,
  sandboxPersistence: 'ephemeral',
  storageMountScope: 'none',
}

const PERSISTENCE_DEFAULT_SETTINGS: PersistenceSettings = {
  scope: 'end_user',
}

const LOCAL_BROWSER_DEFAULT_SETTINGS: LocalBrowserSettings = {
  runtime: 'chrome_extension',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeTimeoutSeconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS
  }
  const normalized = Math.floor(value)
  return Math.max(ADVANCED_CODE_MIN_TIMEOUT_SECONDS, Math.min(ADVANCED_CODE_MAX_TIMEOUT_SECONDS, normalized))
}

function normalizeSandboxPersistence(value: unknown): AdvancedCodeSandboxPersistence {
  return value === 'persistent' ? 'persistent' : 'ephemeral'
}

function normalizeStorageMountScope(value: unknown): PersistentStorageMountScope {
  if (value === 'end_user' || value === 'workspace' || value === 'external' || value === 'none') {
    return value
  }
  return 'none'
}

function normalizePersistenceScope(value: unknown): PersistenceScope {
  if (value === 'workspace' || value === 'external' || value === 'end_user') {
    return value
  }
  return 'end_user'
}

function normalizeLocalBrowserRuntime(value: unknown): LocalBrowserRuntime {
  return value === 'managed_profile' ? 'managed_profile' : 'chrome_extension'
}

function normalizeNamespaceKey(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  return normalizeExternalIdSegment(value)
}

export function isPersistenceSettingsIntegration(integrationName: string): boolean {
  return PERSISTENCE_SETTINGS_INTEGRATIONS.has(integrationName)
}

export function isLocalBrowserSettingsIntegration(integrationName: string): boolean {
  return integrationName === LOCAL_BROWSER_SETTINGS_INTEGRATION
}

export function normalizeAdvancedCodeSettings(value: unknown): AdvancedCodeSettings {
  if (!isRecord(value)) return { ...ADVANCED_CODE_DEFAULT_SETTINGS }

  const storageMountScope = normalizeStorageMountScope(value.storageMountScope)
  const storageExternalId = normalizeNamespaceKey(value.storageExternalId)

  return {
    timeoutSeconds: normalizeTimeoutSeconds(value.timeoutSeconds),
    sandboxPersistence: normalizeSandboxPersistence(value.sandboxPersistence),
    storageMountScope,
    ...(storageMountScope === 'external' && storageExternalId ? { storageExternalId } : {}),
  }
}

export function normalizePersistenceSettings(value: unknown): PersistenceSettings {
  if (!isRecord(value)) return { ...PERSISTENCE_DEFAULT_SETTINGS }

  const scope = normalizePersistenceScope(value.scope)
  const externalId = normalizeNamespaceKey(value.externalId)

  return {
    scope,
    ...(scope === 'external' && externalId ? { externalId } : {}),
  }
}

export function normalizeLocalBrowserSettings(value: unknown): LocalBrowserSettings {
  if (!isRecord(value)) return { ...LOCAL_BROWSER_DEFAULT_SETTINGS }

  return {
    runtime: normalizeLocalBrowserRuntime(value.runtime),
  }
}

export function normalizeWorkspaceIntegrationSettings(
  integrationName: string,
  value: unknown,
): WorkspaceIntegrationSettings {
  if (value == null) {
    if (integrationName === 'advanced-code') return { advancedCode: normalizeAdvancedCodeSettings(undefined) }
    if (isLocalBrowserSettingsIntegration(integrationName)) {
      return {
        persistence: normalizePersistenceSettings(undefined),
        localBrowser: normalizeLocalBrowserSettings(undefined),
      }
    }
    if (isPersistenceSettingsIntegration(integrationName)) return { persistence: normalizePersistenceSettings(undefined) }
    return {}
  }
  if (!isRecord(value)) throw new Error('settings must be an object')

  const keys = Object.keys(value)
  if (keys.length === 0) {
    if (integrationName === 'advanced-code') return { advancedCode: normalizeAdvancedCodeSettings(undefined) }
    if (isLocalBrowserSettingsIntegration(integrationName)) {
      return {
        persistence: normalizePersistenceSettings(undefined),
        localBrowser: normalizeLocalBrowserSettings(undefined),
      }
    }
    if (isPersistenceSettingsIntegration(integrationName)) return { persistence: normalizePersistenceSettings(undefined) }
    return {}
  }

  const unknownKeys = keys.filter(key => key !== 'advancedCode' && key !== 'persistence' && key !== 'localBrowser')
  if (unknownKeys.length > 0) {
    throw new Error(`Unsupported workspace integration setting: ${unknownKeys[0]}`)
  }

  if (value.advancedCode !== undefined && integrationName !== 'advanced-code') {
    throw new Error('settings.advancedCode is only supported for the advanced-code integration')
  }
  if (value.persistence !== undefined && !isPersistenceSettingsIntegration(integrationName)) {
    throw new Error('settings.persistence is only supported for stateful workspace integrations')
  }
  if (value.localBrowser !== undefined && !isLocalBrowserSettingsIntegration(integrationName)) {
    throw new Error('settings.localBrowser is only supported for the Local Browser for Agents integration')
  }
  if (integrationName === 'advanced-code' && value.persistence !== undefined) {
    throw new Error('settings.persistence is not supported for the advanced-code integration')
  }
  if (isPersistenceSettingsIntegration(integrationName) && value.advancedCode !== undefined) {
    throw new Error('settings.advancedCode is only supported for the advanced-code integration')
  }

  if (integrationName === 'advanced-code') {
    return { advancedCode: normalizeAdvancedCodeSettings(value.advancedCode) }
  }
  if (isLocalBrowserSettingsIntegration(integrationName)) {
    return {
      persistence: normalizePersistenceSettings(value.persistence),
      localBrowser: normalizeLocalBrowserSettings(value.localBrowser),
    }
  }
  if (isPersistenceSettingsIntegration(integrationName)) {
    return { persistence: normalizePersistenceSettings(value.persistence) }
  }
  return {}
}

export function advancedCodeSettingsFromWorkspaceSettings(settings: unknown): AdvancedCodeSettings {
  const advancedCode = isRecord(settings) ? settings.advancedCode : undefined
  return normalizeAdvancedCodeSettings(advancedCode)
}

export function persistenceSettingsFromWorkspaceSettings(settings: unknown): PersistenceSettings {
  const persistence = isRecord(settings) ? settings.persistence : undefined
  return normalizePersistenceSettings(persistence)
}

export function localBrowserSettingsFromWorkspaceSettings(settings: unknown): LocalBrowserSettings {
  const localBrowser = isRecord(settings) ? settings.localBrowser : undefined
  return normalizeLocalBrowserSettings(localBrowser)
}
