import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import path from 'node:path'

// Actual installed SDK + SQLite-backed Workerd scheduling. Only the native
// paid container is substituted; no outbound network or paid resource exists.
describe('prepaid sandbox native lifecycle', () => {
  let mf: Miniflare
  beforeAll(async () => {
    const bundle = await build({
      stdin: { resolveDir: path.resolve(__dirname, '../../..'), loader: 'ts', contents: `
        import { PrepaidSandbox, withPrepaidSandbox } from './workers/shared/prepaid-sandbox';
        import { CodeInterpreter } from '@cloudflare/sandbox';
        const nativeStates=new Map();
        export class Probe extends PrepaidSandbox {
          fake;
          constructor(ctx,env) {
            const fake=nativeStates.get(ctx.id.toString())||{running:env.LEGACY_RUNNING===true,starts:0,kills:0,failKill:false,stopDelayMs:0,stallConcurrentStop:false,failLeaseWrites:false,failInitialWrite:env.LEGACY_WRITE_FAILURE===true,
              start(){this.starts++;this.running=true},
              async destroy(){const call=++this.kills;if(this.stallConcurrentStop&&call>1)return new Promise(()=>{});if(this.stopDelayMs)await new Promise(r=>setTimeout(r,this.stopDelayMs));if(this.failKill)throw new Error('fixture native stop failed');this.running=false},
              monitor(){return new Promise(()=>{})},
              getTcpPort(){return {fetch:async()=>new Response('ok')}},
            };
            nativeStates.set(ctx.id.toString(),fake);
            const storage=ctx.storage;
            Object.defineProperty(ctx,'storage',{configurable:true,value:new Proxy(storage,{get(target,key){
              if(key==='put')return (...args)=>{if(args[0]==='weavz:prepaid-lease:v1'&&(fake.failLeaseWrites||fake.failInitialWrite)){fake.failLeaseWrites=false;fake.failInitialWrite=false;throw new Error('fixture durable lease write failed')}return target.put(...args)};
              const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
            }})});
            Object.defineProperty(ctx,'container',{value:fake,configurable:true});
            super(ctx,env);this.fake=fake;
          }
          async onStart() {}
          async launch(delay=0){if(delay)await new Promise(r=>setTimeout(r,delay));await this.start();return this.snapshot()}
          async hangingSdk(){const interpreter=new CodeInterpreter({runCodeStream:()=>new Promise(()=>{})});return interpreter.runCode('while True: pass',{context:{id:'fixture'},language:'python',timeout:1})}
          async busyPulse(){for(let i=0;i<50;i++){this.renewActivityTimeout();await new Promise(resolve=>setTimeout(resolve,25))}}
          async setFailure(value){this.fake.failKill=value}
          async setStopDelay(delayMs,stallConcurrent=false){this.fake.stopDelayMs=delayMs;this.fake.stallConcurrentStop=stallConcurrent}
          async setWriteFailure(){this.fake.failLeaseWrites=true}
          async storedLease(){return this.ctx.storage.get('weavz:prepaid-lease:v1')}
          snapshot(){return {starts:this.fake.starts,kills:this.fake.kills,running:this.fake.running}}
        }
        export class LegacyProbe extends Probe {constructor(ctx,env){super(ctx,{...env,LEGACY_RUNNING:true})}}
        export class LegacyFailureProbe extends Probe {constructor(ctx,env){super(ctx,{...env,LEGACY_RUNNING:true,LEGACY_WRITE_FAILURE:true})}}
        export default {async fetch(request,env){
          const body=await request.json();const ns=body.name==='legacy'?env.LEGACY:body.name==='legacy-failure'?env.LEGACY_FAILURE:env.PROBE;const stub=ns.get(ns.idFromName(body.name));
          try{
            if(body.method==='managed-hang')return Response.json(await withPrepaidSandbox(ns,body.name,body.args[1]||300000,body.args[0],async sandbox=>{await sandbox.launch();return sandbox.hangingSdk()}));
            return Response.json(await stub[body.method](...(body.args||[]))??{ok:true});
          }
          catch(error){return Response.json({error:error.message,...(error.lease?{lease:error.lease}:{})}, {status:409})}
        }};
      ` },
      bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', minify: true,
      external: ['cloudflare:workers', 'node:*'], logLevel: 'silent',
    })
    mf = new Miniflare({ modules: [{ type: 'ESModule', path: 'worker.js', contents: bundle.outputFiles[0].text }],
      compatibilityDate: '2026-02-05', compatibilityFlags: ['nodejs_compat'], durableObjects: { PROBE: { className: 'Probe', useSQLite: true }, LEGACY: { className: 'LegacyProbe', useSQLite: true }, LEGACY_FAILURE: { className: 'LegacyFailureProbe', useSQLite: true } },
      outboundService: () => { throw new Error('No outbound requests permitted') },
    })
    await mf.ready
  })
  afterAll(async () => { await mf?.dispose() })
  async function rpc(name: string, method: string, ...args: unknown[]) {
    const response = await mf.dispatchFetch('http://fixture', { method: 'POST', body: JSON.stringify({ name, method, args }) })
    const body = await response.json() as Record<string, unknown>
    return { status: response.status, body }
  }
  const lease = (name: string, duration = 400) => ({ id: name, sandboxId: name, reservedAt: Date.now(), expiresAt: Date.now() + duration, persistent: true })

  it('fences the real SDK native start before any prepaid lease exists', async () => {
    expect((await rpc('unpaid', 'launch')).status).toBe(409)
    expect((await rpc('unpaid', 'snapshot')).body.starts).toBe(0)
  })
  it('native-stops a never-ending installed SDK code call at its durable deadline', async () => {
    const l = lease('hung', 250)
    expect((await rpc('hung', 'beginPrepaidLease', l)).status).toBe(200)
    expect((await rpc('hung', 'launch')).status).toBe(200)
    // HTTP caller disappearing does not revoke the durable watchdog.
    const hung = rpc('hung', 'hangingSdk').catch(() => undefined)
    await new Promise(resolve => setTimeout(resolve, 1500))
    expect((await rpc('hung', 'snapshot')).body).toMatchObject({ starts: 1, running: false })
    expect((await rpc('hung', 'prepaidLeaseState', l.id)).body.stoppedAt).toEqual(expect.any(Number))
    void hung
  })
  it('returns a matching native-stop proof when the HTTP operation itself never completes', async () => {
    const l = lease('managed-hang', 250)
    const result = await rpc('managed-hang', 'managed-hang', l)
    expect(result.status).toBe(409)
    expect(result.body.lease).toMatchObject({ id: l.id, expiresAt: l.expiresAt, stoppedAt: expect.any(Number) })
    expect((await rpc('managed-hang', 'snapshot')).body.running).toBe(false)
  })
  it('coalesces concurrent timeout stops into one native destroy and one canonical durable proof', async () => {
    const l = lease('concurrent-stops', 30_000)
    await rpc(l.id, 'beginPrepaidLease', l)
    // A second native destroy can hang independently even after the first
    // confirms stop. Both callers must join the same bounded kill instead.
    await rpc(l.id, 'setStopDelay', 250, true)
    const pending = Promise.all([rpc(l.id, 'managed-hang', l, 100), rpc(l.id, 'managed-hang', l, 100)])
    const started = Date.now()
    while (!(await rpc(l.id, 'snapshot')).body.kills) {
      if (Date.now() - started > 2000) throw new Error('Native stop did not begin')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    const foreign = await rpc(l.id, 'stopPrepaidLease', 'another-generation')
    expect(foreign.status).toBe(409)
    expect(foreign.body.lease).toBeUndefined()
    const results = await pending
    const stored = (await rpc(l.id, 'storedLease')).body
    expect(stored).toMatchObject({ id: l.id, stoppedAt: expect.any(Number) })
    for (const result of results) {
      expect(result.status).toBe(409)
      expect(result.body.lease).toEqual({ id: l.id, expiresAt: l.expiresAt, stoppedAt: stored.stoppedAt })
    }
    expect((await rpc(l.id, 'snapshot')).body).toMatchObject({ kills: 1, running: false })
    expect((await rpc(l.id, 'beginPrepaidLease', { ...l, id: 'replacement-generation' })).status).toBe(409)
  })
  it('withholds proof for every coalesced failed kill, fences starts, and permits a later successful retry', async () => {
    const l = lease('concurrent-failed-stop', 30_000)
    await rpc(l.id, 'beginPrepaidLease', l)
    await rpc(l.id, 'setStopDelay', 250)
    await rpc(l.id, 'setFailure', true)
    const results = await Promise.all([rpc(l.id, 'managed-hang', l, 100), rpc(l.id, 'managed-hang', l, 100)])
    for (const result of results) {
      expect(result.status).toBe(409)
      expect(result.body.lease).toEqual({ id: l.id, expiresAt: l.expiresAt })
    }
    expect((await rpc(l.id, 'snapshot')).body).toMatchObject({ kills: 1, running: true })
    expect((await rpc(l.id, 'launch')).status).toBe(409)
    await rpc(l.id, 'setFailure', false)
    const retry = await rpc(l.id, 'stopPrepaidLease', l.id)
    expect(retry.body).toMatchObject({ id: l.id, expiresAt: l.expiresAt, stoppedAt: expect.any(Number) })
    expect((await rpc(l.id, 'snapshot')).body).toMatchObject({ kills: 2, running: false })
    expect((await rpc(l.id, 'stopPrepaidLease', 'another-generation')).status).toBe(409)
  })
  it('honors a shorter foreground timeout inside an existing prepaid lifetime', async () => {
    const l = lease('short-cell', 5000)
    const started = Date.now()
    const result = await rpc(l.id, 'managed-hang', l, 100)
    expect(result.status).toBe(409)
    expect(Date.now() - started).toBeLessThan(2000)
    expect(result.body.lease).toMatchObject({ id: l.id, stoppedAt: expect.any(Number) })
  })
  it('uses an SDK-valid operational generation for a full-length logical sandbox ID', async () => {
    const result = await rpc('a'.repeat(63), 'managed-hang', undefined, 150)
    expect(result.status).toBe(409)
    expect(result.body.lease).toMatchObject({ stoppedAt: expect.any(Number) })
  })
  it('accepts the fixed-length physical generation used by persistent reservations', async () => {
    const id = crypto.randomUUID()
    const name = `weavz-lease-${id.replace(/-/g, '')}`
    const now = Date.now()
    const result = await rpc(name, 'managed-hang', { id, sandboxId: name, reservedAt: now, expiresAt: now + 150, persistent: true })
    expect(name.length).toBeLessThanOrEqual(63)
    expect(result.body.lease).toMatchObject({ id, stoppedAt: expect.any(Number) })
  })
  it('does not slide the native deadline when installed SDK busy activity keeps renewing idle time', async () => {
    const l = lease('busy-runtime', 250)
    await rpc(l.id, 'beginPrepaidLease', l)
    await rpc(l.id, 'launch')
    await rpc(l.id, 'busyPulse')
    expect((await rpc(l.id, 'snapshot')).body.running).toBe(false)
    expect((await rpc(l.id, 'prepaidLeaseState', l.id)).body.stoppedAt).toEqual(expect.any(Number))
  })
  it('rejects delayed provisioning after expiry and cannot slide a generation', async () => {
    const l = lease('late', 150)
    expect((await rpc('late', 'beginPrepaidLease', l)).status).toBe(200)
    expect((await rpc('late', 'launch', 300)).status).toBe(409)
    expect((await rpc('late', 'snapshot')).body).toMatchObject({ starts: 0, running: false })
    expect((await rpc('late', 'beginPrepaidLease', { ...l, expiresAt: Date.now() + 1000 })).status).toBe(409)
    expect((await rpc('late', 'beginPrepaidLease', lease('replacement'))).status).toBe(409)
  })
  it('holds a failed stop terminal, retries kill and never permits another start', async () => {
    const l = lease('failure', 2000)
    await rpc('failure', 'beginPrepaidLease', l)
    await rpc('failure', 'launch')
    await rpc('failure', 'setFailure', true)
    expect((await rpc('failure', 'stopPrepaidLease', l.id)).status).toBe(409)
    expect((await rpc('failure', 'prepaidLeaseState', l.id)).body.stoppedAt).toBeUndefined()
    expect((await rpc('failure', 'launch')).status).toBe(409)
    await rpc('failure', 'setFailure', false)
    await new Promise(resolve => setTimeout(resolve, 1800))
    expect((await rpc('failure', 'snapshot')).body.running).toBe(false)
    expect((await rpc('failure', 'prepaidLeaseState', l.id)).body.stoppedAt).toEqual(expect.any(Number))
  })
  it('reuses only the exact active lease without extending its expiry', async () => {
    const l = lease('reuse', 3000)
    const first = await rpc('reuse', 'beginPrepaidLease', l)
    const repeat = await rpc('reuse', 'beginPrepaidLease', l)
    expect(repeat).toEqual(first)
    expect((await rpc('reuse', 'stopPrepaidLease', 'foreign-id')).status).toBe(409)
    expect((await rpc('reuse', 'stopPrepaidLease', l.id)).body.stoppedAt).toEqual(expect.any(Number))
  })
  it('keeps native start fenced after failed admission persistence and durably retries', async () => {
    const l = lease('write-failure', 5000)
    await rpc('write-failure', 'setWriteFailure')
    expect((await rpc('write-failure', 'beginPrepaidLease', l)).status).toBe(409)
    expect((await rpc('write-failure', 'launch')).status).toBe(409)
    expect((await rpc('write-failure', 'snapshot')).body.starts).toBe(0)
    expect((await rpc('write-failure', 'beginPrepaidLease', l)).status).toBe(200)
    expect((await rpc('write-failure', 'storedLease')).body).toMatchObject(l)
    expect((await rpc('write-failure', 'launch')).status).toBe(200)
    await rpc('write-failure', 'stopPrepaidLease', l.id)
  })
  it('attempts native kill during a terminal-write outage and withholds refund proof until retry commits', async () => {
    const l = lease('stop-write-failure', 5000)
    await rpc(l.id, 'beginPrepaidLease', l)
    await rpc(l.id, 'launch')
    await rpc(l.id, 'setWriteFailure')
    expect((await rpc(l.id, 'stopPrepaidLease', l.id)).status).toBe(409)
    expect((await rpc(l.id, 'snapshot')).body.running).toBe(false)
    expect((await rpc(l.id, 'prepaidLeaseState', l.id)).body.stoppedAt).toBeUndefined()
    expect((await rpc(l.id, 'launch')).status).toBe(409)
    await new Promise(resolve => setTimeout(resolve, 1500))
    expect((await rpc(l.id, 'prepaidLeaseState', l.id)).body.stoppedAt).toEqual(expect.any(Number))
  })
  it('retires existing unleased native instances without adopting their processes', async () => {
    await rpc('legacy', 'snapshot')
    expect((await rpc('legacy', 'beginPrepaidLease', lease('new-customer'))).status).toBe(409)
    await new Promise(resolve => setTimeout(resolve, 1500))
    expect((await rpc('legacy', 'snapshot')).body.running).toBe(false)
    expect((await rpc('legacy', 'launch')).status).toBe(409)
  })
  it('attempts legacy native stop even when its first durable tombstone cannot be written', async () => {
    expect((await rpc('legacy-failure', 'snapshot')).status).toBe(409)
    expect((await rpc('legacy-failure', 'snapshot')).body.running).toBe(false)
    expect((await rpc('legacy-failure', 'launch')).status).toBe(409)
  })
})
