import { afterEach, describe, expect, it, vi } from 'vitest'
import { quo } from '../../../packages/core/src/integrations/quo'
const original = globalThis.fetch
const actions = quo._actions as Record<string, { run: (ctx: any) => Promise<any> }>
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('Quo', () => {
  it('uses the versioned API and raw key for paginated lists', async () => { const f=vi.fn().mockResolvedValue(new Response('{"data":[]}'));globalThis.fetch=f;await actions.list_contacts.run({auth,propsValue:{limit:20,after:'cursor'}});const [url,init]=f.mock.calls[0];expect(String(url)).toBe('https://api.quo.com/contacts?limit=20&after=cursor');expect(init.headers.Authorization).toBe('key');expect(init.headers['Quo-Api-Version']).toBe('2026-03-30') })
  it('sends a message with the documented payload', async () => { const f=vi.fn().mockResolvedValue(new Response('{"data":{"id":"AC1"}}',{status:202}));globalThis.fetch=f;await actions.send_message.run({auth,propsValue:{content:'Hello',from:'PN1',to:['+15555555555']}});expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({content:'Hello',from:'PN1',to:['+15555555555']}) })
  it('discloses the inbox and delivery effects of sending', () => { const description=quo.getAction('send_message')!.description;expect(description).toContain('inbox conversation opens');expect(description).toContain('does not guarantee delivery');expect(description).toContain('charges') })
  it('rejects invalid recipients before sending', async () => { const f=vi.fn();globalThis.fetch=f;await expect(actions.send_message.run({auth,propsValue:{content:'Hello',from:'PN1',to:['invalid']}})).rejects.toThrow('E.164');expect(f).not.toHaveBeenCalled() })
})
