import { afterEach, expect, it, vi } from 'vitest'
import { encryptObject } from '@weavz/core/crypto'
import { generateAuthorizationUrl, claimOAuth2Token } from '../../../packages/core/src/connections/oauth2'
import { isOAuth2TokenExpired } from '../../../packages/core/src/types/connection'
import { sendfox } from '../../../packages/core/src/integrations/sendfox'
import { pushbullet } from '../../../packages/core/src/integrations/pushbullet'
const encryptionKey = '12345678901234567890123456789012'
async function db() { const row = { id: 'app', orgId: 'org', integrationName: 'test', clientId: 'client', clientSecret: await encryptObject('secret', encryptionKey), authUrl: null, tokenUrl: null, scope: null, extraParams: null, createdAt: new Date(), updatedAt: new Date() }; const chain = { from: () => chain, where: () => chain, orderBy: () => chain, limit: () => Promise.resolve([row]) }; return { select: () => chain } as any }
afterEach(() => vi.restoreAllMocks())
it.each([[sendfox, 'https://sendfox.com/oauth/authorize', 'https://sendfox.com/oauth/token'], [pushbullet, 'https://www.pushbullet.com/authorize', 'https://api.pushbullet.com/oauth2/token']])('builds scoped-provider authorization and exchanges code for %s', async (piece, authorize, tokenUrl) => {
 const config = piece.auth as any
 const result = await generateAuthorizationUrl(await db(), encryptionKey, 'org', { integrationName: 'test', redirectUrl: 'https://weavz.example/callback' } as any, config)
 const url = new URL(result.authorizationUrl); expect(url.origin + url.pathname).toBe(authorize); expect(url.searchParams.get('response_type')).toBe('code'); expect(url.searchParams.get('redirect_uri')).toBe('https://weavz.example/callback'); expect(url.searchParams.get('state')).toBeTruthy(); expect(url.searchParams.has('scope')).toBe(false)
 const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"access_token":"access","token_type":"Bearer"}'))
 const token = await claimOAuth2Token(await db(), encryptionKey, 'org', { integrationName: 'test', code: 'code', redirectUrl: 'https://weavz.example/callback' } as any, config)
 expect(f.mock.calls[0][0]).toBe(tokenUrl); const body = new URLSearchParams(f.mock.calls[0][1]?.body as string); expect(body.get('code')).toBe('code'); expect(body.get('client_secret')).toBe('secret'); expect(f.mock.calls[0][1]?.redirect).toBe('manual'); expect(token.access_token).toBe('access'); expect(isOAuth2TokenExpired(token)).toBe(false)
})
it('discloses broader OAuth account access', () => { expect(sendfox.auth?.description).toContain('beyond the actions'); expect(pushbullet.auth?.description).toContain('full access') })
