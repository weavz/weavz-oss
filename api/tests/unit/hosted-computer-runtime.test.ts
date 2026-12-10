import { afterEach, describe, expect, it } from 'vitest'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm, readFile, writeFile, symlink, mkdir, link, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHostedComputerRuntime, type DesktopExecutor, type OperationContext } from '../../../workers/computer-control/container/runtime'

const secret = 'runtime-private-capability-'.repeat(3)
const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
async function setup(execute: DesktopExecutor['execute'], now?: () => number) {
  let cancelled = 0
  const executor: DesktopExecutor = { execute, frame: async () => ({}), ready: async () => true,
    cancelAgentProcesses: async () => { cancelled++ }, exportWorkspace: async () => ({ version: 1, files: [] }), importWorkspace: async () => {} }
  const runtime = createHostedComputerRuntime({ secret, executor, now })
  runtime.server.listen(0, '127.0.0.1'); await once(runtime.server, 'listening')
  const base = `http://127.0.0.1:${(runtime.server.address() as AddressInfo).port}`
  const call = (path: string, value?: unknown, auth = secret) => fetch(base + path, { method: value === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, body: value === undefined ? undefined : JSON.stringify(value) })
  cleanups.push(() => runtime.close())
  const expiresAt = Date.now() + 60_000
  const authority = (value: unknown) => call('/authority', { authority: value, expiresAt })
  return { call, authority, expiresAt, cancelled: () => cancelled }
}

describe('hosted computer runtime control barrier', () => {
  it('cancels an active operation and rejects queued old-epoch effects before acknowledging takeover', async () => {
    let started!: () => void; const running = new Promise<void>(r => { started = r }); const effects: string[] = []
    const s = await setup(async (_op, params, context) => {
      if (params.text === 'blocked') {
        started()
        await new Promise<void>((resolve, reject) => { context.signal.addEventListener('abort', () => { effects.push('aborted'); reject(new Error('aborted')) }, { once: true }) })
      }
      context.assertActive(); effects.push(String(params.text)); return { completed: true }
    })
    expect((await s.authority({ handoffState: 'agent', epoch: 1 })).status).toBe(200)
    const first = s.call('/op', { actor: { kind: 'agent', epoch: 1 }, op: 'type', params: { text: 'blocked' } })
    await running
    const queued = s.call('/op', { actor: { kind: 'agent', epoch: 1 }, op: 'type', params: { text: 'queued' } })
    await new Promise(resolve => setTimeout(resolve, 20))
    const takeover = await s.authority({ handoffState: 'user', epoch: 2, controller: { id: 'human-a', expiresAt: Date.now() + 20_000 } })
    expect(takeover.status).toBe(200)
    expect((await first).ok).toBe(false); expect((await queued).status).toBe(409)
    expect(effects).toEqual(['aborted'])
    expect((await s.call('/op', { actor: { kind: 'human', epoch: 2, controllerId: 'human-b' }, op: 'type', params: { text: 'wrong' } })).status).toBe(409)
    expect((await s.call('/op', { actor: { kind: 'human', epoch: 2, controllerId: 'human-a' }, op: 'type', params: { text: 'human' } })).status).toBe(200)
    expect(effects).toEqual(['aborted', 'human'])
  })
  it('expires a human lease during a command and requires a new epoch to recover', async () => {
    let observed: OperationContext | undefined
    const s = await setup(async (_op, _params, context) => { observed = context; await new Promise<void>((resolve, reject) => context.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })); return {} })
    expect((await s.authority({ handoffState: 'user', epoch: 1, controller: { id: 'human', expiresAt: Date.now() + 100 } })).ok).toBe(true)
    const command = s.call('/op', { actor: { kind: 'human', epoch: 1, controllerId: 'human' }, op: 'wait', params: { milliseconds: 1000 } })
    expect((await command).ok).toBe(false)
    expect(observed?.signal.aborted).toBe(true)
    expect((await s.authority({ handoffState: 'user', epoch: 1, controller: { id: 'human', expiresAt: Date.now() + 20_000 } })).status).toBe(409)
    expect((await s.authority({ handoffState: 'paused', epoch: 2 })).ok).toBe(true)
  })
  it('authenticates every endpoint, prevents deadline extension, and validates input before execution', async () => {
    let calls = 0
    const s = await setup(async () => { calls++; return {} })
    expect((await s.call('/workspace/export', undefined, 'wrong')).status).toBe(401)
    expect((await s.authority({ handoffState: 'agent', epoch: 1 })).ok).toBe(true)
    expect((await s.call('/authority', { authority: { handoffState: 'agent', epoch: 2 }, expiresAt: Date.now() + 120_000 })).status).toBe(400)
    expect((await s.call('/op', { actor: { kind: 'agent', epoch: 1 }, op: 'click', params: { x: -1, y: 0 } })).status).toBe(400)
    expect((await s.call('/workspace/import', { version: 1, files: [] })).status).toBe(409)
    expect(calls).toBe(0)
  })
  it.each([0, 1000])('acknowledges only authenticated terminal revocation %ims after expiry, after cancelling work', async delay => {
    let clock = Date.now(), started!: () => void
    const running = new Promise<void>(resolve => { started = resolve })
    const effects: string[] = []
    const s = await setup(async (_op, params, context) => {
      if (params.text === 'running') {
        started()
        await new Promise<void>((_resolve, reject) => context.signal.addEventListener('abort', () => {
          effects.push('cancelled'); reject(new Error('cancelled'))
        }, { once: true }))
      }
      context.assertActive(); effects.push(String(params.text)); return {}
    }, () => clock)
    const revoked = { handoffState: 'revoked', epoch: 2 }
    expect((await s.call('/authority', { authority: revoked, expiresAt: clock - 1 })).status).toBe(400)
    expect((await s.authority({ handoffState: 'agent', epoch: 1 })).status).toBe(200)
    const command = s.call('/op', { actor: { kind: 'agent', epoch: 1 }, op: 'type', params: { text: 'running' } })
    await running
    const queued = s.call('/op', { actor: { kind: 'agent', epoch: 1 }, op: 'type', params: { text: 'queued' } })
    await new Promise(resolve => setTimeout(resolve, 20))
    clock = s.expiresAt + delay
    expect((await s.call('/authority', { authority: revoked, expiresAt: s.expiresAt }, 'wrong')).status).toBe(401)
    expect((await s.authority({ handoffState: 'revoked', epoch: 0 })).status).toBe(409)
    expect((await s.call('/authority', { authority: revoked, expiresAt: s.expiresAt + 60_000 })).status).toBe(400)
    for (const handoffState of ['agent', 'paused', 'user']) {
      expect((await s.authority({ handoffState, epoch: 2 })).status).toBe(400)
    }
    expect(effects).toEqual([])
    expect((await s.authority(revoked)).status).toBe(200)
    expect((await command).ok).toBe(false)
    expect((await queued).status).toBe(409)
    expect(effects).toEqual(['cancelled'])
    expect(s.cancelled()).toBe(2)
    expect((await s.call('/workspace/export')).status).toBe(200)
    expect((await s.call('/op', { actor: { kind: 'agent', epoch: 2 }, op: 'type', params: { text: 'late' } })).status).toBe(409)
    expect((await s.authority({ handoffState: 'agent', epoch: 3 })).status).toBe(400)
    expect((await s.call('/authority', { authority: { handoffState: 'agent', epoch: 3 }, expiresAt: clock + 60_000 })).status).toBe(400)
    expect((await s.call('/workspace/import', { version: 1, files: [] })).status).toBe(409)
    expect(effects).toEqual(['cancelled'])
  })
})

describe('hosted workspace persistence boundary', () => {
  const helper = resolve(import.meta.dirname, '../../../workers/computer-control/container/workspace.py')
  async function workspace() { const dir = await mkdtemp(join(tmpdir(), 'weavz-computer-files-')); cleanups.push(() => rm(dir, { recursive: true, force: true })); return dir }
  function run(root: string, operation: string, params: unknown) {
    // Only the test harness selects ROOT; the production helper always uses /workspace.
    return spawnSync('python3', ['-c', 'import importlib.util,sys,json,os; os.umask(0o077); s=importlib.util.spec_from_file_location("workspace",sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); m.ROOT=sys.argv[2]; print(json.dumps(m.execute(sys.argv[3],json.loads(sys.stdin.read()))))', helper, root, operation], { input: JSON.stringify(params), encoding: 'utf8' })
  }
  it('round-trips bounded binary files and rejects traversal/duplicate restore paths before writes', async () => {
    const source = await workspace(), destination = await workspace()
    await mkdir(join(source, 'nested')); await writeFile(join(source, 'nested', 'file.bin'), Buffer.from([0, 255, 1]))
    const exported = run(source, 'export', {}); expect(exported.status, exported.stderr).toBe(0)
    expect(run(destination, 'import', JSON.parse(exported.stdout)).status).toBe(0)
    expect(await readFile(join(destination, 'nested', 'file.bin'))).toEqual(Buffer.from([0, 255, 1]))
    expect((await stat(join(destination, 'nested', 'file.bin'))).mode & 0o777).toBe(0o660)
    expect((await stat(join(destination, 'nested'))).mode & 0o7777).toBe(0o2770)
    expect(run(destination, 'file_write', { path: '../escape', content: 'bad' }).status).not.toBe(0)
    expect(run(destination, 'import', { version: 1, files: [{ path: 'new', base64: 'b25l' }, { path: './new', base64: 'dHdv' }] }).status).not.toBe(0)
    expect(run(destination, 'file_read', { path: 'new' }).status).not.toBe(0)
  })
  it('refuses symlink directories, symlink files, hardlinks and oversized files', async () => {
    const root = await workspace(), outside = await workspace()
    await writeFile(join(outside, 'secret'), 'outside'); await symlink(outside, join(root, 'linked'))
    expect(run(root, 'file_write', { path: 'linked/secret', content: 'overwritten' }).status).not.toBe(0)
    expect(await readFile(join(outside, 'secret'), 'utf8')).toBe('outside')
    await symlink(join(outside, 'secret'), join(root, 'file-link'))
    expect(run(root, 'file_read', { path: 'file-link' }).status).not.toBe(0)
    await link(join(outside, 'secret'), join(root, 'hard-link'))
    expect(run(root, 'file_read', { path: 'hard-link' }).status).not.toBe(0)
    expect(run(root, 'export', {}).status).not.toBe(0)
    expect(run(outside, 'file_write', { path: 'large', content: 'x'.repeat(1024 * 1024 + 1) }).status).not.toBe(0)
  })
})
