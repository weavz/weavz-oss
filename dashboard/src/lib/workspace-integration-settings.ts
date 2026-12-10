import type { AdvancedCodeStorageMountScope, Integration, PersistenceScope, WorkspaceIntegration } from '@/lib/api'

export const ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS = 300
export const ADVANCED_CODE_MAX_TIMEOUT_SECONDS = 300
export const ADVANCED_CODE_MIN_TIMEOUT_SECONDS = 1

export const PERSISTENCE_SETTINGS_INTEGRATIONS = [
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

const PERSISTENCE_SETTINGS_INTEGRATION_SET = new Set<string>(PERSISTENCE_SETTINGS_INTEGRATIONS)
export const LOCAL_BROWSER_SETTINGS_INTEGRATION = 'agent-local-browser-control'

export type WorkspaceIntegrationStateScope = PersistenceScope | AdvancedCodeStorageMountScope

export function supportsPersistenceSettings(integrationName?: string | null) {
  return !!integrationName && PERSISTENCE_SETTINGS_INTEGRATION_SET.has(integrationName)
}

export function supportsLocalBrowserSettings(integrationName?: string | null) {
  return integrationName === LOCAL_BROWSER_SETTINGS_INTEGRATION
}

export function integrationUsesConnections(integration?: Pick<Integration, 'auth' | 'authOptions'> | null) {
  const authOptions = integration?.authOptions?.length
    ? integration.authOptions
    : integration?.auth
      ? [integration.auth]
      : []
  return authOptions.some(option => option.type !== 'NONE')
}

export function workspaceIntegrationStateScope(
  integration?: Pick<WorkspaceIntegration, 'integrationName' | 'settings'> | null,
): WorkspaceIntegrationStateScope {
  if (!integration) return 'none'
  if (integration.integrationName === 'advanced-code') {
    return integration.settings?.advancedCode?.storageMountScope || 'none'
  }
  if (supportsPersistenceSettings(integration.integrationName)) {
    return integration.settings?.persistence?.scope || 'end_user'
  }
  return 'none'
}

export function workspaceIntegrationRequiresEndUserState(
  integration?: Pick<WorkspaceIntegration, 'integrationName' | 'settings'> | null,
) {
  return workspaceIntegrationStateScope(integration) === 'end_user'
}
