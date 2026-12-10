import { afterEach, describe, expect, it, vi } from 'vitest'
import { boloforms } from '../../../packages/core/src/integrations/boloforms'
const original = globalThis.fetch
const actions = boloforms._actions as Record<string, { run: (ctx: any) => Promise<any> }>
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('BoloForms', () => {
  it('lists documents with workspace header and stored secret', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"documents":[]}')); globalThis.fetch = f
    await actions.list_documents.run({ auth, propsValue: { workspace_id: 'workspace', document_type: 'PDF', page: 2, limit: 10 } })
    const [url, init] = f.mock.calls[0]; expect(String(url)).toContain('documentType=PDF&page=2&limit=10'); expect(init.headers.workspaceid).toBe('workspace'); expect(init.headers['x-api-key']).toBe('key')
  })
  it('sends the template payload and validates unique roles', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"createdDocumentId":"id"}')); globalThis.fetch = f
    const recipient = { name: 'Jane', email: 'jane@example.com', roleTitle: 'Signer' }
    await actions.send_pdf_template.run({ auth, propsValue: { document_id: 'template', receivers: [recipient] } })
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ signingType: 'PDF_TEMPLATE', documentId: 'template', receiversList: [recipient] })
    await expect(actions.send_pdf_template.run({ auth, propsValue: { document_id: 'template', receivers: [recipient, recipient] } })).rejects.toThrow('unique roleTitle')
  })
  it('rejects template response IDs for PDF reminders', async () => {
    await expect(actions.send_reminder.run({ auth, propsValue: { document_id: 'doc', document_type: 'PDF', response_id: 'response' } })).rejects.toThrow('only supported')
  })
  it('requires a response id before voiding a template', async () => {
    await expect(actions.void_document.run({ auth, propsValue: { document_id: 'template', document_type: 'PDF_TEMPLATE' } })).rejects.toThrow('Response ID')
  })
})
