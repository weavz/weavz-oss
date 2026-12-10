import { afterEach, describe, expect, it, vi } from 'vitest'
import { context7 } from '../../../packages/core/src/integrations/context7'
import { controlD } from '../../../packages/core/src/integrations/control-d'
import { convertapi } from '../../../packages/core/src/integrations/convertapi'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => vi.unstubAllGlobals())
describe('shared integrations C9', () => {
  it('searches Context7 and requests refresh using documented auth and parameters', async () => {
    const f = vi.fn().mockImplementation(async () => new Response('{}'))
    vi.stubGlobal('fetch', f)
    await context7.getAction('search_documentation')!.run({ auth, propsValue: { query: 'React hooks', library: 'react' } } as never)
    expect(f).toHaveBeenCalledWith('https://context7.com/api/v3/search?query=React+hooks&type=json&library=react', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
    await context7.getAction('refresh_library')!.run({ auth, propsValue: { library_id: '/org/repo' } } as never)
    expect(f).toHaveBeenLastCalledWith('https://context7.com/api/v1/refresh', expect.objectContaining({ method: 'POST', body: '{"libraryName":"/org/repo"}' }))
  })
  it('creates a Control D profile and rejects HTTP 200 error envelopes', async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response('{"success":true}')).mockResolvedValueOnce(new Response('{"success":false,"error":{"message":"secret"}}'))
    vi.stubGlobal('fetch', f)
    await controlD.getAction('create_profile')!.run({ auth, propsValue: { name: 'Family DNS' } } as never)
    expect(f).toHaveBeenCalledWith('https://api.controld.com/profiles', expect.objectContaining({ method: 'POST', body: 'name=Family+DNS', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
    await expect(controlD.getAction('list_profiles')!.run({ auth, propsValue: {} } as never)).rejects.toThrow('Control D returned an error')
  })
  it('rejects dot-segment IDs and invalid conversion formats before fetch', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f)
    await expect(controlD.getAction('delete_profile')!.run({ auth, propsValue: { profile_id: '..' } } as never)).rejects.toThrow()
    await expect(convertapi.getAction('convert_file')!.run({ auth, propsValue: { from_format: '..', to_format: 'pdf', file_name: 'a', file_data: 'YQ==' } } as never)).rejects.toThrow()
    expect(f).not.toHaveBeenCalled()
  })
  it('converts and stores returned file bytes without provider storage URLs', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"ConversionCost":1,"Files":[{"FileName":"x.pdf","FileData":"YWJj"}]}'))
    const write = vi.fn().mockResolvedValue('stored-file')
    vi.stubGlobal('fetch', f)
    const result = await convertapi.getAction('convert_file')!.run({ auth, propsValue: { from_format: 'docx', to_format: 'pdf', file_name: 'x.docx', file_data: 'YQ==' }, files: { write } } as never)
    expect(result).toEqual({ conversionCost: 1, files: [{ name: 'x.pdf', file: 'stored-file', sizeBytes: 3 }] })
    expect(write).toHaveBeenCalledWith({ fileName: 'x.pdf', data: new Uint8Array([97, 98, 99]) })
    expect(f).toHaveBeenCalledWith('https://v2.convertapi.com/convert/docx/to/pdf', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-key' }), body: expect.stringContaining('"StoreFile","Value":false') }))
  })
})
