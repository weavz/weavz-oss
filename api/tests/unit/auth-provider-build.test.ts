import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  fetchAuthProviderSnapshot, pickPublicAuthProviders, readEmbeddedAuthSnapshot,
  AUTH_SNAPSHOT_START, AUTH_SNAPSHOT_END,
} from '../../../scripts/lib/auth-provider-snapshot.mjs'
import { verifyDashboardDeployment } from '../../../scripts/verify-dashboard-deployment.mjs'

const apiBase = 'https://platform.weavz.io'
const providers = { email: true, github: true, google: true, microsoft: true, apple: false }
const snapshot = () => ({ apiBase, providers, generatedAt: Date.now() })
const response = (data: unknown = providers, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

describe('public provider build snapshot and deployment guard', () => {
  it('fetches only the exact public endpoint without credentials, redirects or caches', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ ...providers, clientSecret: 'not-a-real-secret' }))
    const result = await fetchAuthProviderSnapshot(apiBase, fetcher)
    expect(result).toMatchObject({ apiBase, providers })
    expect(Object.keys(result!.providers)).toEqual(Object.keys(providers))
    expect(JSON.stringify(result)).not.toContain('not-a-real-secret')
    expect(fetcher).toHaveBeenCalledWith(`${apiBase}/api/v1/auth/providers`, expect.objectContaining({ credentials: 'omit', redirect: 'error', cache: 'no-store' }))
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBeUndefined()
    expect(fetcher.mock.calls[0][1].headers.Cookie).toBeUndefined()
  })

  it('does not make a build-time request for same-origin self hosting', async () => {
    const fetcher = vi.fn()
    expect(await fetchAuthProviderSnapshot('', fetcher)).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each(['https://platform.weavz.io/', 'https://user:pass@platform.weavz.io', 'https://platform.weavz.io/path', 'https://platform.weavz.io?token=fixture', 'file:///tmp/fixture', '/api'])('rejects an invalid API origin before fetching: %s', async (origin) => {
    const fetcher = vi.fn()
    await expect(fetchAuthProviderSnapshot(origin, fetcher)).rejects.toThrow('plain HTTP(S) origin')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each([null, [], {}, { ...providers, google: 'true' }])('rejects malformed availability data', async (body) => {
    expect(pickPublicAuthProviders(body)).toBeNull()
    await expect(fetchAuthProviderSnapshot(apiBase, vi.fn().mockResolvedValue(response(body)))).rejects.toThrow('five boolean')
  })

  it('rejects failed or non-JSON configuration responses', async () => {
    await expect(fetchAuthProviderSnapshot(apiBase, vi.fn().mockResolvedValue(response({}, 503)))).rejects.toThrow('HTTP 503')
    await expect(fetchAuthProviderSnapshot(apiBase, vi.fn().mockResolvedValue(new Response('<html>unavailable</html>')))).rejects.toThrow('valid JSON')
  })

  it('reads only one valid environment-bound JSON marker without evaluating script', () => {
    const value = snapshot()
    const html = `${AUTH_SNAPSHOT_START}${JSON.stringify(value)}${AUTH_SNAPSHOT_END}`
    expect(readEmbeddedAuthSnapshot(html, apiBase)).toEqual(value)
    expect(readEmbeddedAuthSnapshot(html, 'https://dev-platform.weavz.io')).toBeNull()
    expect(readEmbeddedAuthSnapshot(html + html, apiBase)).toBeNull()
    expect(readEmbeddedAuthSnapshot(`${AUTH_SNAPSHOT_START}globalThis.secret${AUTH_SNAPSHOT_END}`, apiBase)).toBeNull()
    expect(readEmbeddedAuthSnapshot(`${AUTH_SNAPSHOT_START}null${AUTH_SNAPSHOT_END}`, apiBase)).toBeNull()
  })

  it('requires the artifact flags to match the current target API before deployment', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'weavz-auth-deploy-'))
    try {
      await mkdir(directory, { recursive: true })
      const html = `<meta name="robots" content="noindex, follow" /><script>const apiBase = ${JSON.stringify(apiBase)};const initialSnapshot = ${AUTH_SNAPSHOT_START}${JSON.stringify(snapshot())}${AUTH_SNAPSHOT_END}</script>`
      await writeFile(path.join(directory, 'index.html'), html)
      await writeFile(path.join(directory, '_headers'), '/*\n  X-Robots-Tag: noindex, follow\n')
      await expect(verifyDashboardDeployment('production', directory, { fetcher: vi.fn().mockResolvedValue(response()) })).resolves.toBeUndefined()
      await expect(verifyDashboardDeployment('production', directory, { fetcher: vi.fn().mockResolvedValue(response({ ...providers, google: false })) })).rejects.toThrow('availability changed')
      await expect(verifyDashboardDeployment('development', directory, { fetcher: vi.fn() })).rejects.toThrow('dev-platform')
      await writeFile(path.join(directory, 'index.html'), html.replace(JSON.stringify(snapshot().providers), '{}'))
      await expect(verifyDashboardDeployment('production', directory, { fetcher: vi.fn() })).rejects.toThrow('missing its environment-matched')
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
