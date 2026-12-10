import { afterEach, expect, it, vi } from 'vitest'
import { promptlayer } from '../../../packages/core/src/integrations/promptlayer'
import { pdfvector } from '../../../packages/core/src/integrations/pdfvector'
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => vi.restoreAllMocks())
it('publishes declared variables and warns that latest-version consumers may be affected', async () => { const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"id":1,"prompt_version_id":2}')); const action = (promptlayer as any)._actions.publish_text_template; expect(action.description).toContain('latest version'); await action.run({ auth, propsValue: { name: 'greet', text: 'Hello {name}', variables: ['name'] } }); const body = JSON.parse(f.mock.calls[0][1]?.body as string); expect(body.prompt_version.prompt_template.input_variables).toEqual(['name']) })
it('rejects malformed variable names before contacting provider', async () => { const f = vi.spyOn(globalThis, 'fetch'); await expect((promptlayer as any)._actions.publish_text_template.run({ auth, propsValue: { name: 'greet', text: 'Hello', variables: ['../bad'] } })).rejects.toThrow(); expect(f).not.toHaveBeenCalled() })

it('discloses PDF Vector shared-service location and failed-document retention', () => { const action = (pdfvector as any)._actions.parse_document; expect(action.description).toContain('shared US service'); expect(action.description).toContain('14 days') })
