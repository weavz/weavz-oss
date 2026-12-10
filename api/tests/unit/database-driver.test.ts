import { describe, expect, it, vi } from 'vitest'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reserveUsage } from '@weavz/core/billing'
import { createPersistenceHelpers } from '../../src/lib/actions/persistence'
import { createMockDb, createMockRuntime } from '../helpers'

describe.each([
  { driver: 'Postgres.js', result: (rows: unknown[]) => rows },
  { driver: 'node-postgres', result: (rows: unknown[]) => ({ rows, rowCount: rows.length }) },
])('$driver raw SQL compatibility', ({ result }) => {
  it('denies exhausted usage and returns the actual reserved usage', async () => {
    const db = createMockDb()
    db.execute = vi.fn().mockResolvedValueOnce(result([])).mockResolvedValueOnce(result([{ action_executions: 7 }]))
    await expect(reserveUsage(db, 'org', 'actionExecutions', 10)).resolves.toEqual({ reserved: false, current: 10 })
    await expect(reserveUsage(db, 'org', 'actionExecutions', 10)).resolves.toEqual({ reserved: true, current: 7 })
  })

  it('rejects a KV write when the atomic insert returns no rows', async () => {
    const runtime = createMockRuntime({ selectResult: [{ total: 100, existing: 0, extraKvEntries: 0 }] })
    await runtime.cache.set('plan:org', 'free', 300)
    runtime.db.execute = vi.fn().mockResolvedValueOnce(result([])).mockResolvedValueOnce(result([{ id: 'entry' }]))
    const { __kvStore } = createPersistenceHelpers({ runtime, orgId: 'org', workspaceId: 'workspace', endUserId: 'end-user', integrationName: 'kv-store', billingEnabled: true })
    await expect(__kvStore.put('key', { value: 1 })).rejects.toThrow('KV store quota exceeded')
    await expect(__kvStore.put('key', { value: 1 })).resolves.toBeUndefined()
  })
})

describe('Cloudflare bundled transaction safety', () => {
  it('pins the supported pg version used by the Cloudflare adapter and Drizzle', async () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url))
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
    expect(lock.packages['node_modules/pg'].version).toBe(manifest.overrides.pg)
    const nested = lock.packages['packages/core/node_modules/pg']
    if (nested) expect(nested.version).toBe(manifest.overrides.pg)
    expect(manifest.overrides.pg).toBe('8.23.1')
  })

  it('checks out one client and releases it after commit and rollback when minified', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'weavz-pg-transaction-'))
    try {
      const outfile = join(dir, 'transaction.cjs')
      const root = fileURLToPath(new URL('../../../', import.meta.url))
      const bundle = await build({
        absWorkingDir: root,
        stdin: {
          resolveDir: fileURLToPath(new URL('../../../', import.meta.url)),
          sourcefile: 'transaction-proof.ts',
          loader: 'ts',
          contents: `
            import {createCfDb} from './packages/core/src/db/client-cloudflare.ts';
            import {sql} from 'drizzle-orm';
            import {withEndUserAdmission} from './api/src/lib/end-users/ensure-external.ts';
            (async () => {
              const db = createCfDb('postgres://unused@localhost/unused');
              const calls = [];
              let connection = 0;
              db.$client.connect = async () => {
                const id = ++connection;
                calls.push(['connect', id]);
                return {
                  query: async query => {calls.push(['client', id, query.text]); return {rows: []}},
                  release: () => calls.push(['release', id]),
                };
              };
              db.$client.query = async query => {throw new Error('Transaction used pool.query instead of a pinned client')};
              await db.transaction(async tx => {
                await tx.execute(sql.raw('select 1'));
                await tx.transaction(async inner => {await inner.execute(sql.raw('select 3'))});
              });
              try {
                await db.transaction(async tx => {await tx.execute(sql.raw('select 2')); throw new Error('abort')});
              } catch (error) {if (error.message !== 'abort') throw error}
              await withEndUserAdmission(db, 'test-org', async tx => {await tx.execute(sql.raw('select 4'))});
              try {
                await withEndUserAdmission(db, 'test-org', async () => {throw new Error('admission abort')});
              } catch (error) {if (error.message !== 'admission abort') throw error}
              console.log(JSON.stringify(calls));
            })().catch(error => {console.error(error); process.exitCode = 1});
          `,
        },
        outfile,
        bundle: true,
        platform: 'node',
        target: 'node22',
        format: 'cjs',
        minify: true,
        metafile: true,
        logLevel: 'silent',
      })
      const drivers = new Set(Object.keys(bundle.metafile!.inputs).flatMap(path => {
        const index = path.indexOf('node_modules/pg/')
        return index < 0 ? [] : [resolve(root, path.slice(0, index), 'node_modules/pg')]
      }))
      expect(drivers.size).toBe(1)
      const driver = JSON.parse(await readFile(join([...drivers][0], 'package.json'), 'utf8'))
      expect(driver.version).toBe('8.23.1')
      const calls = JSON.parse(execFileSync(process.execPath, [outfile], { encoding: 'utf8' }))
      expect(calls).toEqual([
        ['connect', 1], ['client', 1, 'begin'], ['client', 1, 'select 1'],
        ['client', 1, 'savepoint sp1'], ['client', 1, 'select 3'], ['client', 1, 'release savepoint sp1'],
        ['client', 1, 'commit'], ['release', 1],
        ['connect', 2], ['client', 2, 'begin'], ['client', 2, 'select 2'], ['client', 2, 'rollback'], ['release', 2],
        ['connect', 3], ['client', 3, 'begin isolation level read committed'],
        ['client', 3, 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))'],
        ['client', 3, 'select 4'], ['client', 3, 'commit'], ['release', 3],
        ['connect', 4], ['client', 4, 'begin isolation level read committed'],
        ['client', 4, 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))'],
        ['client', 4, 'rollback'], ['release', 4],
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
