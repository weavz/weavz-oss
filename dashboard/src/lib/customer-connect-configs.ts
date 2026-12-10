import type { IntegrationSummary, WorkspaceIntegration } from './api'
import { integrationAuthRequirement } from './integration-auth'

export function customerConnectConfigs(configs: WorkspaceIntegration[], catalog: IntegrationSummary[]) {
  const byName = new Map(catalog.map(app => [app.name, app]))
  const perUser = configs.filter(config => config.connectionStrategy === 'per_user')
  return {
    connectable: perUser.filter(config => integrationAuthRequirement(byName.get(config.integrationName)) === 'required'),
    unknown: perUser.filter(config => integrationAuthRequirement(byName.get(config.integrationName)) === 'unknown'),
    accountFree: configs.filter(config => integrationAuthRequirement(byName.get(config.integrationName)) === 'none'),
  }
}
