/**
 * Integration Loading Performance Benchmarks
 *
 * Measures integration lazy loading performance (cold vs warm cache).
 * Target: <50ms P95 cold load, <5ms P95 warm load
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

describe('Integration Loading Performance', () => {
  beforeAll(async () => {
    const health = await fetch(`${BENCH_URL}/health`)
    if (!health.ok) throw new Error(`Deployment not reachable at ${BENCH_URL}`)
    console.log(`Benchmarking integration loading against ${BENCH_URL}`)

    // Create org
    const rand = Math.random().toString(36).substring(2, 8)
    const orgRes = await fetch(`${BENCH_URL}/api/v1/orgs`, {
      method: 'POST',
      headers: { 'X-Service-Key': SERVICE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Bench Org ${rand}`, slug: `bench-il-${rand}` }),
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

    // Warm cache
    for (const name of ['slack', 'gmail', 'google-sheets']) {
      await fetch(`${BENCH_URL}/api/v1/integrations/${name}`, { headers: headers() })
    }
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
    'Load Slack integration (warm cache)',
    async () => {
      await fetch(`${BENCH_URL}/api/v1/integrations/slack`, { headers: headers() })
    },
    { time: 5000 }
  )

  bench(
    'Load Gmail integration (warm cache)',
    async () => {
      await fetch(`${BENCH_URL}/api/v1/integrations/gmail`, { headers: headers() })
    },
    { time: 5000 }
  )

  bench(
    'Load Google Sheets integration (warm cache)',
    async () => {
      await fetch(`${BENCH_URL}/api/v1/integrations/google-sheets`, { headers: headers() })
    },
    { time: 5000 }
  )

  bench(
    'Execute preloaded integration action (HTTP)',
    async () => {
      await fetch(`${BENCH_URL}/api/v1/actions/execute`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          integrationName: 'http',
          actionName: 'send_request',
          input: { method: 'GET', url: 'https://httpbin.org/status/200' },
          workspaceId,
        }),
      })
    },
    { time: 10000 }
  )

  bench(
    'Execute custom integration action (datetime)',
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
})
