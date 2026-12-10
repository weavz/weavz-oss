import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'

const base = new URL(process.env.WEAVZ_SMOKE_URL ?? 'http://127.0.0.1:33873')
const serviceKey = process.env.WEAVZ_SMOKE_SERVICE_KEY
assert(serviceKey, 'Set WEAVZ_SMOKE_SERVICE_KEY for the disposable deployment')
if (base.protocol !== 'https:') {
  assert(['127.0.0.1', 'localhost'].includes(base.hostname), 'Use a loopback or HTTPS URL')
}
const access = process.env.CF_ACCESS_CLIENT_ID && process.env.CF_ACCESS_CLIENT_SECRET ? {
  'CF-Access-Client-Id': process.env.CF_ACCESS_CLIENT_ID,
  'CF-Access-Client-Secret': process.env.CF_ACCESS_CLIENT_SECRET,
} : {}
const run = 'oss-smoke-' + randomBytes(6).toString('hex')
let stage = 'startup'
let apiKey
let callback, orgId, workspaceId, triggerId
let webhookMessage
async function request(label, path, { method = 'GET', body, headers = {}, status = 200 } = {}) {
  stage = label
  const url = new URL(path, base)
  assert.equal(url.origin, base.origin)
  const res = await fetch(url, {
    method, headers: { ...access, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined, redirect: 'manual', signal: AbortSignal.timeout(30_000),
  })
  assert.equal(res.status, status, label + ' HTTP status')
  return res.json()
}
const report = (message) => console.log('PASS', message)
const auth = () => ({ Authorization: 'Bearer ' + apiKey })
async function runSmoke() {
  await request('health', '/health')
  orgId = (await request('create disposable org', '/api/v1/orgs', {
    method: 'POST', headers: { 'X-Service-Key': serviceKey }, body: { name: run, slug: run }, status: 201,
  })).org.id
  apiKey = (await request('create API key', '/api/v1/api-keys', {
    method: 'POST', headers: { 'X-Service-Key': serviceKey, 'X-Org-ID': orgId }, body: { name: run }, status: 201,
  })).plainKey
  assert(apiKey, 'Expected a newly created API key')
  workspaceId = (await request('create workspace', '/api/v1/workspaces', {
    method: 'POST', headers: auth(), body: { name: run, slug: run }, status: 201,
  })).workspace.id
  const externalId = run + '-user'
  await request('create end user', '/api/v1/end-users', {
    method: 'POST', headers: auth(), body: { workspaceId, externalId, displayName: externalId }, status: 201,
  })
  report('operator org, API key, workspace, and end user')
  await request('add built-in storage integration', '/api/v1/workspaces/' + workspaceId + '/integrations', {
    method: 'POST', headers: auth(), status: 201, body: {
      integrationName: 'storage', connectionStrategy: 'per_user',
      enabledActions: ['write_file', 'read_file', 'delete_file'], settings: { persistence: { scope: 'workspace' } },
    },
  })
  const server = (await request('create Tool Mode server', '/api/v1/mcp/servers', {
    method: 'POST', headers: auth(), status: 201,
    body: { workspaceId, endUserId: externalId, name: run, mode: 'TOOLS', createdBy: 'oss-smoke' },
  })).server
  const token = (await request('create Tool Mode token', '/api/v1/mcp/servers/' + server.id + '/oauth-tokens', {
    method: 'POST', headers: auth(), status: 201, body: { endUserId: externalId, scopes: ['mcp:tools'] },
  })).accessToken
  assert(token, 'Expected an MCP bearer token')
  const mcpHeaders = { Authorization: 'Bearer ' + token, Accept: 'application/json, text/event-stream' }
  let rpcId = 0
  async function rpc(method, params) {
    const result = await request('MCP ' + method, '/mcp/srv_' + server.id, {
      method: 'POST', headers: mcpHeaders, body: { jsonrpc: '2.0', id: ++rpcId, method, params },
    })
    assert(!result.error && !result.result?.isError, 'MCP RPC returned an error')
    return result.result
  }
  await rpc('initialize', {})
  const { tools } = await rpc('tools/list', {})
  const tool = (part) => {
    const found = tools.find((entry) => entry.name.endsWith('__' + part))
    assert(found, 'Expected advertised tool ' + part)
    return found.name
  }
  const path = run + '/proof.txt'
  await rpc('tools/call', { name: tool('write_file'), arguments: { path, content: run } })
  const read = await rpc('tools/call', { name: tool('read_file'), arguments: { path } })
  assert(JSON.stringify(read).includes(run), 'Read-back lacked the written proof')
  await rpc('tools/call', { name: tool('delete_file'), arguments: { path } })
  report('MCP Tool Mode discovery, storage write, read, and delete')

  callback = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/' + run) { res.writeHead(404).end(); return }
    try {
      let raw = ''
      for await (const chunk of req) { raw += chunk; if (raw.length > 64_000) throw Error('callback too large') }
      const payload = JSON.parse(raw)
      if (payload.integrationName === 'rocket-chat' && payload.triggerName === 'new_message') {
        webhookMessage = payload.data?.msg
      }
      res.writeHead(200).end()
    } catch {
      res.writeHead(400).end()
    }
  })
  await new Promise((resolve, reject) => callback.once('error', reject).listen(0, process.env.WEAVZ_SMOKE_CALLBACK_BIND ?? '127.0.0.1', resolve))
  const address = process.env.WEAVZ_SMOKE_CALLBACK_HOST ?? '127.0.0.1'
  const callbackUrl = new URL('/' + run, 'http://' + address + ':' + callback.address().port).href
  const trigger = (await request('enable disposable webhook trigger', '/api/v1/triggers/enable', {
    method: 'POST', headers: auth(), status: 201,
    body: { integrationName: 'rocket-chat', triggerName: 'new_message', workspaceId, callbackUrl, input: {} },
  })).triggerSource
  triggerId = trigger.id
  const webhookPath = new URL(trigger.webhookUrl).pathname
  await request('enqueue disposable webhook', webhookPath, {
    method: 'POST', body: { _id: run, rid: 'test-room', msg: run, u: { username: 'private-smoke' } },
  })
  stage = 'receive queued webhook callback'
  for (let attempt = 0; attempt < 25 && webhookMessage !== run; attempt++) await sleep(1_000)
  assert.equal(webhookMessage === run, true, 'Timed out waiting for the test event to traverse the queue')
  report('queued trigger and matching callback')
}
try {
  await runSmoke()
} catch (error) {
  process.exitCode = 1
  console.error('FAIL', stage, error instanceof Error ? error.message : 'unknown error')
} finally {
  try {
    if (triggerId) await request('disable disposable webhook trigger', '/api/v1/triggers/disable', {
      method: 'POST', headers: auth(), body: { triggerSourceId: triggerId },
    })
  } catch {
    process.exitCode = 1
    console.error('FAIL disabling the disposable trigger; teardown must cover this test workspace')
  }
  if (callback) await new Promise((resolve) => callback.close(resolve))
}

