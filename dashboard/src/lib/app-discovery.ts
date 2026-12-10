import type { IntegrationSummary } from './api'
import { integrationAuthRequirement } from './integration-auth'

export const APP_TASKS = [
  { label: 'Email', queries: ['email', 'mail', 'read email', 'read emails', 'send email', 'send an email', 'manage email'], apps: ['gmail', 'microsoft-outlook'] },
  { label: 'Documents', queries: ['documents', 'find documents', 'find a document', 'search documents', 'search files', 'find files'], apps: ['google-drive', 'notion'] },
  { label: 'Tickets', queries: ['tickets', 'create ticket', 'create a ticket', 'create issue', 'create an issue', 'track issues'], apps: ['jira-cloud', 'linear'] },
  { label: 'Files', queries: ['files', 'list files', 'read files', 'store files'], apps: ['storage', 'google-drive'] },
] as const
const STARTER_APPS = ['gmail', 'slack', 'notion', 'google-drive', 'google-calendar', 'github', 'microsoft-outlook', 'figma']
const SEARCH_ALIASES: Readonly<Record<string, readonly string[]>> = {
  'filesystem': ['storage'],
  'file system': ['storage'],
  'file storage': ['storage'],
  'read file': ['storage'],
  'read a file': ['storage'],
  'save file': ['storage'],
  'save a file': ['storage'],
  'write file': ['storage'],
  'write a file': ['storage'],
  'key value': ['kv-store'],
  'key value store': ['kv-store'],
  'key-value store': ['kv-store'],
  'key-value storage': ['kv-store'],
}
const TASK_QUERY_PATTERNS: ReadonlyArray<{ pattern: RegExp; apps: readonly string[] }> = [
  { pattern: /^(?:email inbox|(?:find|read|search|check) (?:my |the )?emails?|send (?:a |an )?(?:message by )?email)$/, apps: ['gmail', 'microsoft-outlook'] },
  { pattern: /^(?:search|find) (?:my |the |a )?(?:documents?|files?)(?: in (?:google )?drive)?$/, apps: ['google-drive', 'notion'] },
  { pattern: /^(?:create|open|file) (?:a |an )?(?:support ticket|ticket|bug report|issue)$/, apps: ['jira-cloud', 'linear', 'github'] },
  { pattern: /^(?:store|save|write) (?:a |the )?key[- ]value pair$/, apps: ['kv-store'] },
  { pattern: /^(?:find|search|read) (?:a |my |the )?slack messages?$/, apps: ['slack'] },
  { pattern: /^(?:(?:find|show|list|view) (?:my |the )?)?calendar events?$/, apps: ['google-calendar'] },
]

export function catalogAppStatus(app: IntegrationSummary, connected: boolean, configured: boolean): string {
  const noAuth = integrationAuthRequirement(app) === 'none'
  if (connected) return noAuth ? 'Ready to use · No account needed' : 'Connected'
  if (configured) return noAuth ? 'Configured · No account needed' : 'Configured'
  return noAuth ? 'No account needed' : 'Sign-in options'
}

/** Curated suggestions widen discovery; they do not assert connection or auth readiness. */
export function findCatalogApps(integrations: IntegrationSummary[], query: string, category: string, task: string | null) {
  const text = query.trim().toLowerCase().replace(/\s+/g, ' ')
  const taskApps: readonly string[] | undefined = APP_TASKS.find(item => item.label === task)?.apps
  const fileTask = /^(?:list|show|open|load|read|save|store|write|delete|remove) (?:(?:a|the|my) )?files?$/.test(text)
  const queryApps: readonly string[] | undefined = APP_TASKS.find(item => item.queries.some(value => value === text))?.apps || SEARCH_ALIASES[text] || (fileTask ? ['storage'] : undefined) || TASK_QUERY_PATTERNS.find(item => item.pattern.test(text))?.apps
  const score = (app: IntegrationSummary) => app.displayName.toLowerCase() === text || app.name.toLowerCase() === text ? 3
    : app.displayName.toLowerCase().startsWith(text) || app.name.toLowerCase().startsWith(text) ? 2
    : queryApps?.includes(app.name) ? 1 : 0
  return integrations.filter(app => (!taskApps || taskApps.includes(app.name)) && (category === 'all' || app.categories.some(value => value === category)) && (!text || `${app.displayName} ${app.name} ${app.description}`.toLowerCase().includes(text) || queryApps?.includes(app.name)))
    .sort((a, b) => {
      if (text) return score(b) - score(a) || a.displayName.localeCompare(b.displayName)
      const ai = STARTER_APPS.indexOf(a.name), bi = STARTER_APPS.indexOf(b.name)
      return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || a.displayName.localeCompare(b.displayName)
    })
}
