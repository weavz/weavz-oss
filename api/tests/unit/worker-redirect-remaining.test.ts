import { afterEach, describe, expect, it, vi } from 'vitest'
import { dynatrace } from '../../../packages/core/src/integrations/dynatrace'
import { docmosis } from '../../../packages/core/src/integrations/docmosis'
import { eraser } from '../../../packages/core/src/integrations/eraser'
import { enigma } from '../../../packages/core/src/integrations/enigma'
import { docparser } from '../../../packages/core/src/integrations/docparser'
import { dynapictures } from '../../../packages/core/src/integrations/dynapictures'
import { ecologi } from '../../../packages/core/src/integrations/ecologi'
import { evenium } from '../../../packages/core/src/integrations/evenium'
import { docraptor } from '../../../packages/core/src/integrations/docraptor'
import { dovetail } from '../../../packages/core/src/integrations/dovetail'
import { dropcontact } from '../../../packages/core/src/integrations/dropcontact'
import { edenAi } from '../../../packages/core/src/integrations/eden-ai'
import { databox } from '../../../packages/core/src/integrations/databox'
import { winstonAi } from '../../../packages/core/src/integrations/winston-ai'
import { e2b } from '../../../packages/core/src/integrations/e2b'
import { wakatime } from '../../../packages/core/src/integrations/wakatime'
const original = globalThis.fetch
const secret = { type: 'SECRET_TEXT', secret_text: 'test-key' }
afterEach(() => { globalThis.fetch = original; vi.restoreAllMocks() })
const cases = [
  ['Dynatrace', dynatrace, 'list_problems', { environment: 'example' }, secret],
  ['Docmosis', docmosis, 'list_templates', { region: 'us' }, secret],
  ['Eraser', eraser, 'generate_diagram', { text: 'diagram' }, secret],
  ['Enigma', enigma, 'search_brands', { name: 'Example' }, secret],
  ['Docparser', docparser, 'list_parsers', {}, secret],
  ['DynaPictures', dynapictures, 'generate_image', { templateId: 'template', params: [] }, secret],
  ['Ecologi public', ecologi, 'get_impact', { username: 'example' }, secret],
  ['Ecologi purchase', ecologi, 'purchase_trees', { number: 1, test: true, idempotencyKey: 'request-1' }, secret],
  ['Evenium', evenium, 'list_events', {}, secret],
  ['DocRaptor', docraptor, 'render_pdf', { html: '<p>Hello</p>', test: true }, secret],
  ['Dovetail', dovetail, 'list_data', {}, secret],
  ['Dropcontact', dropcontact, 'get_credits', {}, secret],
  ['Eden AI', edenAi, 'list_models', {}, secret],
  ['Databox', databox, 'list_datasets', {}, secret],
  ['Winston AI', winstonAi, 'detect_ai_text', { text: 'a'.repeat(300) }, secret],
  ['E2B', e2b, 'list_sandboxes', {}, secret],
  ['WakaTime', wakatime, 'list_projects', {}, { access_token: 'oauth-token' }],
] as const

describe('Worker redirect safety for remaining candidates', () => {
  for (const [name, piece, action, propsValue, auth] of cases) {
    it.each([302, 307, 308])(`${name} rejects HTTP %s without consuming the body`, async status => {
      const response = new Response(null, { status, headers: { Location: 'https://untrusted.example/' } })
      const json = vi.spyOn(response, 'json')
      const text = vi.spyOn(response, 'text')
      const arrayBuffer = vi.spyOn(response, 'arrayBuffer')
      const fetchMock = vi.fn().mockResolvedValue(response)
      globalThis.fetch = fetchMock
      await expect((piece as any)._actions[action].run({ auth, propsValue })).rejects.toThrow(String(status))
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0][1].redirect).toBe('manual')
      expect(json).not.toHaveBeenCalled()
      expect(text).not.toHaveBeenCalled()
      expect(arrayBuffer).not.toHaveBeenCalled()
    })
  }
})
