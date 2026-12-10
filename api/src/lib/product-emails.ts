import { and, eq, sql } from 'drizzle-orm'
import { emailPreferences, productEmailOutbox, users, workspaces, members, mcpServers, type Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import { EmailDeliveryError } from '@weavz/core/email'
import { productEmail, type ProductEmailKind } from '@weavz/core/product-email-templates'

const DAY = 86_400_000

export type EmailPreferenceChannel = 'workspace' | 'reminders'

async function signature(id: string, secret: string, channel: EmailPreferenceChannel): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(channel === 'workspace' ? `product-email-preferences:v1:${id}` : `product-email-preferences:v2:reminders:${id}`))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

export async function preferenceUrl(publicUrl: string, id: string, secret: string, channel: EmailPreferenceChannel = 'workspace'): Promise<string> {
  const url = new URL('/email/preferences', publicUrl)
  url.searchParams.set('id', id)
  if (channel === 'reminders') url.searchParams.set('channel', channel)
  url.searchParams.set('signature', await signature(id, secret, channel))
  return url.toString()
}

export async function verifyPreferenceToken(id: string, value: string, secret: string, channel: EmailPreferenceChannel = 'workspace'): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{64}$/.test(value)) return false
  const expected = await signature(id, secret, channel)
  let difference = 0
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ value.charCodeAt(i)
  return difference === 0
}

/** Database-derived events cover dashboard, OAuth, templates and API creation.
 * An explicit activation watermark prevents historical signup/server mail. */
export async function discoverProductEmails(db: Database, enabledAt: Date, now: Date): Promise<void> {
  const oldest = new Date(Math.max(enabledAt.getTime(), now.getTime() - 7 * DAY))
  const settled = new Date(now.getTime() - 2 * 60_000)
  await db.execute(sql`
    insert into product_email_outbox (user_id, kind, event_key, scheduled_at, created_at)
    select u.id, 'welcome', 'welcome:' || u.id, ${now.toISOString()}, greatest(u.created_at, u.updated_at)
    from users u
    where u.email_verified = true and u.created_at >= ${enabledAt.toISOString()} and u.updated_at >= ${oldest.toISOString()} and u.updated_at <= ${settled.toISOString()}
      and not exists (select 1 from product_email_outbox e where e.event_key = 'welcome:' || u.id)
    order by u.created_at limit 100 on conflict (event_key) do nothing
  `)
  await db.execute(sql`
    insert into product_email_outbox (user_id, workspace_id, kind, event_key, scheduled_at, created_at)
    select u.id, w.id, 'workspace_ready', 'workspace:' || w.id::text, ${now.toISOString()}, w.created_at
    from workspaces w
    join mcp_servers s on s.workspace_id = w.id and s.org_id = w.org_id and s.is_canonical = true
    join users u on u.id = s.created_by and u.email_verified = true
    join members m on m.user_id = u.id and m.organization_id = w.org_id
    where w.created_at >= ${oldest.toISOString()} and w.created_at <= ${settled.toISOString()} and w.suspended = false and w.suspended_at is null and s.suspended = false
      -- The welcome covers the first workspace; avoid two immediate messages.
      and u.created_at < w.created_at - interval '10 minutes'
      and not exists (select 1 from product_email_outbox e where e.event_key = 'workspace:' || w.id::text)
    order by w.created_at limit 100 on conflict (event_key) do nothing
  `)
}

/** Activity fallbacks also suppress candidates if a background heartbeat failed.
 * Legacy MCP is covered by recordEmailActivity at the protocol entry point. */
const reminderLastActivity = sql`greatest(p.last_active_at, p.reminders_consented_at,
  u.updated_at,
  (select max(s.updated_at) from sessions s where s.user_id = p.user_id),
  (select max(k.last_used_at) from api_keys k join members m on m.organization_id = k.org_id where m.user_id = p.user_id),
  (select max(t.last_used_at) from mcp_oauth_tokens t join mcp_servers s on s.id = t.mcp_server_id join members m on m.organization_id = s.org_id where m.user_id = p.user_id))`
const reminderEventKey = sql`'reminder:' || p.user_id || ':' || extract(epoch from p.reminders_consented_at)::text || ':' || extract(epoch from ${reminderLastActivity})::text`

export function remindersAvailable(config: Runtime['config'], now = new Date()): boolean {
  const enabledAt = new Date(config.reminderEmailsEnabledAt || '')
  return Number.isFinite(enabledAt.getTime()) && enabledAt <= now && config.reminderEmailProvider?.name === 'resend'
    && !!config.reminderEmailFrom && !!config.reminderEmailPostalAddress?.trim() && !!config.productEmailReplyTo && !!config.betterAuthSecret
}

function reminderEligible(enabledAt: Date, now: Date, allowlist?: string[]) {
  const recipient = allowlist?.length ? sql`lower(u.email) in (${sql.join(allowlist.map(value => sql`${value.toLowerCase()}`), sql`, `)})` : sql`true`
  return sql`${recipient} and p.setup_reminders = true and p.reminders_consented_at >= ${enabledAt.toISOString()} and u.email_verified = true
    and ${reminderLastActivity} <= ${new Date(now.getTime() - 14 * DAY).toISOString()}
    and not exists (select 1 from product_email_outbox recent where recent.user_id = p.user_id and recent.kind = 'return_reminder'
      and recent.event_key <> ${reminderEventKey} and recent.status <> 'skipped' and coalesce(recent.accepted_at, recent.send_started_at, recent.created_at) > ${new Date(now.getTime() - 30 * DAY).toISOString()})`
}

export async function discoverReminderEmails(db: Database, enabledAt: Date, now: Date, allowlist?: string[]): Promise<void> {
  await db.execute(sql`
    insert into product_email_outbox (user_id, kind, event_key, scheduled_at, created_at)
    select p.user_id, 'return_reminder', ${reminderEventKey}, ${now.toISOString()}, ${now.toISOString()}
    from email_preferences p join users u on u.id = p.user_id where ${reminderEligible(enabledAt, now, allowlist)}
      and not exists (select 1 from product_email_outbox e where e.event_key = ${reminderEventKey})
    order by p.user_id limit 100 on conflict (event_key) do nothing
  `)
}

async function reminderStillEligible(db: Database, id: string, enabledAt: Date, now: Date, allowlist?: string[]): Promise<boolean> {
  const result = await db.execute(sql`
    select e.id from product_email_outbox e join email_preferences p on p.user_id = e.user_id join users u on u.id = p.user_id
    where e.id = ${id} and e.event_key = ${reminderEventKey} and ${reminderEligible(enabledAt, now, allowlist)}
  `)
  return (Array.isArray(result) ? result : result.rows).length === 1
}

export interface ProductEmailSweepResult { enabled: boolean; accepted: number; skipped: number; failed: number; uncertain: number }

export async function processProductEmails(runtime: Runtime, now = new Date()): Promise<ProductEmailSweepResult> {
  const { db, config } = runtime
  const result: ProductEmailSweepResult = { enabled: false, accepted: 0, skipped: 0, failed: 0, uncertain: 0 }
  const transactionalAt = new Date(config.productEmailsEnabledAt || '')
  const reminderAt = new Date(config.reminderEmailsEnabledAt || '')
  const transactional = Number.isFinite(transactionalAt.getTime()) && transactionalAt <= now && config.emailProvider?.name === 'cloudflare' && !!config.productEmailFrom && !!config.productEmailReplyTo && !!config.betterAuthSecret
  const reminders = remindersAvailable(config, now)
  if (!transactional && !reminders) return result
  result.enabled = true
  if (transactional) await discoverProductEmails(db, transactionalAt, now)
  if (reminders) await discoverReminderEmails(db, reminderAt, now, config.reminderEmailRecipientAllowlist)
  // A terminated worker may have sent the message. Never automatically resend it.
  await db.update(productEmailOutbox).set({ status: 'uncertain', errorCode: 'interrupted_send' }).where(and(
    eq(productEmailOutbox.status, 'sending'), sql`${productEmailOutbox.sendStartedAt} < ${new Date(now.getTime() - 10 * 60_000).toISOString()}`,
  ))
  await db.update(productEmailOutbox).set({ status: 'pending', claimToken: null, errorCode: 'interrupted_preparation' }).where(and(
    eq(productEmailOutbox.status, 'claimed'), sql`${productEmailOutbox.claimedAt} < ${new Date(now.getTime() - 10 * 60_000).toISOString()}`,
  ))
  const claimed = await db.execute<{ id: string; claim_token: string }>(sql`
    with due as (
      select id from product_email_outbox where status = 'pending' and scheduled_at <= ${now.toISOString()}
        and ((${!!transactional} and kind in ('welcome', 'workspace_ready')) or (${reminders} and kind = 'return_reminder' and ${config.reminderEmailRecipientAllowlist?.length ? sql`exists (select 1 from users allowed where allowed.id = product_email_outbox.user_id and lower(allowed.email) in (${sql.join(config.reminderEmailRecipientAllowlist.map(value => sql`${value.toLowerCase()}`), sql`, `)}))` : sql`true`}))
      order by scheduled_at, id for update skip locked limit 10
    )
    update product_email_outbox e set status = 'claimed', claim_token = gen_random_uuid(), claimed_at = ${now.toISOString()}, attempts = e.attempts + 1
    from due where e.id = due.id returning e.id, e.claim_token
  `)
  for (const item of (Array.isArray(claimed) ? claimed : claimed.rows)) {
    let sendAttempted = false
    try {
      const [email] = await db.select().from(productEmailOutbox).where(and(eq(productEmailOutbox.id, item.id), eq(productEmailOutbox.claimToken, item.claim_token), eq(productEmailOutbox.status, 'claimed')))
      if (!email) continue // User/workspace deletion cascades queued messages.
      const reminder = email.kind === 'return_reminder'
      const enabledAt = reminder ? reminderAt : transactionalAt
      const provider = reminder ? config.reminderEmailProvider! : config.emailProvider!
      const from = reminder ? config.reminderEmailFrom! : config.productEmailFrom!
      const [user] = await db.select().from(users).where(eq(users.id, email.userId))
      const [preference] = await db.insert(emailPreferences).values({ userId: email.userId, lastActiveAt: now })
        .onConflictDoUpdate({ target: emailPreferences.userId, set: { userId: email.userId } }).returning()
      const workspace = email.workspaceId ? (await db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces)
        .innerJoin(mcpServers, and(eq(mcpServers.workspaceId, workspaces.id), eq(mcpServers.orgId, workspaces.orgId), eq(mcpServers.isCanonical, true), eq(mcpServers.suspended, false)))
        .innerJoin(members, and(eq(members.organizationId, workspaces.orgId), eq(members.userId, email.userId)))
        .where(and(eq(workspaces.id, email.workspaceId), eq(workspaces.suspended, false), sql`${workspaces.suspendedAt} is null`)).limit(1))[0] : null
      const allowed = !config.productEmailRecipientAllowlist?.length || config.productEmailRecipientAllowlist.includes(user?.email.toLowerCase())
      const skip = !user?.emailVerified || !allowed || email.createdAt < enabledAt || email.createdAt.getTime() < now.getTime() - 7 * DAY
        || (email.kind === 'workspace_ready' && (!workspace || !preference.workspaceNotifications))
        || (reminder && !await reminderStillEligible(db, email.id, reminderAt, now, config.reminderEmailRecipientAllowlist))
      if (skip) {
        await db.update(productEmailOutbox).set({ status: 'skipped', errorCode: 'not_eligible' }).where(and(eq(productEmailOutbox.id, email.id), eq(productEmailOutbox.claimToken, item.claim_token)))
        result.skipped++
        continue
      }
      if (email.kind === 'workspace_ready') {
        // Rapid workspace creation gets at most one confirmation per hour. A
        // definitive rate-limit retry retains its own reservation.
        const reserved = await db.update(emailPreferences).set({ workspaceNoticeId: email.id, workspaceNoticeAt: now })
          .where(and(eq(emailPreferences.userId, email.userId), eq(emailPreferences.workspaceNotifications, true),
            sql`(${emailPreferences.workspaceNoticeId} = ${email.id} or ${emailPreferences.workspaceNoticeAt} is null or ${emailPreferences.workspaceNoticeAt} < ${new Date(now.getTime() - 3600_000).toISOString()})`)).returning({ userId: emailPreferences.userId })
        if (!reserved.length) {
          await db.update(productEmailOutbox).set({ status: 'skipped', errorCode: 'coalesced' }).where(and(eq(productEmailOutbox.id, email.id), eq(productEmailOutbox.claimToken, item.claim_token)))
          result.skipped++
          continue
        }
      }
      const unsubscribeUrl = email.kind === 'welcome' ? undefined : await preferenceUrl(config.publicUrl, preference.publicId, config.betterAuthSecret!, reminder ? 'reminders' : 'workspace')
      const content = productEmail({
        kind: email.kind as ProductEmailKind, name: user.name, workspaceName: workspace?.name,
        dashboardUrl: `${(config.dashboardUrl || config.publicUrl).replace(/\/$/, '')}${workspace ? `/workspaces/${workspace.id}` : ''}`,
        unsubscribeUrl, postalAddress: reminder ? config.reminderEmailPostalAddress : undefined,
      })
      // Recheck consent/activity atomically with the send fence. A preference
      // change after this boundary cannot retract a provider request in flight.
      const owned = await db.update(productEmailOutbox).set({ status: 'sending', sendStartedAt: now }).where(and(
        eq(productEmailOutbox.id, email.id), eq(productEmailOutbox.claimToken, item.claim_token), eq(productEmailOutbox.status, 'claimed'),
        reminder ? sql`exists (select 1 from email_preferences p join users u on u.id = p.user_id
          where p.user_id = ${email.userId} and ${reminderEventKey} = ${email.eventKey} and ${reminderEligible(reminderAt, now, config.reminderEmailRecipientAllowlist)})` : undefined,
      )).returning({ id: productEmailOutbox.id })
      if (!owned.length) {
        if (reminder) {
          const skipped = await db.update(productEmailOutbox).set({ status: 'skipped', errorCode: 'not_eligible' }).where(and(
            eq(productEmailOutbox.id, email.id), eq(productEmailOutbox.claimToken, item.claim_token), eq(productEmailOutbox.status, 'claimed'),
          )).returning({ id: productEmailOutbox.id })
          result.skipped += skipped.length
        }
        continue
      }
      try {
        sendAttempted = true
        const receipt = await provider.send({
          to: user.email, from, replyTo: config.productEmailReplyTo!, ...content,
          headers: { 'X-Weavz-Email-ID': email.id, ...(unsubscribeUrl ? { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}) },
        }, email.id)
        await db.update(productEmailOutbox).set({ status: 'accepted', provider: provider.name, providerMessageId: receipt.messageId, acceptedAt: now, errorCode: null }).where(and(eq(productEmailOutbox.id, email.id), eq(productEmailOutbox.claimToken, item.claim_token)))
        result.accepted++
      } catch (error) {
        const delivery = error instanceof EmailDeliveryError ? error : new EmailDeliveryError('uncertain', 'unknown')
        const retry = delivery.disposition === 'retry' && email.attempts < 5
        const status = retry ? 'pending' : delivery.disposition === 'retry' ? 'failed' : delivery.disposition
        await db.update(productEmailOutbox).set({
          status, provider: provider.name, errorCode: delivery.code,
          scheduledAt: new Date(now.getTime() + (delivery.retryAfterMs ?? Math.min(3600_000, 60_000 * 2 ** email.attempts))),
        }).where(and(eq(productEmailOutbox.id, email.id), eq(productEmailOutbox.claimToken, item.claim_token)))
        if (status === 'uncertain') result.uncertain++
        if (status === 'failed') result.failed++
      }
    } catch {
      // A deleted recipient or failed preparation must not strand the rest of
      // the batch. Once a send was attempted, only reconciliation is safe.
      await db.update(productEmailOutbox).set({
        status: sendAttempted ? 'uncertain' : 'pending', errorCode: sendAttempted ? 'receipt_persistence_failed' : 'preparation_failed',
        scheduledAt: new Date(now.getTime() + 120_000),
      }).where(and(eq(productEmailOutbox.id, item.id), eq(productEmailOutbox.claimToken, item.claim_token)))
      if (sendAttempted) result.uncertain++
    }
  }
  return result
}
