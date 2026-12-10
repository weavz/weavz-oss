import { Hono } from 'hono'
import { members, users, workspaceMembers, invitations, workspaces, organizations } from '@weavz/core/db'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { invitationEmail, requireOrgScope, sendEmail } from '@weavz/core/auth'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import type { Runtime } from '@weavz/core/providers'
import { createMemberSchema, updateMemberSchema, createInvitationSchema, createWorkspaceMemberSchema } from '../schemas/members'
import { enqueueBillingQuotaResultWarning } from '../lib/billing/limit-warnings'
import type { AppBindings, AppContext } from './_helpers'
import { requireDashboardSession, requireOrg, errorResponse, isUniqueViolation, requiredParam, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

function normalizeInviteEmail(email: string): string {
  return email.trim().toLowerCase()
}

function roleCanManageInvites(role: string | null | undefined): boolean {
  return roleParts(role).some(part => part === 'owner' || part === 'admin')
}

function roleParts(role: string | null | undefined): string[] {
  return role ? role.split(',').map(part => part.trim()).filter(Boolean) : []
}

function isOwnerRole(role: string | null | undefined): boolean {
  return roleParts(role).includes('owner')
}

function getInvitationAcceptUrl(runtime: Runtime, invitationId: string) {
  const dashboardUrl = runtime.config.dashboardUrl || runtime.config.publicUrl
  return `${dashboardUrl.replace(/\/$/, '')}/invite/${invitationId}`
}

async function getMemberManagerContext(c: AppContext) {
  const runtime = c.get('runtime')
  const authContext = c.get('authContext')
  const orgId = c.get('orgId')
  const userId = c.get('userId')

  if (authContext?.authMethod !== 'session' && !(authContext?.authMethod === 'service_key' && userId)) {
    return { actorUserId: userId, actorRole: null, actorIsOwner: true }
  }

  if (!userId) return { error: errorResponse(c, 403, 'Only organization admins can manage members', 'FORBIDDEN') }

  const [actor] = await runtime.db
    .select({ role: members.role })
    .from(members)
    .where(and(eq(members.organizationId, orgId), eq(members.userId, userId)))
    .limit(1)

  if (!actor) return { error: errorResponse(c, 403, 'Not a member of this organization', 'FORBIDDEN') }
  if (!roleCanManageInvites(actor.role)) {
    return { error: errorResponse(c, 403, 'Only organization admins can manage members', 'FORBIDDEN') }
  }

  return {
    actorUserId: userId,
    actorRole: actor.role,
    actorIsOwner: isOwnerRole(actor.role),
  }
}

async function getInviteEmailContext(runtime: Runtime, orgId: string, userId?: string) {
  const { db } = runtime
  const [organization] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)

  if (!organization) return { error: 'Organization not found' as const }

  if (!userId) {
    return {
      orgName: organization.name,
      inviterName: 'A Weavz administrator',
      inviterRole: null,
    }
  }

  const [inviter] = await db
    .select({
      role: members.role,
      userName: users.name,
      userEmail: users.email,
    })
    .from(members)
    .innerJoin(users, eq(members.userId, users.id))
    .where(and(eq(members.organizationId, orgId), eq(members.userId, userId)))
    .limit(1)

  if (!inviter) return { error: 'Not a member of this organization' as const }
  if (!roleCanManageInvites(inviter.role)) return { error: 'Only organization admins can invite members' as const }

  return {
    orgName: organization.name,
    inviterName: inviter.userName || inviter.userEmail || 'A teammate',
    inviterRole: inviter.role,
  }
}

async function sendMemberInvitationEmail(runtime: Runtime, input: {
  invitationId: string
  email: string
  role: string
  orgName: string
  inviterName: string
}) {
  const email = invitationEmail({
    inviterName: input.inviterName,
    orgName: input.orgName,
    role: input.role,
    acceptUrl: getInvitationAcceptUrl(runtime, input.invitationId),
  })

  await sendEmail(runtime.config.emailProvider, {
    to: input.email,
    subject: email.subject,
    html: email.html,
  }, {
    from: runtime.config.emailFrom,
    requireConfigured: true,
  })
}

route.post('/api/v1/members', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const body = await c.req.json()
  const parsed = createMemberSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const manager = await getMemberManagerContext(c)
  if ('error' in manager) return manager.error
  const nextRole = parsed.data.role || 'member'
  if (nextRole === 'owner' && !manager.actorIsOwner) {
    return errorResponse(c, 403, 'Only organization owners can add another owner', 'FORBIDDEN')
  }

  const quota = await checkResourceQuota(db, cache, orgId, 'members', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId,
    metric: 'members',
    metricLabel: 'Team members',
    quota,
  })
  if (!quota.allowed) {
    return errorResponse(c, 403, `Member limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan)`, 'QUOTA_EXCEEDED', quota)
  }

  try {
    const [member] = await db.insert(members).values({
      id: crypto.randomUUID(), organizationId: orgId, userId: parsed.data.userId, role: nextRole,
    }).returning()
    return c.json({ member }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Member already exists', 'DUPLICATE')
    throw error
  }
})

route.get('/api/v1/members', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const results = await db
    .select({
      id: members.id,
      organizationId: members.organizationId,
      userId: members.userId,
      role: members.role,
      createdAt: members.createdAt,
      userName: users.name,
      userEmail: users.email,
      userImage: users.image,
    })
    .from(members)
    .leftJoin(users, eq(members.userId, users.id))
    .where(eq(members.organizationId, orgId))
  return c.json({ members: results, total: results.length })
})

route.patch('/api/v1/members/:id', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')
  const body = await c.req.json()
  const parsed = updateMemberSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const manager = await getMemberManagerContext(c)
  if ('error' in manager) return manager.error

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from members where organization_id = ${orgId} for update`)

    const [target] = await tx.select().from(members)
      .where(and(eq(members.id, id), eq(members.organizationId, orgId)))
      .limit(1)

    if (!target) return { response: errorResponse(c, 404, 'Member not found', 'NOT_FOUND') }

    const currentIsOwner = isOwnerRole(target.role)
    const nextIsOwner = parsed.data.role === 'owner'

    if ((currentIsOwner || nextIsOwner) && !manager.actorIsOwner) {
      return { response: errorResponse(c, 403, 'Only organization owners can change owner access', 'FORBIDDEN') }
    }

    if (manager.actorUserId === target.userId && currentIsOwner && !nextIsOwner) {
      return { response: errorResponse(c, 403, 'You cannot remove your own owner access', 'FORBIDDEN') }
    }

    if (currentIsOwner && !nextIsOwner) {
      const ownerRows = await tx
        .select({ id: members.id, role: members.role })
        .from(members)
        .where(eq(members.organizationId, orgId))

      if (!ownerRows.some(row => row.id !== id && isOwnerRole(row.role))) {
        return { response: errorResponse(c, 403, 'An organization must keep at least one owner', 'LAST_OWNER') }
      }
    }

    const [member] = await tx.update(members)
      .set({ role: parsed.data.role })
      .where(and(eq(members.id, id), eq(members.organizationId, orgId)))
      .returning()

    return { member }
  })

  if ('response' in outcome) return outcome.response
  return c.json({ member: outcome.member })
})

route.delete('/api/v1/members/:id', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')

  const manager = await getMemberManagerContext(c)
  if ('error' in manager) return manager.error

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from members where organization_id = ${orgId} for update`)

    const [target] = await tx.select({ id: members.id, userId: members.userId, role: members.role }).from(members)
      .where(and(eq(members.id, id), eq(members.organizationId, orgId)))
      .limit(1)

    if (!target) return { response: errorResponse(c, 404, 'Member not found', 'NOT_FOUND') }

    if (manager.actorUserId === target.userId) {
      return { response: errorResponse(c, 403, 'You cannot remove your own member access', 'FORBIDDEN') }
    }

    if (isOwnerRole(target.role) && !manager.actorIsOwner) {
      return { response: errorResponse(c, 403, 'Only organization owners can remove another owner', 'FORBIDDEN') }
    }

    if (isOwnerRole(target.role)) {
      const ownerRows = await tx
        .select({ id: members.id, role: members.role })
        .from(members)
        .where(eq(members.organizationId, orgId))

      if (!ownerRows.some(row => row.id !== id && isOwnerRole(row.role))) {
        return { response: errorResponse(c, 403, 'An organization must keep at least one owner', 'LAST_OWNER') }
      }
    }

    const result = await tx.delete(members)
      .where(and(eq(members.id, id), eq(members.organizationId, orgId)))
      .returning({ id: members.id })

    if (result.length === 0) return { response: errorResponse(c, 404, 'Member not found', 'NOT_FOUND') }
    return { deleted: true }
  })

  if ('response' in outcome) return outcome.response
  return c.json({ deleted: true, id })
})

// ── Invitations ─────────────────────────────────────────────────────

route.post('/api/v1/members/invite', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const body = await c.req.json()
  const parsed = createInvitationSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const { role, organizationId } = parsed.data
  const email = normalizeInviteEmail(parsed.data.email)
  const targetOrgId = organizationId || orgId
  if (targetOrgId !== orgId) return errorResponse(c, 403, 'Cannot invite to another organization', 'FORBIDDEN')

  const inviterId = c.get('userId') || null
  const context = await getInviteEmailContext(runtime, orgId, inviterId || undefined)
  if ('error' in context) return errorResponse(c, 403, String(context.error), 'FORBIDDEN')

  if ((role || 'member') === 'owner' && context.inviterRole && !context.inviterRole.split(',').map(part => part.trim()).includes('owner')) {
    return errorResponse(c, 403, 'Only organization owners can invite another owner', 'FORBIDDEN')
  }

  const quota = await checkResourceQuota(db, cache, orgId, 'members', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId,
    metric: 'members',
    metricLabel: 'Team members',
    quota,
  })
  if (!quota.allowed) {
    return errorResponse(c, 403, `Member limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan)`, 'QUOTA_EXCEEDED', quota)
  }

  const [existingMember] = await db
    .select({ id: members.id })
    .from(members)
    .innerJoin(users, eq(members.userId, users.id))
    .where(and(eq(members.organizationId, orgId), eq(users.email, email)))
    .limit(1)

  if (existingMember) return errorResponse(c, 409, 'User is already a member of this organization', 'DUPLICATE')

  const [existingInvitation] = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(and(eq(invitations.organizationId, orgId), eq(invitations.email, email), eq(invitations.status, 'pending')))
    .limit(1)

  if (existingInvitation) return errorResponse(c, 409, 'Invitation already sent to this email', 'DUPLICATE')

  const id = crypto.randomUUID()
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days

  try {
    const [invitation] = await db.insert(invitations).values({
      id,
      email,
      inviterId,
      organizationId: orgId,
      role: role || 'member',
      status: 'pending',
      expiresAt,
    }).returning()
    const acceptUrl = getInvitationAcceptUrl(runtime, invitation.id)

    try {
      await sendMemberInvitationEmail(runtime, {
        invitationId: invitation.id,
        email: invitation.email,
        role: invitation.role,
        orgName: context.orgName,
        inviterName: context.inviterName,
      })
    } catch (error) {
      console.error('[Members] Failed to send organization invitation email:', error)
      return errorResponse(
        c,
        502,
        'Invitation was created, but the email could not be sent. Use Resend invite after checking email configuration.',
        'EMAIL_SEND_FAILED',
        { invitation, acceptUrl },
      )
    }

    return c.json({ invitation, acceptUrl }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Invitation already sent to this email', 'DUPLICATE')
    throw error
  }
})

route.get('/api/v1/members/invitations', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const manager = await getMemberManagerContext(c)
  if ('error' in manager) return manager.error

  const results = await db.select().from(invitations)
    .where(eq(invitations.organizationId, orgId))

  return c.json({ invitations: results, total: results.length })
})

route.delete('/api/v1/members/invitations/:id', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')

  const manager = await getMemberManagerContext(c)
  if ('error' in manager) return manager.error

  const [invitation] = await db.select({ role: invitations.role })
    .from(invitations)
    .where(and(eq(invitations.id, id), eq(invitations.organizationId, orgId)))
    .limit(1)

  if (!invitation) return errorResponse(c, 404, 'Invitation not found', 'NOT_FOUND')
  if (invitation.role === 'owner' && !manager.actorIsOwner) {
    return errorResponse(c, 403, 'Only organization owners can revoke an owner invitation', 'FORBIDDEN')
  }

  const result = await db.delete(invitations)
    .where(and(eq(invitations.id, id), eq(invitations.organizationId, orgId)))
    .returning({ id: invitations.id })

  if (result.length === 0) return errorResponse(c, 404, 'Invitation not found', 'NOT_FOUND')
  return c.json({ deleted: true, id })
})

route.post('/api/v1/members/invitations/:id/resend', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const userId = c.get('userId') || undefined
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')

  const context = await getInviteEmailContext(runtime, orgId, userId)
  if ('error' in context) return errorResponse(c, 403, String(context.error), 'FORBIDDEN')

  const [invitation] = await db
    .select()
    .from(invitations)
    .where(and(eq(invitations.id, id), eq(invitations.organizationId, orgId), eq(invitations.status, 'pending')))
    .limit(1)

  if (!invitation) return errorResponse(c, 404, 'Pending invitation not found', 'NOT_FOUND')
  if (invitation.role === 'owner' && context.inviterRole && !isOwnerRole(context.inviterRole)) {
    return errorResponse(c, 403, 'Only organization owners can resend an owner invitation', 'FORBIDDEN')
  }

  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const [updated] = await db
    .update(invitations)
    .set({ expiresAt })
    .where(eq(invitations.id, id))
    .returning()

  const invite = updated || invitation
  const acceptUrl = getInvitationAcceptUrl(runtime, invite.id)

  try {
    await sendMemberInvitationEmail(runtime, {
      invitationId: invite.id,
      email: invite.email,
      role: invite.role,
      orgName: context.orgName,
      inviterName: context.inviterName,
    })
  } catch (error) {
    console.error('[Members] Failed to resend organization invitation email:', error)
    return errorResponse(
      c,
      502,
      'Invite email could not be sent. Check email configuration and try again.',
      'EMAIL_SEND_FAILED',
      { invitation: invite, acceptUrl },
    )
  }

  return c.json({ invitation: invite, acceptUrl })
})

route.post('/api/v1/members/invitations/:id/accept', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const userId = c.get('userId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')

  if (!userId) return errorResponse(c, 401, 'Authentication required', 'UNAUTHORIZED')

  const [invitation] = await db.select().from(invitations)
    .where(and(eq(invitations.id, id), eq(invitations.status, 'pending')))
    .limit(1)

  if (!invitation) return errorResponse(c, 404, 'Invitation not found or already accepted', 'NOT_FOUND')
  if (new Date() > invitation.expiresAt) return errorResponse(c, 400, 'Invitation has expired', 'EXPIRED')

  // Verify the accepting user's email matches the invitation
  const [user] = await db.select({ email: users.email })
    .from(users).where(eq(users.id, userId)).limit(1)
  if (!user) return errorResponse(c, 404, 'User not found', 'NOT_FOUND')
  if (user.email.toLowerCase() !== invitation.email.toLowerCase()) {
    return errorResponse(c, 403, 'This invitation is not for your email address', 'FORBIDDEN')
  }

  // Create membership
  try {
    const [member] = await db.insert(members).values({
      id: crypto.randomUUID(),
      organizationId: invitation.organizationId,
      userId,
      role: invitation.role,
    }).returning()

    // Mark invitation as accepted
    await db.update(invitations)
      .set({ status: 'accepted' })
      .where(eq(invitations.id, id))

    return c.json({ member })
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Already a member of this organization', 'DUPLICATE')
    throw error
  }
})

// ── Workspace Members ──────────────────────────────────────────────────

route.post('/api/v1/workspace-members', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const runtime = c.get('runtime')
  const { db } = runtime
  const body = await c.req.json()
  const parsed = createWorkspaceMemberSchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  // Verify workspace belongs to current org
  const orgId = c.get('orgId')
  const [workspace] = await db.select({ orgId: workspaces.orgId })
    .from(workspaces)
    .where(eq(workspaces.id, parsed.data.workspaceId))
    .limit(1)

  if (!workspace || workspace.orgId !== orgId) return errorResponse(c, 404, 'Workspace not found', 'NOT_FOUND')

  try {
    const [wm] = await db.insert(workspaceMembers).values({
      workspaceId: parsed.data.workspaceId,
      memberId: parsed.data.memberId,
      role: parsed.data.role || 'member',
    }).returning()
    return c.json({ workspaceMember: wm }, 201)
  } catch (error: unknown) {
    if (isUniqueViolation(error)) return errorResponse(c, 409, 'Workspace member already exists', 'DUPLICATE')
    throw error
  }
})

route.delete('/api/v1/workspace-members/:id', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredParam(c, 'id')

  // Verify the workspace member belongs to a workspace in the current org
  const [wm] = await db.select({ id: workspaceMembers.id, workspaceId: workspaceMembers.workspaceId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.id, id))
    .limit(1)

  if (!wm) return errorResponse(c, 404, 'Workspace member not found', 'NOT_FOUND')

  const [workspace] = await db.select({ orgId: workspaces.orgId })
    .from(workspaces)
    .where(eq(workspaces.id, wm.workspaceId))
    .limit(1)

  if (!workspace || workspace.orgId !== orgId) return errorResponse(c, 404, 'Workspace member not found', 'NOT_FOUND')

  await db.delete(workspaceMembers).where(eq(workspaceMembers.id, id))
  return c.json({ deleted: true, id })
})

export default route
