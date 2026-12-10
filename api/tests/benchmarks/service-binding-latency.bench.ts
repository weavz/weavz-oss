/**
 * Service Binding Latency Benchmarks
 *
 * Measures overhead of cross-worker communication via Service Bindings.
 * Target: <5ms P99 Service Binding overhead
 *
 * Usage:
 *   BENCH_URL=https://dev-platform.weavz.io SK=<key> npx vitest bench --run
 */

import { bench, describe, beforeAll, afterAll } from 'vitest'

// Note: Cannot use BASE_URL — Vite/Vitest intercepts process.env.BASE_URL and replaces with '/'
const BENCH_URL = (process.env.BENCH_URL || 'http://localhost:8787').replace(/\/$/, '')
const SERVICE_KEY = process.env.SK || process.env.SERVICE_KEY || 'local-test-service-key-12345'

let orgId = ''
let workspaceId = ''

function headers(): Record<string, string> {
  return {
    'X-Service-Key': SERVICE_KEY,
    'X-Org-ID': orgId,
    'Content-Type': 'application/json',
  }
}

describe('Service Binding Latency', () => {
  beforeAll(async () => {
    const health = await fetch(`${BENCH_URL}/health`)
    if (!health.ok) throw new Error(`Deployment not reachable at ${BENCH_URL}`)
    console.log(`Benchmarking service binding latency against ${BENCH_URL}`)

    // Create org
    const rand = Math.random().toString(36).substring(2, 8)
    const orgRes = await fetch(`${BENCH_URL}/api/v1/orgs`, {
      method: 'POST',
      headers: { 'X-Service-Key': SERVICE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Bench Org ${rand}`, slug: `bench-sbl-${rand}` }),
    })
    if (!orgRes.ok) throw new Error(`Failed to create org: ${orgRes.status} ${await orgRes.text()}`)
    const orgData = await orgRes.json() as any
    orgId = orgData.org.id
    console.log(`Created org: ${orgId}`)

    // Create workspace
    const wsRes = await fetch(`${BENCH_URL}/api/v1/workspaces`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ name: 'Bench WS', slug: `bench-ws-${rand}` }),
    })
    if (!wsRes.ok) throw new Error(`Failed to create workspace: ${wsRes.status} ${await wsRes.text()}`)
    const wsData = await wsRes.json() as any
    workspaceId = wsData.workspace.id
    console.log(`Created workspace: ${workspaceId}`)
  })

  afterAll(async () => {
    if (orgId) {
      await fetch(`${BENCH_URL}/api/v1/orgs/${orgId}`, {
        method: 'DELETE',
        headers: { 'X-Service-Key': SERVICE_KEY, 'X-Org-ID': orgId },
      })
      console.log(`Cleaned up org: ${orgId}`)
    }
  })

  bench(
    'Integration metadata fetch (Gateway -> Integration Worker)',
    async () => {
      await fetch(`${BENCH_URL}/api/v1/integrations/slack`, { headers: headers() })
    },
    { time: 5000 }
  )

  bench(
    'Action execution (Gateway -> Execution Worker)',
    async () => {
      await fetch(`${BENCH_URL}/api/v1/actions/execute`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          integrationName: 'datetime',
          actionName: 'parse_date',
          input: { dateString: '2024-01-01T00:00:00Z', timezone: 'UTC' },
          workspaceId,
        }),
      })
    },
    { time: 5000 }
  )

  bench(
    'List integrations (metadata only)',
    async () => {
      await fetch(`${BENCH_URL}/api/v1/integrations`, { headers: headers() })
    },
    { time: 5000 }
  )

  bench(
    'HTTP integration action (simple)',
    async () => {
      await fetch(`${BENCH_URL}/api/v1/actions/execute`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          integrationName: 'http',
          actionName: 'send_request',
          input: { method: 'GET', url: 'https://httpbin.org/get' },
          workspaceId,
        }),
      })
    },
    { time: 10000 }
  )
})
