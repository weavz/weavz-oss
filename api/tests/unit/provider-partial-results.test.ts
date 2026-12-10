import { afterEach, expect, it, vi } from 'vitest'
import { dynatrace } from '../../../packages/core/src/integrations/dynatrace'
import { dopplerMarketing } from '../../../packages/core/src/integrations/doppler-marketing'
const auth = { type: 'SECRET_TEXT', secret_text: 'key' }
afterEach(() => vi.unstubAllGlobals())
it('preserves and summarizes Dynatrace mixed per-entity results without throwing', async () => {
 const payload = { reportCount: 2, eventIngestResults: [{ correlationId: 'ok', status: 'OK' }, { correlationId: 'bad', status: 'INVALID_ENTITY_TYPE' }] }
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 201 })))
 const action = dynatrace.getAction('send_info_event')!
 expect(action.description).toContain('per-entity')
 await expect(action.run({ auth, propsValue: { environment: 'env', title: 'test' } } as never)).resolves.toMatchObject({ ...payload, acceptedCount: 1, failedCount: 1, unknownCount: 0 })
})
it('does not misreport Doppler list creation failure when optional ID is absent', async () => {
 const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'created' }), { status: 201 })); vi.stubGlobal('fetch', f)
 await expect(dopplerMarketing.getAction('create_list')!.run({ auth, propsValue: { account_email: 'a@example.com', name: 'list' } } as never)).resolves.toEqual({ created: true })
 expect(f).toHaveBeenCalledTimes(1)
})
it('preserves a returned Doppler list ID without returning provider links', async () => {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ createdResourceId: '123', _links: { secret: 'private' } }), { status: 201 })))
 await expect(dopplerMarketing.getAction('create_list')!.run({ auth, propsValue: { account_email: 'a@example.com', name: 'list' } } as never)).resolves.toEqual({ created: true, listId: '123' })
})
it('discloses configurable outbound registration and subscription emails', async () => {
 const { demio } = await import('../../../packages/core/src/integrations/demio')
 expect(demio.getAction('register_attendee')!.description).toContain('may email')
 expect(dopplerMarketing.getAction('add_subscriber')!.description).toContain('automations may send emails')
})
