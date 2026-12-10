import { describe, it, expect } from 'vitest'

/**
 * Unit tests for member-related schemas, invitation email verification,
 * and trigger polling interval schema validation.
 */

import { updateMemberSchema, createInvitationSchema } from '../../src/schemas/members'
import { enableTriggerSchema } from '../../src/schemas/triggers'

// ─── updateMemberSchema ────────────────────────────────────────────────────

describe('updateMemberSchema', () => {
  it('accepts valid role: owner', () => {
    expect(updateMemberSchema.safeParse({ role: 'owner' }).success).toBe(true)
  })

  it('accepts valid role: admin', () => {
    expect(updateMemberSchema.safeParse({ role: 'admin' }).success).toBe(true)
  })

  it('accepts valid role: member', () => {
    expect(updateMemberSchema.safeParse({ role: 'member' }).success).toBe(true)
  })

  it('rejects invalid role: superadmin', () => {
    expect(updateMemberSchema.safeParse({ role: 'superadmin' }).success).toBe(false)
  })

  it('rejects invalid role: god', () => {
    expect(updateMemberSchema.safeParse({ role: 'god' }).success).toBe(false)
  })

  it('rejects empty object (role is required)', () => {
    expect(updateMemberSchema.safeParse({}).success).toBe(false)
  })
})

// ─── createInvitationSchema ────────────────────────────────────────────────

describe('createInvitationSchema', () => {
  it('accepts valid email with no role', () => {
    const result = createInvitationSchema.safeParse({ email: 'test@example.com' })
    expect(result.success).toBe(true)
  })

  it('accepts valid email with valid role', () => {
    const result = createInvitationSchema.safeParse({ email: 'test@example.com', role: 'admin' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.role).toBe('admin')
  })

  it('rejects invalid email format', () => {
    expect(createInvitationSchema.safeParse({ email: 'not-an-email' }).success).toBe(false)
  })

  it('rejects missing email', () => {
    expect(createInvitationSchema.safeParse({ role: 'member' }).success).toBe(false)
  })

  it('rejects invalid role: god', () => {
    expect(createInvitationSchema.safeParse({ email: 'a@b.com', role: 'god' }).success).toBe(false)
  })
})

// ─── Invitation email verification logic ───────────────────────────────────

describe('Invitation email verification logic', () => {
  // This mirrors the exact check in api/src/routes/members.ts:187
  function canAcceptInvitation(userEmail: string, invitationEmail: string): boolean {
    return userEmail.toLowerCase() === invitationEmail.toLowerCase()
  }

  it('allows matching emails (exact case)', () => {
    expect(canAcceptInvitation('alice@example.com', 'alice@example.com')).toBe(true)
  })

  it('allows matching emails (case insensitive)', () => {
    expect(canAcceptInvitation('Alice@Example.COM', 'alice@example.com')).toBe(true)
  })

  it('blocks mismatched emails', () => {
    expect(canAcceptInvitation('bob@example.com', 'alice@example.com')).toBe(false)
  })

  it('blocks similar but different domains', () => {
    expect(canAcceptInvitation('alice@example.org', 'alice@example.com')).toBe(false)
  })
})

// ─── enableTriggerSchema pollingIntervalMinutes ────────────────────────────

describe('enableTriggerSchema pollingIntervalMinutes', () => {
  const base = {
    integrationName: 'test',
    triggerName: 'test',
    callbackUrl: 'https://example.com/callback',
    workspaceId: '550e8400-e29b-41d4-a716-446655440099',
  }

  it('accepts valid pollingIntervalMinutes', () => {
    const result = enableTriggerSchema.safeParse({ ...base, pollingIntervalMinutes: 5 })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.pollingIntervalMinutes).toBe(5)
  })

  it('rejects pollingIntervalMinutes < 1', () => {
    expect(enableTriggerSchema.safeParse({ ...base, pollingIntervalMinutes: 0 }).success).toBe(false)
  })

  it('rejects pollingIntervalMinutes > 1440', () => {
    expect(enableTriggerSchema.safeParse({ ...base, pollingIntervalMinutes: 1441 }).success).toBe(false)
  })

  it('rejects non-integer pollingIntervalMinutes', () => {
    expect(enableTriggerSchema.safeParse({ ...base, pollingIntervalMinutes: 2.5 }).success).toBe(false)
  })

  it('allows missing pollingIntervalMinutes (optional)', () => {
    const result = enableTriggerSchema.safeParse(base)
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.pollingIntervalMinutes).toBeUndefined()
  })

  it('accepts configured workspace integration targeting', () => {
    const result = enableTriggerSchema.safeParse({
      ...base,
      workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440010',
    })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.workspaceIntegrationId).toBe('550e8400-e29b-41d4-a716-446655440010')
  })
})
