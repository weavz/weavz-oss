import type { PersonalApp } from './api'

export function appsNeedingAttention(apps: PersonalApp[]): PersonalApp[] {
  return apps.filter(app => (!app.available || app.requiresConnection) &&
    (app.connectionAmbiguous || app.connection?.status === 'ERROR' || app.connection?.status === 'EXPIRED'))
}

export function attentionNextStep(app: PersonalApp, mayManageTeam: boolean): 'retry' | 'ask-owner' | 'settings' | 'reconnect' {
  if (!app.available) return 'retry'
  if (app.shared && !mayManageTeam) return 'ask-owner'
  if (app.advanced || app.connectionAmbiguous) return 'settings'
  return 'reconnect'
}
