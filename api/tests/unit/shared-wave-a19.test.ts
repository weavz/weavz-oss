import { afterEach, describe, expect, it, vi } from 'vitest'
import { findymail } from '../../../packages/core/src/integrations/findymail'
import { finerworks } from '../../../packages/core/src/integrations/finerworks'
const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('Shared wave A19', () => {
  it('uses the stored Findymail key and documented search request', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 })); globalThis.fetch = mock
    await (findymail as any)._actions.find_email.run({ auth: { type: 'SECRET_TEXT', secret_text: 'test-key' }, propsValue: { name: 'Test Person', domain: 'example.com' } })
    expect(mock.mock.calls[0][0]).toBe('https://app.findymail.com/api/search/name')
    expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key')
    expect(mock.mock.calls[0][1].redirect).toBe('manual')
    expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual({ name: 'Test Person', domain: 'example.com' })
  })
  it('uses both stored FinerWorks keys and bounds product lookup', async () => {
    const mock = vi.fn().mockResolvedValue(new Response('[]', { status: 200 })); globalThis.fetch = mock
    const run = (skus: unknown[]) => (finerworks as any)._actions.get_product_details.run({ auth: { type: 'CUSTOM_AUTH', props: { webApiKey: 'web-key', appKey: 'app-key' } }, propsValue: { skus } })
    await expect(run(Array(51).fill('sku'))).rejects.toThrow('1–50')
    await run(['AP123P456'])
    expect(mock.mock.calls[0][0]).toBe('https://v2.api.finerworks.com/v3/get_product_details')
    expect(mock.mock.calls[0][1].headers.web_api_key).toBe('web-key')
    expect(mock.mock.calls[0][1].headers.app_key).toBe('app-key')
    expect(mock.mock.calls[0][1].redirect).toBe('manual')
    expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual([{ product_sku: 'AP123P456' }])
  })
})

describe('Fidel API', () => {
  it('uses the key header to create a program and prevents malformed offer paths', async () => {
    const { fidelApi } = await import('../../../packages/core/src/integrations/fidel-api')
    const mock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 })); globalThis.fetch = mock
    const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
    await (fidelApi as any)._actions.create_program.run({ auth, propsValue: { name: 'Rewards' } })
    expect(mock.mock.calls[0][0]).toBe('https://api.fidel.uk/v1/programs')
    expect(mock.mock.calls[0][1].headers['Fidel-Key']).toBe('test-key')
    expect(mock.mock.calls[0][1].redirect).toBe('manual')
    expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual({ name: 'Rewards' })
    await expect((fidelApi as any)._actions.delete_offer.run({ auth, propsValue: { offerId: '../bad' } })).rejects.toThrow('Invalid offer ID')
  })
})

describe('Files.com', () => {
  it('encodes paths and omits sensitive download URLs', async () => {
    const { filesCom } = await import('../../../packages/core/src/integrations/files-com')
    const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify([{ path: 'a b/file', type: 'file', download_uri: 'secret' }]), { status: 200 })); globalThis.fetch = mock
    const run = (path: string) => (filesCom as any)._actions.list_folder.run({ auth: { type: 'SECRET_TEXT', secret_text: 'test-key' }, propsValue: { path } })
    const result = await run('a b')
    expect(mock.mock.calls[0][0]).toBe('https://app.files.com/api/rest/v1/folders/a%20b')
    expect(mock.mock.calls[0][1].headers['X-FilesAPI-Key']).toBe('test-key')
    expect(mock.mock.calls[0][1].redirect).toBe('manual')
    expect(result[0]).not.toHaveProperty('download_uri')
    await expect(run('../other')).rejects.toThrow('Invalid file path')
  })
})
