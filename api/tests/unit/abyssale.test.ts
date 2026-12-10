import { afterEach, describe, expect, it, vi } from 'vitest'
import { abyssale } from '../../../packages/core/src/integrations/abyssale'

afterEach(() => vi.unstubAllGlobals())

describe('Abyssale actions', () => {
  it('uses the provider API key header and verifies via POST /auth', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ company: 'Example' }), { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    await expect(abyssale.getAction('verify_api_key')!.run({ auth: 'key', propsValue: {} } as never)).resolves.toEqual({ company: 'Example' })
    expect(fetcher).toHaveBeenCalledWith('https://api.abyssale.com/auth', expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'x-api-key': 'key' }) }))
  })
  it('escapes identifiers and sends the destination project for a move', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    await abyssale.getAction('move_design')!.run({ auth: 'key', propsValue: { design_id: 'a/b', project_id: 'target' } } as never)
    expect(fetcher).toHaveBeenCalledWith('https://api.abyssale.com/designs/a%2Fb/project', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ project_id: 'target' }) }))
  })
  it('uses custom encrypted connection credentials for API actions', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    await abyssale.getAction('verify_api_key')!.run({ auth: { type: 'CUSTOM_AUTH', props: { apiKey: 'custom-key', webhookSigningSecret: 'private' } }, propsValue: {} } as never)
    expect(fetcher).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: expect.objectContaining({ 'x-api-key': 'custom-key' }) }))
  })
  it('never returns signing secrets from rotation and revocation, including on errors', async () => {
    expect(abyssale.getAction('get_signing_secret')).toBeUndefined()
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ secret: 'private-secret', created_at_ts: 123, nested: { secret: 'private-secret' } }), { status: 200 }))
      .mockResolvedValueOnce(new Response('{"secret":"private-secret"}', { status: 403 }))
    vi.stubGlobal('fetch', fetcher)
    await expect(abyssale.getAction('rotate_signing_secret')!.run({ auth: 'key', propsValue: {} } as never)).resolves.toEqual({ created_at_ts: 123 })
    await expect(abyssale.getAction('revoke_previous_signing_secret')!.run({ auth: 'key', propsValue: {} } as never)).rejects.toThrow('Abyssale signing secret operation failed (403).')
    fetcher.mockResolvedValueOnce(new Response('{"secret":"private-secret"}', { status: 403 }))
    try { await abyssale.getAction('revoke_previous_signing_secret')!.run({ auth: 'key', propsValue: {} } as never) } catch (error) { expect(String(error)).not.toContain('private-secret') }
  })
  it('surfaces provider errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"id":"unauthorized"}', { status: 401 })))
    await expect(abyssale.getAction('get_credits')!.run({ auth: 'bad', propsValue: {} } as never)).rejects.toThrow('401')
  })
})

describe('Abyssale signed webhook', () => {
  async function signedPayload(event = 'NEW_BANNER', bom = false) {
    const rawBody = (bom ? '\uFEFF' : '') + JSON.stringify({ event_type: event, id: 'item' })
    const t = String(Math.floor(Date.now() / 1000))
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey('raw', encoder.encode('whsec_test'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(`v1:webhook:${t}.${rawBody}`))
    const sig = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
    return { rawBody, body: JSON.parse(rawBody.replace(/^\uFEFF/, '')), headers: { 'x-abyssale-signature': `t=${t},v1=${'0'.repeat(64)},v1=${sig}` } }
  }
  it('verifies either rotating signature and filters events', async () => {
    const payload = await signedPayload()
    const trigger = abyssale.getTrigger('webhook_event')!
    const ctx = { auth: { type: 'CUSTOM_AUTH', props: { apiKey: 'key', webhookSigningSecret: 'whsec_test' } }, propsValue: { event_type: 'NEW_BANNER' }, payload }
    await expect(trigger.run(ctx as never)).resolves.toEqual([{ event_type: 'NEW_BANNER', id: 'item' }])
    await expect(trigger.run({ ...ctx, propsValue: { ...ctx.propsValue, event_type: 'NEW_EXPORT' } } as never)).resolves.toEqual([])
  })
  it('requires encrypted connection secrets and supports the previous secret during rotation', async () => {
    const payload = await signedPayload()
    const trigger = abyssale.getTrigger('webhook_event')!
    const ctx = { auth: { type: 'CUSTOM_AUTH', props: { apiKey: 'key', webhookSigningSecret: 'new_secret', previousWebhookSigningSecret: 'whsec_test' } }, propsValue: { event_type: 'NEW_BANNER' }, payload }
    expect(trigger.requireAuth).toBe(true)
    expect(trigger.props).not.toHaveProperty('signing_secret')
    await expect(trigger.run(ctx as never)).resolves.toHaveLength(1)
    await expect(trigger.run({ ...ctx, auth: 'key' } as never)).rejects.toThrow('signing secret is required')
    await expect(trigger.run({ ...ctx, auth: { props: { apiKey: 'key', webhookSigningSecret: 'wrong' } } } as never)).rejects.toThrow('Invalid Abyssale webhook signature')
    await expect(trigger.run({ ...ctx, payload: { ...payload, headers: { 'x-abyssale-signature': `t=1,v1=${'0'.repeat(64)}` } } } as never)).rejects.toThrow('expired')
  })
  it('verifies the exact BOM-prefixed body and parses it after verification', async () => {
    const payload = await signedPayload('NEW_BANNER', true)
    const trigger = abyssale.getTrigger('webhook_event')!
    const ctx = { auth: { props: { apiKey: 'key', webhookSigningSecret: 'whsec_test' } }, propsValue: { event_type: 'NEW_BANNER' }, payload: { ...payload, body: { event_type: 'NEW_EXPORT' } } }
    await expect(trigger.run(ctx as never)).resolves.toEqual([{ event_type: 'NEW_BANNER', id: 'item' }])
    await expect(trigger.run({ ...ctx, payload: { ...payload, rawBody: payload.rawBody.slice(1) } } as never)).rejects.toThrow('Invalid Abyssale webhook signature')
  })
  it('rejects tampering and requires original bytes', async () => {
    const payload = await signedPayload()
    const trigger = abyssale.getTrigger('webhook_event')!
    const ctx = { auth: { type: 'CUSTOM_AUTH', props: { apiKey: 'key', webhookSigningSecret: 'whsec_test' } }, propsValue: { event_type: 'NEW_BANNER' }, payload }
    await expect(trigger.run({ ...ctx, payload: { ...payload, rawBody: payload.rawBody + ' ' } } as never)).rejects.toThrow('Invalid Abyssale webhook signature')
    await expect(trigger.run({ ...ctx, payload: { ...payload, rawBody: undefined } } as never)).rejects.toThrow('requires the raw webhook body')
  })
  it('verifies and parses a signed UTF-8 BOM payload', async () => {
    const payload = await signedPayload('NEW_BANNER', true)
    const ctx = { auth: { type: 'CUSTOM_AUTH', props: { apiKey: 'key', webhookSigningSecret: 'whsec_test' } }, propsValue: { event_type: 'NEW_BANNER' }, payload }
    await expect(abyssale.getTrigger('webhook_event')!.run(ctx as never)).resolves.toEqual([{ event_type: 'NEW_BANNER', id: 'item' }])
  })
})

describe('Abyssale async generation', () => {
  it('sends provider JSON to the fixed async generation route', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('{"id":"job"}', { status: 200 }))
    vi.stubGlobal('fetch', fetcher)
    const body = { template_format_names: ['square'], callback_url: 'https://example.com/hook' }
    await abyssale.getAction('generate_media_async')!.run({ auth: 'key', propsValue: { resource_id: 'design', body } } as never)
    expect(fetcher).toHaveBeenCalledWith('https://api.abyssale.com/async/banner-builder/design/generate', expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }))
  })
})
