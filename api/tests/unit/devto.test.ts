import { afterEach, describe, expect, it, vi } from 'vitest'
import { devto } from '../../../packages/core/src/integrations/devto'
const original = globalThis.fetch
const actions = devto._actions as Record<string, { run: (ctx: any) => Promise<any> }>
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
describe('DEV Community', () => {
  it('creates a draft using stored API key and explicit publish flag', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"id":1}')); globalThis.fetch = f
    await actions.create_article.run({ auth, propsValue: { title: 'Hello', body_markdown: 'Hello world' } })
    const [url, init] = f.mock.calls[0]; expect(String(url)).toBe('https://dev.to/api/articles'); expect(init.headers['api-key']).toBe('key'); expect(init.headers.Accept).toBe('application/vnd.forem.api-v1+json'); expect(JSON.parse(init.body).article.published).toBe(false)
  })
  it('rejects front matter that could override publishing state', async () => {
    await expect(actions.create_article.run({ auth, propsValue: { title: 'Hello', body_markdown: '---\npublished: true\n---\nText' } })).rejects.toThrow('front matter')
  })
  it('preserves explicit false when updating an article', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{"id":1}')); globalThis.fetch = f
    await actions.update_article.run({ auth, propsValue: { id: 1, published: false, body_markdown: 'Full body' } }); expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ article: { published: false, body_markdown: 'Full body' } })
  })
  it('rejects publish-state updates unless a front-matter-free complete body is supplied', async () => {
    const f = vi.fn(); globalThis.fetch = f
    await expect(actions.update_article.run({ auth, propsValue: { id: 1, published: true } })).rejects.toThrow('complete Markdown body')
    await expect(actions.update_article.run({ auth, propsValue: { id: 1, published: false, body_markdown: '\uFEFF---\npublished: true\n---\nText' } })).rejects.toThrow('front matter')
    expect(f).not.toHaveBeenCalled()
  })
  it('converts up to four tags to the documented comma-separated string', async () => {
    const f = vi.fn().mockImplementation(async () => new Response('{"id":1}')); globalThis.fetch = f
    await actions.create_article.run({ auth, propsValue: { title: 'Hello', body_markdown: 'Content', tags: ['typescript', ' webdev '] } })
    expect(JSON.parse(f.mock.calls[0][1].body).article).toMatchObject({ published: false, tags: 'typescript,webdev' })
    await actions.update_article.run({ auth, propsValue: { id: 1, tags: [], body_markdown: 'Full body' } })
    expect(JSON.parse(f.mock.calls[1][1].body).article.tags).toBe('')
    await expect(actions.create_article.run({ auth, propsValue: { title: 'Hello', body_markdown: '---\npublished: true\n---\nContent' } })).rejects.toThrow('front matter')
    expect(f).toHaveBeenCalledTimes(2)
  })

})
