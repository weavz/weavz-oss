import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it('runs the actual provider request in workerd and rejects a redirect', async () => {
  // Stub only integration metadata; the imported API Ninjas request code remains real.
  const bundled = await build({
    stdin: {
      contents: `import { apiNinjas } from './packages/core/src/integrations/api-ninjas/index.ts';
        export default { async fetch(request) {
          const redirected = new URL(request.url).pathname === '/redirect';
          globalThis.fetch = async (url, init) => {
            const built = new Request(url, init);
            if (built.redirect !== 'manual') throw new Error('Unexpected redirect mode');
            return new Response(redirected ? 'do not parse' : '{}', { status: redirected ? 302 : 200 });
          };
          try {
            await apiNinjas.getAction('get_timezone').run({ auth: { type: 'SECRET_TEXT', secret_text: 'key' }, propsValue: { timezone: 'UTC' } });
            return new Response('success');
          } catch (error) { return new Response(error.message); }
        } }`,
      resolveDir: resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), loader: 'ts', sourcefile: 'worker-test.ts',
    },
    plugins: [{ name: 'metadata-stubs', setup(b) {
      b.onResolve({ filter: /^@activepieces\/(pieces-framework|shared)$/ }, () => ({ path: 'metadata', namespace: 'test' }))
      b.onResolve({ filter: /^\.\.\/auth-helpers$/ }, () => ({ path: 'auth', namespace: 'test' }))
      b.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({ contents: path === 'auth'
        ? `export const secretTextValue = auth => auth.secret_text;`
        : `export const createAction = x => x; export const createPiece = x => ({getAction: n => x.actions.find(a => a.name === n)}); export const PieceAuth = {SecretText: x => x}; export const PieceCategory = {}; export const Property = new Proxy({}, {get: () => x => x});`, loader: 'js' }))
    } }],
    bundle: true, platform: 'browser', format: 'esm', write: false,
  })
  const mf = new Miniflare({ modules: true, compatibilityDate: '2026-02-05', script: bundled.outputFiles[0].text })
  try {
    expect(await (await mf.dispatchFetch('http://localhost/success')).text()).toBe('success')
    expect(await (await mf.dispatchFetch('http://localhost/redirect')).text()).toBe('Provider request redirected.')
  } finally { await mf.dispose() }
}, 30000)

it('does not send credentials to a real local redirect target in workerd', async () => {
  const { createServer } = await import('node:http')
  const { once } = await import('node:events')
  let originalRequests = 0
  let redirectRequests = 0
  let originalKey: string | undefined
  const target = createServer((_req, res) => { redirectRequests++; res.writeHead(200); res.end('{}') })
  target.listen(0, '127.0.0.1')
  await once(target, 'listening')
  const targetPort = (target.address() as { port: number }).port
  const origin = createServer((req, res) => {
    originalRequests++
    originalKey = req.headers['x-api-key'] as string | undefined
    res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/capture` })
    res.end('must not be consumed')
  })
  origin.listen(0, '127.0.0.1')
  await once(origin, 'listening')
  const originPort = (origin.address() as { port: number }).port
  let mf: Miniflare | undefined
  try {
    const bundled = await build({
      stdin: {
        contents: `import { apiNinjas } from './packages/core/src/integrations/api-ninjas/index.ts';
          export default { async fetch() {
            const outbound = globalThis.fetch;
            globalThis.fetch = (url, init) => {
              const u = new URL(url);
              return outbound('http://127.0.0.1:${originPort}' + u.pathname + u.search, init);
            };
            try {
              await apiNinjas.getAction('get_timezone').run({ auth: { type: 'SECRET_TEXT', secret_text: 'local-test-key' }, propsValue: { timezone: 'UTC' } });
              return new Response('unexpected success');
            } catch (error) { return new Response(error.message); }
          } }`,
        resolveDir: resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), loader: 'ts', sourcefile: 'outbound-worker-test.ts',
      },
      plugins: [{ name: 'metadata-stubs', setup(b) {
        b.onResolve({ filter: /^@activepieces\/(pieces-framework|shared)$/ }, () => ({ path: 'metadata', namespace: 'test' }))
        b.onResolve({ filter: /^\.\.\/auth-helpers$/ }, () => ({ path: 'auth', namespace: 'test' }))
        b.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({ contents: path === 'auth'
          ? `export const secretTextValue = auth => auth.secret_text;`
          : `export const createAction = x => x; export const createPiece = x => ({getAction: n => x.actions.find(a => a.name === n)}); export const PieceAuth = {SecretText: x => x}; export const PieceCategory = {}; export const Property = new Proxy({}, {get: () => x => x});`, loader: 'js' }))
      } }],
      bundle: true, platform: 'browser', format: 'esm', write: false,
    })
    mf = new Miniflare({ modules: true, compatibilityDate: '2026-02-05', script: bundled.outputFiles[0].text })
    expect(await (await mf.dispatchFetch('http://localhost/')).text()).toBe('Provider request redirected.')
    expect(originalRequests).toBe(1)
    expect(originalKey).toBe('local-test-key')
    expect(redirectRequests).toBe(0)
  } finally {
    await mf?.dispose()
    await Promise.all([
      new Promise<void>((done, reject) => origin.close((error) => error ? reject(error) : done())),
      new Promise<void>((done, reject) => target.close((error) => error ? reject(error) : done())),
    ])
  }
}, 30000)
