import { afterEach, expect, it, vi } from 'vitest'
import { encryptObject } from '@weavz/core/crypto'
import { claimOAuth2Token, refreshOAuth2Token, OAuth2RefreshError } from '../../../packages/core/src/connections/oauth2'
const encryptionKey = '12345678901234567890123456789012'
async function db() { const row = { id: 'app', orgId: 'org', integrationName: 'test', clientId: 'client', clientSecret: await encryptObject('client-secret', encryptionKey), authUrl: null, tokenUrl: null, scope: null, extraParams: null, createdAt: new Date(), updatedAt: new Date() }; const chain = { from: () => chain, where: () => chain, orderBy: () => chain, limit: () => Promise.resolve([row]) }; return { select: () => chain } as any }
const config = { authUrl: 'https://example.com/authorize', tokenUrl: 'https://example.com/token', scope: [] } as any
const params = { integrationName: 'test', code: 'authorization-code', redirectUrl: 'https://example.com/callback' } as any
const value = { type: 'OAUTH2', access_token: 'old-access', refresh_token: 'refresh-secret', token_url: 'https://example.com/token', client_id: 'client', authorization_method: 'BODY', claimed_at: 0 } as any
afterEach(() => vi.restoreAllMocks())
it('rejects exchange 307 without reading the body or following redirects', async () => {
 const text = vi.fn(), json = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 307, ok: false, text, json } as any)
 await expect(claimOAuth2Token(await db(), encryptionKey, 'org', params, config)).rejects.toThrow('307')
 expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual' }); expect(f).toHaveBeenCalledTimes(1); expect(text).not.toHaveBeenCalled(); expect(json).not.toHaveBeenCalled()
})
it('does not expose provider exchange errors containing secrets', async () => {
 vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"error_description":"client-secret authorization-code"}', { status: 400 }))
 await expect(claimOAuth2Token(await db(), encryptionKey, 'org', params, config)).rejects.toThrow('OAuth2 token exchange failed: 400')
})
it('rejects refresh 308 without reading the body or following redirects', async () => {
 const json = vi.fn(), text = vi.fn(); const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 308, ok: false, text, json } as any)
 await expect(refreshOAuth2Token(value, await db(), encryptionKey, 'org', 'test')).rejects.toThrow('308')
 expect(f.mock.calls[0][1]).toMatchObject({ redirect: 'manual' }); expect(json).not.toHaveBeenCalled(); expect(text).not.toHaveBeenCalled()
})
it('preserves invalid_grant reauthentication while hiding provider error text', async () => {
 vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{"error":"invalid_grant","error_description":"refresh-secret"}', { status: 400 })).mockResolvedValueOnce(new Response('client-secret refresh-secret', { status: 503 }))
 let error: unknown
 try { await refreshOAuth2Token(value, await db(), encryptionKey, 'org', 'test') } catch (e) { error = e }
 expect(error).toBeInstanceOf(OAuth2RefreshError); expect((error as OAuth2RefreshError).isPermanent).toBe(true); expect((error as Error).message).not.toContain('refresh-secret')
 await expect(refreshOAuth2Token(value, await db(), encryptionKey, 'org', 'test')).rejects.toThrow('OAuth2 token refresh failed: 503')
})
