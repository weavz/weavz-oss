import { afterEach, describe, expect, it, vi } from 'vitest'
import { kadoa } from '../../../packages/core/src/integrations/kadoa'

afterEach(() => vi.unstubAllGlobals())

describe('Kadoa run disclosure', () => {
  it('explains preview state and production delivery', () => {
    const action = kadoa.getAction('run_workflow')!
    expect(action.description).toContain('deliver extracted data')
    expect(action.props.preview.description).toContain('PREVIEW state')
    expect(action.props.preview.description).toContain('production run')
  })
  it('sends an explicit production request when preview is disabled', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetch)
    await kadoa.getAction('run_workflow')!.run({ auth: { type: 'SECRET_TEXT', secret_text: 'test-key' }, propsValue: { workflow_id: 'w1', preview: false } } as never)
    expect(fetch.mock.calls[0][1].body).toBe('{"preview":false}')
  })
})
