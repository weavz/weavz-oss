#!/usr/bin/env node
// Positive list of release-owned examples. Never import or print a provider's
// example values: even fixtures can contain third-party account or contact data.
import { readFile, writeFile } from 'node:fs/promises'

const path = new URL('../packages/core/src/integrations/integration-metadata-cache.json', import.meta.url)
const mode = process.argv[2]
if (!['--check', '--write'].includes(mode) || process.argv.length !== 3)
  throw new Error('Usage: node scripts/sanitize-public-catalog.mjs --check|--write')

const source = await readFile(path, 'utf8')
const catalog = JSON.parse(source)
const ownedExamples = new Map([
  ['kv-store/actions/get', { key: 'tutorial-message', value: 'Hello, Weavz!', exists: true }],
  ['kv-store/actions/put', { success: true, key: 'tutorial-message' }],
])
let logoChanges = 0
let sampleChanges = 0
let matched = 0
for (const [name, integration] of Object.entries(catalog)) {
  // Empty logo URLs render built-in initials without any remote network request.
  if (integration.logoUrl !== '') {
    integration.logoUrl = ''
    logoChanges++
  }
  for (const group of ['actions', 'triggers']) {
    for (const [action, entry] of Object.entries(integration[group] ?? {})) {
      const id = [name, group, action].join('/')
      if (ownedExamples.has(id)) {
        matched++
        const safe = ownedExamples.get(id)
        if (JSON.stringify(entry.sampleData) !== JSON.stringify(safe)) {
          entry.sampleData = safe
          sampleChanges++
        }
      } else if (Object.hasOwn(entry, 'sampleData')) {
        delete entry.sampleData
        sampleChanges++
      }
    }
  }
}
if (matched !== ownedExamples.size) throw new Error('A reviewed example no longer matches a catalog operation.')
if (mode === '--check' && (logoChanges || sampleChanges))
  throw new Error(`Public catalog has ${logoChanges} unreviewed logos and ${sampleChanges} unreviewed or outdated examples.`)
if (mode === '--write' && (logoChanges || sampleChanges))
  await writeFile(path, JSON.stringify(catalog, null, 2) + (source.endsWith('\n') ? '\n' : ''))
console.log('Public catalog: no bundled vendor logos; only release-owned synthetic examples.')
