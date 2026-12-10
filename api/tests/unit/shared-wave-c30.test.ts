import { afterEach, describe, expect, it, vi } from 'vitest'
import { mailcheck } from '../../../packages/core/src/integrations/mailcheck'
import { mailboxlayer } from '../../../packages/core/src/integrations/mailboxlayer'
import { mailboxvalidator } from '../../../packages/core/src/integrations/mailboxvalidator'
import { mailcoach } from '../../../packages/core/src/integrations/mailcoach'
const auth = { type: 'SECRET_TEXT', secret_text: 'test-key' }
const coach = { type: 'CUSTOM_AUTH', props: { subdomain: 'tenant', apiKey: 'test-key' } }
const uuid = '123e4567-e89b-12d3-a456-426614174000'
afterEach(() => vi.unstubAllGlobals())
describe('shared wave C30', () => {
 it('uses the current UserCheck service and Bearer authentication', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{}')); vi.stubGlobal('fetch', f)
  await mailcheck.getAction('check_email')!.run({ auth, propsValue: { email: 'a+b@example.com' } } as never)
  expect(f).toHaveBeenCalledWith('https://api.usercheck.com/email/a%2Bb%40example.com', expect.objectContaining({ redirect: 'manual', headers: expect.objectContaining({ Authorization: 'Bearer test-key' }) }))
 })
 it('redacts query-token provider transport errors', async () => {
  const f = vi.fn().mockRejectedValue(new Error('test-key in URL')); vi.stubGlobal('fetch', f)
  for (const run of [() => mailboxlayer.getAction('validate_email')!.run({ auth, propsValue: { email: 'a@example.com' } } as never), () => mailboxvalidator.getAction('validate_email')!.run({ auth, propsValue: { email: 'a@example.com' } } as never)]) await expect(run()).rejects.toThrow('failed to connect')
 })
 it('adds Mailcoach subscriber strictly without skipping confirmation', async () => {
  const f = vi.fn().mockResolvedValue(new Response('{"data":{}}')); vi.stubGlobal('fetch', f)
  await mailcoach.getAction('add_subscriber')!.run({ auth: coach, propsValue: { list_id: uuid, email: 'a@example.com' } } as never)
  expect(f).toHaveBeenCalledWith(`https://tenant.mailcoach.app/api/email-lists/${uuid}/subscribers?strict=true`, expect.objectContaining({ method: 'POST', redirect: 'manual', body: '{"email":"a@example.com"}' }))
 })
 it('rejects untrusted Mailcoach hosts before sending credentials', async () => {
  const f = vi.fn(); vi.stubGlobal('fetch', f)
  for (const subdomain of ['foo.mailcoach.app.evil.test','../admin','a.b','localhost:80']) await expect(mailcoach.getAction('get_subscriber')!.run({ auth: { props: { subdomain, apiKey: 'test-key' } }, propsValue: { subscriber_id: uuid } } as never)).rejects.toThrow('Invalid Mailcoach')
  expect(f).not.toHaveBeenCalled()
 })
 it('rejects redirect responses from all providers', async () => {
  const f = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://attacker.invalid' } })); vi.stubGlobal('fetch', f)
  for (const run of [() => mailcheck.getAction('get_status')!.run({ auth, propsValue: {} } as never), () => mailboxlayer.getAction('validate_email')!.run({ auth, propsValue: { email: 'a@example.com' } } as never), () => mailboxvalidator.getAction('validate_email')!.run({ auth, propsValue: { email: 'a@example.com' } } as never), () => mailcoach.getAction('get_subscriber')!.run({ auth: coach, propsValue: { subscriber_id: uuid } } as never)]) await expect(run()).rejects.toThrow('(302)')
  expect(f).toHaveBeenCalledTimes(4); for (const [, opts] of f.mock.calls) expect(opts.redirect).toBe('manual')
 })
})
