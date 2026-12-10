import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiBible } from '../../../packages/core/src/integrations/api-bible'
import { api2pdf } from '../../../packages/core/src/integrations/api2pdf'
import { apiNinjas } from '../../../packages/core/src/integrations/api-ninjas'
import { apaleo } from '../../../packages/core/src/integrations/apaleo'
const originalFetch = globalThis.fetch
const run = (piece: any, name: string, auth: unknown, propsValue: Record<string, unknown>) => piece._actions[name].run({ auth, propsValue })
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks() })
describe('shared integration wave B2', () => {
  it('fetches a Bible passage with the API key in a header', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{"data":{}}')); globalThis.fetch = mock
    await run(apiBible, 'get_passage', 'secret', { bible_id: 'bible', passage_id: 'JHN.3.16-JHN.3.18' })
    expect(String(mock.mock.calls[0][0])).toBe('https://rest.api.bible/v1/bibles/bible/passages/JHN.3.16-JHN.3.18')
    expect(mock.mock.calls[0][1].headers['api-key']).toBe('secret')
  })
  it('uses zero-based API2PDF page indexes and header authentication', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{"success":true}')); globalThis.fetch = mock
    await run(api2pdf, 'extract_pdf_pages', 'secret', { url: 'https://example.com/a.pdf', start: 0, end: -1 })
    expect(mock.mock.calls[0][0]).toBe('https://v2.api2pdf.com/pdfsharp/extract-pages')
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('secret')
    expect(JSON.parse(mock.mock.calls[0][1].body)).toMatchObject({ Url: 'https://example.com/a.pdf', Start: 0, End: -1 })
  })
  it('requests weather with coordinates and API key', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{"temp":12}')); globalThis.fetch = mock
    await run(apiNinjas, 'get_weather', 'secret', { lat: 52.5, lon: 13.4 })
    expect(new URL(String(mock.mock.calls[0][0])).searchParams.get('lat')).toBe('52.5')
    expect(mock.mock.calls[0][1].headers['X-Api-Key']).toBe('secret')
  })
  it('sends Apaleo cancellation using OAuth and encoded reservation ID', async () => {
    const mock = vi.fn().mockResolvedValue(new Response(null, { status: 204 })); globalThis.fetch = mock
    expect(await run(apaleo, 'cancel_reservation', { access_token: 'token' }, { id: 'R/1' })).toEqual({ success: true })
    expect(String(mock.mock.calls[0][0])).toBe('https://api.apaleo.com/booking/v1/reservation-actions/R%2F1/cancel')
    expect(mock.mock.calls[0][1]).toMatchObject({ method: 'PUT', headers: { Authorization: 'Bearer token' } })
  })
  it('emits an Apaleo webhook event without claiming signature verification', async () => {
    const trigger = (apaleo._triggers as Record<string, { run: (ctx: any) => Promise<any> }>).webhook_event
    expect(await trigger.run({ payload: { body: { topic: 'reservation', type: 'created' } } })).toEqual([{ topic: 'reservation', type: 'created' }])
  })
})
