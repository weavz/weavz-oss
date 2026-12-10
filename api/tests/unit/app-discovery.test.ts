import { describe, expect, it } from 'vitest'
import { findCatalogApps } from '../../../dashboard/src/lib/app-discovery'
import type { IntegrationSummary } from '../../../dashboard/src/lib/api'
const app = (name: string, displayName: string, description = ''): IntegrationSummary => ({ name, displayName, description, categories: ['PRODUCTIVITY'], logoUrl: '', auth: null, authOptions: [], actionCount: 1, triggerCount: 0 })
const catalog = [app('gmail', 'Gmail'), app('google-drive', 'Google Drive'), app('jira-cloud', 'Jira Cloud'), app('notion', 'Notion'), app('linear', 'Linear'), app('microsoft-outlook', 'Microsoft Outlook')]
describe('app discovery relevance', () => {
  it.each([
    ['Gmail', 'gmail'], ['google-drive', 'google-drive'], ['read email', 'gmail'],
    ['search documents', 'google-drive'], ['create a ticket', 'jira-cloud'],
  ])('finds %s in the reviewed query fixture', (query, expected) => {
    expect(findCatalogApps(catalog, query, 'all', null).map(item => item.name)).toContain(expected)
  })
  it('improves recall on the small reviewed task-and-name fixture', () => {
    const queries = [['Gmail', 'gmail'], ['google-drive', 'google-drive'], ['read email', 'gmail'], ['search documents', 'google-drive'], ['create a ticket', 'jira-cloud']] as const
    const baseline = queries.filter(([query, expected]) => catalog.some(item => item.name === expected && `${item.displayName} ${item.name} ${item.description}`.toLowerCase().includes(query.toLowerCase()))).length
    const improved = queries.filter(([query, expected]) => findCatalogApps(catalog, query, 'all', null).some(item => item.name === expected)).length
    expect({ baseline, improved }).toEqual({ baseline: 2, improved: 5 })
  })
  it('ranks an exact name above a matching description and respects category filters', () => {
    const augmented = [...catalog, app('another-mail', 'Another mail', 'Works with Gmail')]
    expect(findCatalogApps(augmented, 'Gmail', 'all', null)[0].name).toBe('gmail')
    expect(findCatalogApps(catalog, 'read email', 'COMMERCE', null)).toEqual([])
    expect(findCatalogApps(catalog, '', 'all', 'Email').map(item => item.name).sort()).toEqual(['gmail', 'microsoft-outlook'])
  })
})

it('handles no-account catalog labels without claiming an account is connected', async () => {
  const { catalogAppStatus } = await import('../../../dashboard/src/lib/app-discovery')
  const filesystem = app('storage', 'Filesystem')
  expect(catalogAppStatus(filesystem, false, false)).toBe('No account needed')
  expect(catalogAppStatus(filesystem, true, false)).toBe('Ready to use · No account needed')
  expect(catalogAppStatus(filesystem, false, true)).toBe('Configured · No account needed')
  expect(catalogAppStatus({ ...filesystem, auth: { type: 'NONE' }, authOptions: [{ key: 'none', type: 'NONE', displayName: 'None' }] }, false, false)).toBe('No account needed')
  const gmail = { ...app('gmail', 'Gmail'), auth: { type: 'OAUTH2' } }
  expect(catalogAppStatus(gmail, false, false)).toBe('Sign-in options')
  expect(catalogAppStatus(gmail, true, false)).toBe('Connected')
})

it('finds the account-free file app for common task variants without matching unrelated requests', async () => {
  const { readFileSync } = await import('node:fs')
  const metadata = JSON.parse(readFileSync(new URL('../../../packages/core/src/integrations/integration-metadata-cache.json', import.meta.url), 'utf8')) as Record<string, IntegrationSummary>
  const realCatalog = Object.values(metadata).map(item => ({ ...item, categories: item.categories ?? [], authOptions: item.authOptions ?? [], logoUrl: '', actionCount: 0, triggerCount: 0 }))
  for (const query of ['list my files', 'show my files', 'open a file', 'load the file', 'save my files', 'write the file', 'delete a file', 'remove my files']) {
    expect(findCatalogApps(realCatalog, query, 'all', null).map(item => item.name), query).toContain('storage')
  }
  expect(findCatalogApps(realCatalog, 'delete a gmail message', 'all', null).map(item => item.name)).not.toContain('storage')
})

it('improves recall on a labeled sample using the checked-in catalog metadata', async () => {
  const { readFileSync } = await import('node:fs')
  const metadata = JSON.parse(readFileSync(new URL('../../../packages/core/src/integrations/integration-metadata-cache.json', import.meta.url), 'utf8')) as Record<string, { name: string; displayName: string; description: string; categories: string[]; auth?: { type: string }; authOptions?: IntegrationSummary['authOptions'] }>
  const realCatalog: IntegrationSummary[] = Object.values(metadata).map(item => ({
    ...item, auth: item.auth ?? null, authOptions: item.authOptions ?? [], logoUrl: '', actionCount: 0, triggerCount: 0,
  }))
  const queries = [
    ['Gmail', 'gmail'], ['google-drive', 'google-drive'], ['Outlook', 'microsoft-outlook'], ['Filesystem', 'storage'],
    ['read email', 'gmail'], ['read emails', 'gmail'], ['send an email', 'gmail'], ['manage email', 'microsoft-outlook'],
    ['find a document', 'google-drive'], ['search documents', 'google-drive'], ['search files', 'google-drive'], ['find files', 'google-drive'],
    ['create a ticket', 'jira-cloud'], ['create an issue', 'linear'], ['track issues', 'jira-cloud'],
    ['file system', 'storage'], ['file storage', 'storage'], ['key value store', 'kv-store'], ['list files', 'storage'],
    ['read file', 'storage'], ['read a file', 'storage'], ['save file', 'storage'], ['save a file', 'storage'],
    ['write file', 'storage'], ['write a file', 'storage'], ['key value', 'kv-store'], ['key-value storage', 'kv-store'],
  ] as const
  const baseline = queries.filter(([query, expected]) => realCatalog.some(item => item.name === expected && `${item.displayName} ${item.name} ${item.description}`.toLowerCase().includes(query.toLowerCase()))).length
  const improved = queries.filter(([query, expected]) => findCatalogApps(realCatalog, query, 'all', null).some(item => item.name === expected)).length
  expect(baseline).toBe(4)
  expect(improved).toBe(queries.length)
  expect(improved).toBeGreaterThan(baseline)
})
