import { afterEach, describe, expect, it, vi } from 'vitest'
import { demio } from '../../../packages/core/src/integrations/demio'
import { dopplerMarketing } from '../../../packages/core/src/integrations/doppler-marketing'
import { eagleDoc } from '../../../packages/core/src/integrations/eagle-doc'
import { elasticEmail } from '../../../packages/core/src/integrations/elastic-email'
import { datascope } from '../../../packages/core/src/integrations/datascope'

const originalFetch = globalThis.fetch
const secret = { type: 'SECRET_TEXT', secret_text: 'test-secret' }
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks() })

const cases = [
  { name: 'Demio', piece: demio, action: 'list_events', auth: { type: 'CUSTOM_AUTH', props: { apiKey: 'key', apiSecret: 'secret' } }, propsValue: {} },
  { name: 'Doppler Marketing', piece: dopplerMarketing, action: 'list_lists', auth: secret, propsValue: { account_email: 'team@example.com' } },
  { name: 'Eagle Doc', piece: eagleDoc, action: 'process_finance_document', auth: secret, propsValue: { fileName: 'test.pdf', content: 'UERG', mimeType: 'application/pdf' } },
  { name: 'Elastic Email', piece: elasticEmail, action: 'get_email_status', auth: secret, propsValue: { transactionId: 'transaction-1' } },
  { name: 'DataScope', piece: datascope, action: 'list_answer_statuses', auth: secret, propsValue: {} },
]

describe('Registered integration Worker redirect safety', () => {
  for (const testCase of cases) {
    it.each([300, 302, 304, 307, 308, 399])(`${testCase.name} rejects HTTP %s before consuming the body`, async status => {
      const response = new Response(null, { status, headers: { Location: 'https://untrusted.example/path' } })
      const json = vi.spyOn(response, 'json')
      const text = vi.spyOn(response, 'text')
      const fetchMock = vi.fn().mockResolvedValue(response)
      globalThis.fetch = fetchMock
      await expect((testCase.piece as any)._actions[testCase.action].run({ auth: testCase.auth, propsValue: testCase.propsValue })).rejects.toThrow(String(status))
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0][1].redirect).toBe('manual')
      expect(json).not.toHaveBeenCalled()
      expect(text).not.toHaveBeenCalled()
    })
  }
})
