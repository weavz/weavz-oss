import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import type { PoolClient } from 'pg'
import { createDb } from '../../../packages/core/src/db/client'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { users, organizations, members, workspaces, mcpServers, emailPreferences, productEmailOutbox, sessions, apiKeys } from '@weavz/core/db'
import { EmailDeliveryError, type ProductEmailMessage } from '@weavz/core/email'
import { createMockRuntime, createMockAuthSession, createTestApp } from '../helpers'
import { createAuth, buildAuthConfig, recordEmailActivity, hashApiKeyForStorage } from '@weavz/core/auth'
import { sendPlanPurchasedBillingEmail } from '@weavz/core/billing'
import gateway from '../../../workers/api-gateway/src/index'
import { discoverProductEmails, discoverReminderEmails, preferenceUrl, processProductEmails } from '../../src/lib/product-emails'

const source = process.env.WEAVZ_EMAIL_TEST_DATABASE_URL
const url = source ? new URL(source) : null
if (url && (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.pathname !== '/weavz_email_fixture')) throw new Error('Disposable loopback weavz_email_fixture required')
const name = `wvz_email_${crypto.randomUUID().replaceAll('-', '')}`
const admin = url ? createCfDb(url.toString()) : null
if (url) url.pathname = '/' + name
const nodeDriver = process.env.WEAVZ_EMAIL_TEST_DRIVER === 'node'
const db = url ? (nodeDriver ? createDb(url.toString()) : createCfDb(url.toString())) : null
const clients = new Set<PoolClient>()
if (!nodeDriver) (db as ReturnType<typeof createCfDb> | null)?.$client.on('connect', client => { clients.add(client); client.once('end', () => clients.delete(client)) })
const now = new Date('2026-11-15T12:00:00Z')
const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
const orgId = 'email-fixture-org'
const owner = 'email-owner-not-a-uuid'
const newcomer = 'email-newcomer'
const workspaceId = crypto.randomUUID()
const sent: ProductEmailMessage[] = []
const runtime = createMockRuntime()
if (db) runtime.db = db
let created = false

beforeAll(async () => {
  if (!db || !admin) return
  await admin.execute(sql.raw(`create database "${name}"`)); created = true
  await migrate(db, { migrationsFolder: new URL('../../drizzle/', import.meta.url).pathname })
}, 60_000)
afterAll(async () => {
  const ended = [...clients].map(client => new Promise<void>(resolve => client.once('end', resolve)))
  await db?.$client.end(); await Promise.all(ended)
  if (admin) { if (created) await admin.execute(sql.raw(`drop database "${name}"`)); await admin.$client.end() }
})

beforeEach(async () => {
  if (!db) return
  await db.execute(sql`truncate users, organizations cascade`)
  sent.length = 0
  runtime.cache = createMockRuntime().cache
  runtime.executionCtx = undefined
  runtime.config.productEmailsEnabledAt = at(1440).toISOString()
  runtime.config.productEmailFrom = 'Weavz <notifications@notify.example.test>'
  runtime.config.productEmailReplyTo = 'hello@example.test'
  runtime.config.betterAuthSecret = 'fixture-secret'
  runtime.config.publicUrl = 'https://platform.example.test'
  runtime.config.betterAuthUrl = runtime.config.publicUrl
  runtime.config.dashboardUrl = 'https://app.example.test'
  runtime.config.reminderEmailRecipientAllowlist = undefined
  runtime.config.reminderEmailsEnabledAt = undefined
  runtime.config.reminderEmailProvider = undefined
  runtime.config.reminderEmailFrom = undefined
  runtime.config.reminderEmailPostalAddress = undefined
  runtime.config.productEmailRecipientAllowlist = undefined
  runtime.config.emailProvider = { name: 'cloudflare', send: async message => { sent.push(message); return { messageId: 'fixture-' + sent.length } } }
  await db.insert(users).values([
    { id: owner, name: 'Owner', email: 'owner@example.test', emailVerified: true, createdAt: at(4320), updatedAt: at(4320) },
    { id: newcomer, name: 'New person', email: 'new@example.test', emailVerified: true, createdAt: at(5), updatedAt: at(5) },
    { id: 'unverified', name: 'Unverified', email: 'unverified@example.test', createdAt: at(5), updatedAt: at(5) },
  ])
  await db.insert(organizations).values({ id: orgId, name: 'Fixture', slug: 'email-fixture' })
  await db.insert(members).values([{ id: 'email-owner-member', organizationId: orgId, userId: owner, role: 'owner' }, { id: 'email-new-member', organizationId: orgId, userId: newcomer, role: 'member' }])
  await addWorkspace(workspaceId, owner)
})

async function addWorkspace(id: string, userId: string) {
  await db!.insert(workspaces).values({ id, orgId, name: 'Research', slug: 'w-' + id.slice(0, 8), createdAt: at(4) })
  await db!.insert(mcpServers).values({ orgId, workspaceId: id, isCanonical: true, createdBy: userId, name: 'Research', mode: 'CODE' })
}
async function events() { return db!.select().from(productEmailOutbox) }

describe.skipIf(!db)('product emails on migrated PostgreSQL and HTTP', () => {
  it('real password signup sends verification first, then welcome only after verification', async () => {
    const auth = createAuth(db!, buildAuthConfig(runtime.config, runtime.cache)!)
    const app = createTestApp(runtime, { auth })
    const recipient = 'signup@example.test'
    const response = await app.request('/api/auth/sign-up/email', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: runtime.config.dashboardUrl! }, body: JSON.stringify({ name: 'Signup fixture', email: recipient, password: 'fixture-password-never-used-outside-test' }) })
    expect(response.status).toBe(200)
    const verification = sent.find(message => message.to === recipient)!
    expect(verification.subject).toContain('Verify your email')
    expect((await db!.select().from(users).where(eq(users.email, recipient)))[0].emailVerified).toBe(false)
    const verificationUrl = verification.html.match(/href="([^"]+\/api\/auth\/verify-email[^"]+)"/)![1].replaceAll('&amp;', '&')
    const verified = await app.request(verificationUrl)
    expect([200, 302]).toContain(verified.status)
    expect((await db!.select().from(users).where(eq(users.email, recipient)))[0].emailVerified).toBe(true)
    await processProductEmails(runtime, new Date(Date.now() + 3 * 60_000))
    expect(sent.filter(message => message.to === recipient).map(message => message.subject)).toEqual([verification.subject, 'Welcome to Weavz'])
    expect(sent.find(message => message.to === recipient && message.subject === 'Welcome to Weavz')!.html).toContain(runtime.config.dashboardUrl)
  })
  it('handles unverified sign-in and non-enumerating resend with a preserved callback', async () => {
    const auth = createAuth(db!, buildAuthConfig(runtime.config, runtime.cache)!)
    const app = createTestApp(runtime, { auth })
    const recipient = 'verification-retry@example.test'
    const headers = { 'Content-Type': 'application/json', Origin: runtime.config.dashboardUrl! }
    const password = 'synthetic-verification-password'
    const callbackURL = 'https://app.example.test/onboarding?experience=platform'
    const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: 'Verification fixture', email: recipient, password, callbackURL }) })
    expect(signup.status).toBe(200)
    expect(sent.filter(message => message.to === recipient)).toHaveLength(1)
    const unverified = await app.request('/api/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email: recipient, password }) })
    expect(unverified.status).toBe(403)
    expect(await unverified.json()).toMatchObject({ code: 'EMAIL_NOT_VERIFIED' })
    expect(sent.filter(message => message.to === recipient)).toHaveLength(1)

    const resend = (email: string) => app.request('/api/auth/send-verification-email', { method: 'POST', headers, body: JSON.stringify({ email, callbackURL }) })
    const known = await resend(recipient), unknown = await resend('unknown-verification@example.test')
    expect(known.status).toBe(200); expect(unknown.status).toBe(200)
    expect(await known.json()).toEqual(await unknown.json())
    const messages = sent.filter(message => message.to === recipient)
    expect(messages).toHaveLength(2)
    const link = messages[1].html.match(/href="([^\"]+\/api\/auth\/verify-email[^\"]+)"/)![1].replaceAll('&amp;', '&')
    const verified = await app.request(link)
    expect(verified.status).toBe(302)
    expect(verified.headers.get('location')).toBe(callbackURL)
    const signedIn = await app.request('/api/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email: recipient, password }) })
    expect(signedIn.status).toBe(200)
  })
  it('reports a verification delivery failure without claiming the resend succeeded', async () => {
    const headers = { 'Content-Type': 'application/json', Origin: runtime.config.dashboardUrl! }
    const recipient = 'verification-delivery@example.test'
    const signupApp = createTestApp(runtime, { auth: createAuth(db!, buildAuthConfig(runtime.config, runtime.cache)!) })
    const signup = await signupApp.request('/api/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: 'Delivery fixture', email: recipient, password: 'synthetic-verification-password' }) })
    expect(signup.status).toBe(200)
    runtime.config.emailProvider = { name: 'cloudflare', send: async () => { throw new EmailDeliveryError('synthetic-delivery-failure', 'send_interrupted') } }
    const failingApp = createTestApp(runtime, { auth: createAuth(db!, buildAuthConfig(runtime.config, runtime.cache)!) })
    const resend = await failingApp.request('/api/auth/send-verification-email', { method: 'POST', headers, body: JSON.stringify({ email: recipient, callbackURL: 'https://app.example.test/onboarding' }) })
    expect(resend.status).toBeGreaterThanOrEqual(500)
    expect(await resend.text()).not.toContain('synthetic-delivery-failure')
    expect(sent.filter(message => message.to === recipient)).toHaveLength(1)
  })
  it('supports password recovery while preserving dashboard return intent', async () => {
    const auth = createAuth(db!, buildAuthConfig(runtime.config, runtime.cache)!)
    const app = createTestApp(runtime, { auth })
    const recipient = 'recovery@example.test'
    const headers = { 'Content-Type': 'application/json', Origin: runtime.config.dashboardUrl! }
    const signup = await app.request('/api/auth/sign-up/email', { method: 'POST', headers, body: JSON.stringify({ name: 'Recovery fixture', email: recipient, password: 'original-fixture-password' }) })
    expect(signup.status).toBe(200)
    const verification = sent.find(message => message.to === recipient)!
    const verificationUrl = verification.html.match(/href="([^"]+\/api\/auth\/verify-email[^"]+)"/)![1].replaceAll('&amp;', '&')
    expect([200, 302]).toContain((await app.request(verificationUrl)).status)
    const redirectTo = 'https://app.example.test/login?reset=1&experience=platform&callbackURL=%2Foverview'
    const requested = await app.request('/api/auth/request-password-reset', { method: 'POST', headers, body: JSON.stringify({ email: recipient, redirectTo }) })
    expect(requested.status).toBe(200)
    const beforeUnknown = sent.length
    const unknown = await app.request('/api/auth/request-password-reset', { method: 'POST', headers, body: JSON.stringify({ email: 'unknown@example.test', redirectTo }) })
    expect(unknown.status).toBe(200)
    expect(await unknown.json()).toEqual(await requested.json())
    expect(sent).toHaveLength(beforeUnknown)
    const message = sent.find(item => item.to === recipient && /reset/i.test(item.subject))!
    expect(message).toBeDefined()
    const resetUrl = message.html.match(/href="([^"]+\/api\/auth\/reset-password\/[^"]+)"/)![1].replaceAll('&amp;', '&')
    const callback = await app.request(resetUrl)
    expect(callback.status).toBe(302)
    const target = new URL(callback.headers.get('location')!)
    expect(target.searchParams.get('experience')).toBe('platform')
    expect(target.searchParams.get('callbackURL')).toBe('/overview')
    const token = target.searchParams.get('token')!
    expect(token).toBeTruthy()
    const reset = await app.request('/api/auth/reset-password', { method: 'POST', headers, body: JSON.stringify({ token, newPassword: 'replacement-fixture-password' }) })
    expect(reset.status).toBe(200)
    const signedIn = await app.request('/api/auth/sign-in/email', { method: 'POST', headers, body: JSON.stringify({ email: recipient, password: 'replacement-fixture-password' }) })
    expect(signedIn.status).toBe(200)
    expect((await app.request('/api/auth/reset-password', { method: 'POST', headers, body: JSON.stringify({ token, newPassword: 'second-fixture-password' }) })).status).toBeGreaterThanOrEqual(400)
  })
  it('existing billing notices use Cloudflare and the configured dashboard URL', async () => {
    await sendPlanPurchasedBillingEmail({ db: db!, cache: runtime.cache, config: runtime.config, orgId, planName: 'pro', dedupeKey: 'fixture-plan-purchase' })
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe('owner@example.test')
    expect(sent[0].html).toContain('https://app.example.test/billing')
    expect(sent[0].html).toContain('https://weavz.io/icon-512.png')
  })
  it('discovers all verified prospective sources once, coalescing welcome and first workspace', async () => {
    await addWorkspace(crypto.randomUUID(), newcomer)
    await addWorkspace(crypto.randomUUID(), 'system')
    await discoverProductEmails(db!, at(1440), now)
    await discoverProductEmails(db!, at(1440), now)
    expect((await events()).map(e => e.kind).sort()).toEqual(['welcome', 'workspace_ready'])
    const result = await processProductEmails(runtime, now)
    expect(result.accepted).toBe(2)
    expect(sent.map(s => s.to).sort()).toEqual(['new@example.test', 'owner@example.test'])
    expect(sent[0].replyTo).toBe('hello@example.test')
    expect(sent.every(s => s.text && s.html)).toBe(true)
    expect((await events()).every(e => e.status === 'accepted' && e.providerMessageId)).toBe(true)
    await processProductEmails(runtime, now)
    expect(sent).toHaveLength(2)
  })
  it('atomic claims prevent concurrent schedulers sending the same event twice', async () => {
    await Promise.all([processProductEmails(runtime, now), processProductEmails(runtime, now)])
    expect(sent).toHaveLength(2)
    expect(new Set(sent.map(s => s.to)).size).toBe(2)
  })
  it('disabled or unconfigured runtime never discovers or sends mail', async () => {
    runtime.config.productEmailsEnabledAt = undefined
    expect((await processProductEmails(runtime, now)).enabled).toBe(false)
    runtime.config.productEmailsEnabledAt = 'not-a-date'
    await processProductEmails(runtime, now)
    runtime.config.productEmailsEnabledAt = at(1440).toISOString()
    runtime.config.emailProvider = undefined
    await processProductEmails(runtime, now)
    expect(await events()).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })
  it('rechecks membership, verification and preferences after enqueue', async () => {
    await discoverProductEmails(db!, at(1440), now)
    await db!.delete(members).where(eq(members.userId, owner))
    await db!.update(users).set({ emailVerified: false }).where(eq(users.id, newcomer))
    expect((await processProductEmails(runtime, now)).skipped).toBe(2)
    expect(sent).toHaveLength(0)
  })
  it('coalesces rapid creation per recipient across simultaneous sweeps', async () => {
    for (let i = 0; i < 4; i++) await addWorkspace(crypto.randomUUID(), owner)
    await Promise.all([processProductEmails(runtime, now), processProductEmails(runtime, now)])
    expect(sent.filter(s => s.to === 'owner@example.test')).toHaveLength(1)
    expect((await events()).filter(e => e.errorCode === 'coalesced')).toHaveLength(4)
  })
  it('only explicit rejection retries; ambiguous sends never repeat', async () => {
    await db!.delete(workspaces)
    runtime.config.emailProvider = { name: 'cloudflare', send: async () => { throw new EmailDeliveryError('retry', 'rate_limited') } }
    await processProductEmails(runtime, now)
    expect((await events())[0]).toMatchObject({ status: 'pending', attempts: 1 })
    runtime.config.emailProvider = { name: 'cloudflare', send: async () => { throw new Error('socket closed after remote acceptance') } }
    const later = new Date(now.getTime() + 3 * 60_000)
    expect((await processProductEmails(runtime, later)).uncertain).toBe(1)
    runtime.config.emailProvider = { name: 'cloudflare', send: async message => { sent.push(message); return { messageId: 'unexpected' } } }
    await processProductEmails(runtime, new Date(later.getTime() + 3600_000))
    expect(sent).toHaveLength(0)
    expect((await events())[0]).toMatchObject({ status: 'uncertain', attempts: 2 })
  })
  it('interrupted claims become uncertain, and suppressed recipients fail without retries', async () => {
    await discoverProductEmails(db!, at(1440), now)
    await db!.update(productEmailOutbox).set({ status: 'sending', sendStartedAt: at(11) }).where(eq(productEmailOutbox.kind, 'welcome'))
    runtime.config.emailProvider = { name: 'cloudflare', send: async () => { throw new EmailDeliveryError('failed', 'recipient_suppressed') } }
    await processProductEmails(runtime, now)
    expect((await events()).map(e => e.status).sort()).toEqual(['failed', 'uncertain'])
  })
  it('recovers interrupted preparation without resending a started delivery', async () => {
    await discoverProductEmails(db!, at(1440), now)
    await db!.update(productEmailOutbox).set({ status: 'claimed', claimToken: crypto.randomUUID(), claimedAt: at(11) }).where(eq(productEmailOutbox.kind, 'welcome'))
    await processProductEmails(runtime, now)
    expect(sent.filter(message => message.to === 'new@example.test')).toHaveLength(1)
    expect((await events()).find(e => e.kind === 'welcome')?.status).toBe('accepted')
  })
  it('welcomes a prospectively registered account verified later, without historical signup backfill', async () => {
    runtime.config.productEmailsEnabledAt = at(43_200).toISOString()
    await db!.insert(users).values({ id: 'late-verification', name: 'Late verification', email: 'late@example.test', emailVerified: true, createdAt: at(20_000), updatedAt: at(3) })
    await processProductEmails(runtime, now)
    expect((await events()).find(event => event.userId === 'late-verification')).toMatchObject({ status: 'accepted' })
    expect(sent.filter(message => message.to === 'late@example.test')).toHaveLength(1)
    await processProductEmails(runtime, now)
    expect(sent.filter(message => message.to === 'late@example.test')).toHaveLength(1)
  })
  it('suspension, preferences and deletions prevent stale workspace sends', async () => {
    await db!.insert(emailPreferences).values({ userId: owner, workspaceNotifications: false })
    await processProductEmails(runtime, now)
    expect(sent.map(s => s.to)).toEqual(['new@example.test'])
    await db!.delete(users).where(eq(users.id, newcomer))
    expect((await events()).every(e => e.userId !== newcomer)).toBe(true)
    await db!.delete(workspaces).where(eq(workspaces.id, workspaceId))
    expect(await events()).toHaveLength(0)
  })
  it('uses the current recipient address rather than a stale email snapshot', async () => {
    await discoverProductEmails(db!, at(1440), now)
    await db!.update(users).set({ email: 'changed@example.test' }).where(eq(users.id, newcomer))
    await processProductEmails(runtime, now)
    expect(sent.some(s => s.to === 'changed@example.test')).toBe(true)
  })
  it('never sends Cloudflare reactivation campaigns, even if an event is inserted', async () => {
    await db!.insert(productEmailOutbox).values({ userId: owner, kind: 'return_reminder', eventKey: 'fixture-reminder', createdAt: now, scheduledAt: now })
    await processProductEmails(runtime, now)
    expect(sent.every(s => !s.subject.includes('Need a hand'))).toBe(true)
    expect((await events()).find(e => e.kind === 'return_reminder')?.status).toBe('pending')
  })
  it('signed GET is scanner-safe; explicit one-click POST opts out without login', async () => {
    const [pref] = await db!.insert(emailPreferences).values({ userId: owner }).returning()
    const link = await preferenceUrl(runtime.config.publicUrl, pref.publicId, runtime.config.betterAuthSecret!)
    const app = createTestApp(runtime)
    const execution = { fetch: (request: Request) => app.fetch(request) }
    const request = (url: string | URL, init?: RequestInit) => gateway.fetch(new Request(url, init), {
      EXECUTION_WORKER: execution, INTEGRATION_WORKER: execution, ALLOWED_ORIGINS: runtime.config.dashboardUrl!,
    } as any)
    const get = await request(link)
    expect(get.status).toBe(200)
    expect(get.headers.get('cache-control')).toContain('no-store')
    expect(get.headers.get('referrer-policy')).toBe('no-referrer')
    expect((await db!.select().from(emailPreferences))[0].workspaceNotifications).toBe(true)
    const bad = new URL(link); bad.searchParams.set('signature', '0'.repeat(64))
    expect((await request(bad)).status).toBe(404)
    const response = await request(link, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })
    expect(response.status).toBe(200)
    expect((await db!.select().from(emailPreferences))[0].workspaceNotifications).toBe(false)
    expect((await request(link, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })).status).toBe(200)
  })
  it('preferences are user-only, session-validated and CSRF-protected without an organization', async () => {
    await db!.insert(sessions).values({ id: 'test-session', userId: owner, token: 'fixture-session-token', expiresAt: new Date(Date.now() + 3600_000) })
    const app = createTestApp(runtime, { auth: createMockAuthSession(owner) })
    const path = '/api/v1/personal/email-preferences'
    expect((await app.request(path)).status).toBe(200)
    const body = JSON.stringify({ workspaceNotifications: false })
    expect((await app.request(path, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.test' }, body })).status).toBe(403)
    expect((await app.request(path, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: runtime.config.dashboardUrl! }, body })).status).toBe(200)
    expect((await app.request(path, { headers: { Authorization: 'Bearer wvz_fixture' } })).status).toBe(401)
    await db!.delete(sessions)
    expect((await app.request(path)).status).toBe(401)
  })
  async function optInInactive() {
    runtime.config.reminderEmailsEnabledAt = at(90 * 1440).toISOString()
    runtime.config.reminderEmailFrom = 'Weavz <notifications@updates.example.test>'
    runtime.config.reminderEmailPostalAddress = 'Fixture address, Example City'
    runtime.config.reminderEmailProvider = { name: 'resend', send: async message => { sent.push(message); return { messageId: 'resend-fixture' } } }
    await db!.update(users).set({ updatedAt: at(45 * 1440) }).where(eq(users.id, owner))
    await db!.insert(emailPreferences).values({ userId: owner, setupReminders: true, remindersConsentedAt: at(40 * 1440), lastActiveAt: at(20 * 1440) })
  }
  const reminders = () => events().then(rows => rows.filter(row => row.kind === 'return_reminder'))
  it('sends only consented inactive reminders through Resend; transactional events retain Cloudflare', async () => {
    await optInInactive()
    await Promise.all([processProductEmails(runtime, now), processProductEmails(runtime, now)])
    expect(await reminders()).toEqual([expect.objectContaining({ status: 'accepted', provider: 'resend', providerMessageId: 'resend-fixture' })])
    const message = sent.find(message => message.subject.includes('Need a hand'))!
    expect(message.from).toContain('@updates.example.test')
    expect(message.headers?.['List-Unsubscribe']).toContain('channel=reminders')
    expect(message.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(message.html).toContain('Fixture address')
    expect(message.html).toContain('Unsubscribe from reminders')
    expect((await events()).filter(row => row.kind !== 'return_reminder').every(row => row.provider === 'cloudflare')).toBe(true)
    await processProductEmails(runtime, new Date(now.getTime() + 40 * 86_400_000))
    expect(await reminders()).toHaveLength(1) // One per inactive period, not repeated forever.
  })
  it('owned-recipient canary does not discover or claim other reminders and accepts no new subscriptions', async () => {
    await optInInactive()
    await discoverReminderEmails(db!, new Date(runtime.config.reminderEmailsEnabledAt!), now)
    runtime.config.reminderEmailRecipientAllowlist = ['different-owned@example.test']
    await processProductEmails(runtime, now)
    expect((await reminders())[0]?.status).toBe('pending')
    expect(sent.some(message => message.subject.includes('Need a hand'))).toBe(false)
    await db!.delete(productEmailOutbox).where(eq(productEmailOutbox.kind, 'return_reminder'))
    await processProductEmails(runtime, now)
    expect(await reminders()).toHaveLength(0)
    runtime.config.reminderEmailRecipientAllowlist = ['owner@example.test']
    await processProductEmails(runtime, now)
    expect((await reminders())[0]?.status).toBe('accepted')
    await db!.insert(sessions).values({ id: 'test-session', userId: owner, token: 'canary-session', expiresAt: new Date(Date.now() + 3600_000) })
    const app = createTestApp(runtime, { auth: createMockAuthSession(owner) })
    expect(await (await app.request('/api/v1/personal/email-preferences')).json()).toMatchObject({ remindersAvailable: false })
    expect((await app.request('/api/v1/personal/email-preferences', { method: 'PUT', headers: { Origin: runtime.config.dashboardUrl!, 'Content-Type': 'application/json' }, body: JSON.stringify({ setupReminders: true }) })).status).toBe(409)
  })
  it('existing users without explicit consent and old consent before activation remain out', async () => {
    await optInInactive()
    await db!.update(emailPreferences).set({ remindersConsentedAt: at(100 * 1440) })
    await processProductEmails(runtime, now)
    expect(await reminders()).toHaveLength(0)
    await db!.update(emailPreferences).set({ setupReminders: false, remindersConsentedAt: null })
    await processProductEmails(runtime, now)
    expect(await reminders()).toHaveLength(0)
  })
  it('missing campaign configuration and wrong provider never fall back to Cloudflare', async () => {
    await optInInactive()
    runtime.config.reminderEmailPostalAddress = undefined
    await processProductEmails(runtime, now)
    expect(await reminders()).toHaveLength(0)
    runtime.config.reminderEmailPostalAddress = 'Fixture address'
    runtime.config.reminderEmailProvider = runtime.config.emailProvider
    await processProductEmails(runtime, now)
    expect(await reminders()).toHaveLength(0)
  })
  it.each(['consent', 'activity', 'verification'] as const)('rechecks %s after reminders are queued', async change => {
    await optInInactive()
    await discoverReminderEmails(db!, new Date(runtime.config.reminderEmailsEnabledAt!), now)
    if (change === 'consent') await db!.update(emailPreferences).set({ setupReminders: false, remindersConsentedAt: null })
    if (change === 'activity') await db!.update(emailPreferences).set({ lastActiveAt: now })
    if (change === 'verification') await db!.update(users).set({ emailVerified: false }).where(eq(users.id, owner))
    await processProductEmails(runtime, now)
    expect((await reminders())[0]?.status).toBe('skipped')
    expect(sent.some(message => message.subject.includes('Need a hand'))).toBe(false)
  })
  it('recent sessions suppress reminders even if a heartbeat was unavailable', async () => {
    await optInInactive()
    await db!.insert(sessions).values({ id: 'recent-session', userId: owner, token: 'recent-token', expiresAt: new Date(now.getTime() + 3600_000), updatedAt: at(1) })
    await processProductEmails(runtime, now)
    expect(await reminders()).toHaveLength(0)
  })
  it('background activity is scoped, monotonic and throttled for users and teams', async () => {
    await optInInactive()
    const waiting: Promise<unknown>[] = []
    runtime.executionCtx = { waitUntil: p => { waiting.push(p) } }
    const touch = async (identity: { userId: string } | { orgId: string }, time: Date) => { recordEmailActivity(runtime, identity, time); await Promise.all(waiting.splice(0)) }
    await touch({ orgId: 'other-org' }, now)
    expect((await db!.select().from(emailPreferences))[0].lastActiveAt).toEqual(at(20 * 1440))
    await touch({ orgId }, now)
    expect((await db!.select().from(emailPreferences))[0].lastActiveAt).toEqual(now)
    await touch({ userId: owner }, at(30))
    expect((await db!.select().from(emailPreferences))[0].lastActiveAt).toEqual(now)
    await processProductEmails(runtime, now)
    expect(await reminders()).toHaveLength(0)
    runtime.executionCtx = undefined
  })
  it('rolling 30-day cap survives a new inactive period', async () => {
    await optInInactive()
    await processProductEmails(runtime, now)
    await db!.update(emailPreferences).set({ lastActiveAt: new Date(now.getTime() + 86_400_000) })
    await processProductEmails(runtime, new Date(now.getTime() + 28 * 86_400_000))
    expect(await reminders()).toHaveLength(1)
    await processProductEmails(runtime, new Date(now.getTime() + 32 * 86_400_000))
    expect(await reminders()).toHaveLength(2)
  })
  it('measures the rolling cap from delivery acceptance after a delayed send', async () => {
    await optInInactive()
    await processProductEmails(runtime, now)
    await db!.update(productEmailOutbox).set({ acceptedAt: new Date(now.getTime() + 4 * 86_400_000) }).where(eq(productEmailOutbox.kind, 'return_reminder'))
    await db!.update(emailPreferences).set({ lastActiveAt: new Date(now.getTime() + 5 * 86_400_000) })
    await processProductEmails(runtime, new Date(now.getTime() + 32 * 86_400_000))
    expect(await reminders()).toHaveLength(1)
    await processProductEmails(runtime, new Date(now.getTime() + 35 * 86_400_000))
    expect(await reminders()).toHaveLength(2)
  })
  it('ambiguous campaign delivery is never retried, even after provider idempotency expires', async () => {
    await optInInactive()
    let attempts = 0
    runtime.config.reminderEmailProvider = { name: 'resend', send: async () => { attempts++; throw new EmailDeliveryError('uncertain', 'send_interrupted') } }
    await processProductEmails(runtime, now)
    await processProductEmails(runtime, new Date(now.getTime() + 2 * 86_400_000))
    expect(attempts).toBe(1)
    expect((await reminders())[0]?.status).toBe('uncertain')
  })
  it('old workspace and new reminder unsubscribe links affect only their own channel', async () => {
    await optInInactive()
    const [pref] = await db!.select().from(emailPreferences)
    const app = createTestApp(runtime)
    const workspaceLink = await preferenceUrl(runtime.config.publicUrl, pref.publicId, runtime.config.betterAuthSecret!)
    const reminderLink = await preferenceUrl(runtime.config.publicUrl, pref.publicId, runtime.config.betterAuthSecret!, 'reminders')
    expect((await app.request(reminderLink)).status).toBe(200)
    expect((await db!.select().from(emailPreferences))[0].setupReminders).toBe(true)
    const post = (link: string) => app.request(link, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })
    const tampered = new URL(workspaceLink); tampered.searchParams.set('channel', 'reminders')
    expect((await post(tampered.toString())).status).toBe(404)
    await post(workspaceLink)
    expect((await db!.select().from(emailPreferences))[0]).toMatchObject({ workspaceNotifications: false, setupReminders: true })
    await db!.update(emailPreferences).set({ workspaceNotifications: true })
    await post(reminderLink)
    expect((await db!.select().from(emailPreferences))[0]).toMatchObject({ workspaceNotifications: true, setupReminders: false, remindersConsentedAt: null })
    expect((await post(reminderLink)).status).toBe(200)
  })
  it('dashboard consent defaults off, is explicit, and is independent of workspace notifications', async () => {
    await optInInactive()
    await db!.delete(emailPreferences)
    await db!.insert(sessions).values({ id: 'test-session', userId: owner, token: 'fixture-consent-session', expiresAt: new Date(Date.now() + 3600_000) })
    const app = createTestApp(runtime, { auth: createMockAuthSession(owner) })
    const path = '/api/v1/personal/email-preferences'
    expect(await (await app.request(path)).json()).toMatchObject({ setupReminders: false, workspaceNotifications: true })
    const put = (data: object) => app.request(path, { method: 'PUT', headers: { Origin: runtime.config.dashboardUrl!, 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    expect((await put({ setupReminders: true })).status).toBe(200)
    const [consent] = await db!.select().from(emailPreferences)
    expect(consent.remindersConsentedAt).toBeInstanceOf(Date)
    expect(consent.setupReminders).toBe(true)
    await put({ workspaceNotifications: false })
    expect((await db!.select().from(emailPreferences))[0]).toMatchObject({ setupReminders: true, workspaceNotifications: false, remindersConsentedAt: consent.remindersConsentedAt })
    await put({ setupReminders: true })
    expect((await db!.select().from(emailPreferences))[0].remindersConsentedAt).toEqual(consent.remindersConsentedAt)
    await put({ setupReminders: false })
    expect((await db!.select().from(emailPreferences))[0].remindersConsentedAt).toBeNull()
    expect((await put({})).status).toBe(400)
    expect((await put({ remindersConsentedAt: 'invented' })).status).toBe(400)
    runtime.config.reminderEmailProvider = undefined
    expect((await put({ setupReminders: true })).status).toBe(409)
    expect((await put({ setupReminders: false })).status).toBe(200)
  })

  it.each(['session', 'api-key', 'legacy-mcp'] as const)('authenticated %s traffic suppresses a queued reminder', async method => {
    await optInInactive()
    await discoverReminderEmails(db!, new Date(runtime.config.reminderEmailsEnabledAt!), now)
    const waiting: Promise<unknown>[] = []
    runtime.executionCtx = { waitUntil: p => { waiting.push(p) } }
    const headers: Record<string, string> = {}
    if (method === 'api-key') {
      const key = 'wvz_fixture-key-for-activity'
      await db!.insert(apiKeys).values({ orgId, name: 'Fixture key', keyHash: await hashApiKeyForStorage(key), keyPrefix: key.slice(0, 12) })
      headers.Authorization = `Bearer ${key}`
    }
    await db!.insert(sessions).values({ id: 'test-session', userId: owner, token: 'fixture-activity-session', activeOrganizationId: orgId, expiresAt: new Date(Date.now() + 3600_000), updatedAt: at(45 * 1440) })
    const app = createTestApp(runtime, { auth: createMockAuthSession(owner) })
    if (method === 'legacy-mcp') {
      const token = 'mcp_fixture-legacy-activity'
      const [server] = await db!.update(mcpServers).set({ authMode: 'bearer', bearerTokenHash: await hashApiKeyForStorage(token) }).returning()
      const response = await app.request(`/mcp/srv_${server.id}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Fixture', version: '1.0' } } }) })
      expect(response.status).toBe(200)
    } else {
      expect((await app.request('/api/v1/workspaces', { headers })).status).toBe(200)
    }
    await Promise.all(waiting)
    expect((await db!.select().from(emailPreferences))[0].lastActiveAt.getTime()).toBeGreaterThan(now.getTime())
    await processProductEmails(runtime, now)
    expect((await reminders())[0]?.status).toBe('skipped')
    expect(sent.some(message => message.subject.includes('Need a hand'))).toBe(false)
  })

})
