import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const root = fileURLToPath(new URL('../../', import.meta.url))
const { values } = parseArgs({
  options: { input: { type: 'string' }, output: { type: 'string' }, local: { type: 'boolean' } },
})
if (!values.input || !values.output) {
  throw new Error('Usage: node deploy/cloudflare/generate.mjs --input file.json --output new-dir [--local]')
}

const input = JSON.parse(await readFile(values.input, 'utf8'))
const allowed = new Set(['prefix', 'publicUrl', 'dashboardUrl', 'hyperdriveId', 'kvNamespaceId', 'r2Bucket', 'shards'])
if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => !allowed.has(key))) {
  throw new Error('Input must contain only documented resource identifiers and URLs')
}
function required(name, pattern) {
  const value = input[name]
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('Invalid ' + name)
  return value
}
function origin(name) {
  const value = required(name, /^https?:\/\//)
  const url = new URL(value)
  const local = values.local && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || value.replace(/\/$/, '') !== url.origin) {
    throw new Error(name + ' must be an HTTPS origin, or a loopback origin in local mode')
  }
  return url.origin
}
const prefix = required('prefix', /^[a-z0-9][a-z0-9-]{1,27}[a-z0-9]$/)
const publicUrl = origin('publicUrl')
const dashboardUrl = origin('dashboardUrl')
const hyperdriveId = required('hyperdriveId', /^[a-f0-9]{32}$/)
const kvNamespaceId = required('kvNamespaceId', /^[a-f0-9]{32}$/)
const r2Bucket = required('r2Bucket', /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
const shards = input.shards ?? []
if (!Array.isArray(shards) || new Set(shards).size !== shards.length ||
    shards.some(index => !Number.isInteger(index) || index < 1 || index > 4)) {
  throw new Error('shards must contain unique indices between 1 and 4')
}
if (!values.local && [hyperdriveId, kvNamespaceId].some(id => /^([a-f0-9])\1{31}$/.test(id))) {
  throw new Error('Supply real provider IDs for live mode')
}

const output = resolve(values.output)
const worker = (role) => prefix + '-' + role
const service = (binding, role) => ({ binding, service: worker(role) })
const vars = { PUBLIC_URL: publicUrl, BETTER_AUTH_URL: publicUrl, DASHBOARD_URL: dashboardUrl }
const common = (role) => ({
  name: worker(role),
  main: relative(output, join(root, 'workers', role, 'src/index.ts')).split(sep).join('/'),
  compatibility_date: '2026-02-05',
  compatibility_flags: ['nodejs_compat'],
  workers_dev: false,
  preview_urls: false,
})

// This is the name contract in api/src/lib/queue/queues.ts.
const queueSuffixes = [
  ['WEBHOOK_QUEUE', 'webhook-triggers'],
  ['POLLING_QUEUE', 'polling-triggers'],
  ['LIFECYCLE_QUEUE', 'trigger-lifecycle'],
  ['RENEWAL_QUEUE', 'webhook-renewal'],
]
const producers = queueSuffixes.map(([binding, suffix]) => ({ binding, queue: prefix + '-' + suffix }))
const configs = new Map()
for (const index of [...shards].sort((a, b) => a - b)) configs.set('shard-' + index, common('shard-' + index))
configs.set('integration', common('integration'))
configs.set('execution', {
  ...common('execution'),
  vars,
  services: [service('INTEGRATION_WORKER', 'integration'), ...[...shards].sort((a, b) => a - b).map(index => service('SHARD_' + index, 'shard-' + index))],
  hyperdrive: [{ binding: 'HYPERDRIVE', id: hyperdriveId }],
  kv_namespaces: [{ binding: 'DEDUP_KV', id: kvNamespaceId }],
  r2_buckets: [{ binding: 'FILES_BUCKET', bucket_name: r2Bucket }],
  queues: {
    producers,
    consumers: producers.map(({ queue }) => ({ queue, max_batch_size: 10, max_batch_timeout: 1, max_retries: 2 })),
  },
})
configs.set('api-gateway', {
  ...common('api-gateway'),
  vars: { ALLOWED_ORIGINS: dashboardUrl },
  services: [service('EXECUTION_WORKER', 'execution'), service('INTEGRATION_WORKER', 'integration')],
})
await mkdir(output, { mode: 0o700 })
for (const [role, config] of configs) {
  await writeFile(join(output, role + '.json'), JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
}
console.log('Generated private Wrangler configuration in callee-first order: ' + [...configs.keys()].join(', '))

