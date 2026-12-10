import type { IntegrationSummary } from '@/lib/api'

// A missing catalog entry is unknown; a loaded summary with no auth options
// is an explicitly account-free integration in the catalog contract.
export function integrationAuthRequirement(app: IntegrationSummary | undefined): 'unknown' | 'none' | 'required' {
  if (!app) return 'unknown'
  return app.authOptions.some(option => option.type !== 'NONE') || (app.auth != null && app.auth.type !== 'NONE')
    ? 'required'
    : 'none'
}

export function integrationAuthMethods(app: IntegrationSummary) {
  return app.authOptions.filter(option => option.type !== 'NONE')
}
