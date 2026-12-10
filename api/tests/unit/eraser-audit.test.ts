import { afterEach, expect, it, vi } from 'vitest'
import { eraser } from '../../../packages/core/src/integrations/eraser'
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => vi.unstubAllGlobals())
it('requests expiring image links for both diagram actions', async () => {
 const f = vi.fn().mockImplementation(async () => new Response('{"imageUrl":"https://example.test/?token=secret"}')); vi.stubGlobal('fetch', f)
 for (const [name, propsValue] of [['generate_diagram', {text:'diagram'}], ['render_diagram', {code:'A > B', diagramType:'flowchart-diagram'}]] as const) {
   const action = eraser.getAction(name)!
   expect(action.description).toContain('provide access')
   await action.run({ auth, propsValue } as never)
 }
 for (const [, init] of f.mock.calls) { expect(JSON.parse(init.body).urlSettings).toEqual({ access: 'token', ttl: 3600 }); expect(init.redirect).toBe('manual') }
})
