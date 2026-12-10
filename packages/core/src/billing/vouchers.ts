import { and, eq, gt, isNull, lt, lte, or, sql } from 'drizzle-orm'
import type { Database } from '../db/client'
import { adminEntitlementGrants, voucherCodes, voucherRedemptions } from '../db/schema'
import { generateSecureToken, hashString } from '../crypto'
import type { CacheProvider } from '../providers/types'
import { getOrgPlan, invalidatePlanCache, PLAN_HIERARCHY, type PlanName } from './plans'

export const VOUCHER_CODE_MIN_LENGTH = 3
export const VOUCHER_CODE_MAX_LENGTH = 64
export const VOUCHER_MAX_MONTHS = 36
export const VOUCHER_PLAN_NAMES = ['pro', 'team', 'scale'] as const

export type VoucherPlanName = typeof VOUCHER_PLAN_NAMES[number]
export type VoucherType = 'plan' | 'addon'
export type VoucherRedemptionMode = 'generic' | 'one_off'

export class VoucherError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message)
    this.name = 'VoucherError'
  }
}

export function normalizeVoucherCode(value: string): string {
  const normalized = value.trim().replace(/\s+/g, '').toUpperCase()
  if (
    normalized.length < VOUCHER_CODE_MIN_LENGTH
    || normalized.length > VOUCHER_CODE_MAX_LENGTH
    || !/^[A-Z0-9][A-Z0-9_-]*$/.test(normalized)
  ) {
    throw new VoucherError(
      'INVALID_VOUCHER_CODE',
      'Access codes must be 3-64 characters and use letters, numbers, hyphens, or underscores.',
      400,
    )
  }
  return normalized
}

export async function hashVoucherCode(code: string): Promise<string> {
  return hashString(`weavz:voucher:${normalizeVoucherCode(code)}`)
}

export function voucherCodePrefix(normalizedCode: string): string {
  const code = normalizeVoucherCode(normalizedCode)
  if (code.length <= 12) return `${code.length}-char code`
  return `${code.slice(0, 8)}...${code.slice(-2)}`
}

export function generateVoucherCode(prefix = 'WVZ'): string {
  const safePrefix = normalizeVoucherCode(prefix).slice(0, 12)
  const randomPart = generateSecureToken(12)
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 16)
  return `${safePrefix}-${randomPart}`
}

export function addVoucherMonths(date: Date, months: number): Date {
  const next = new Date(date)
  next.setMonth(next.getMonth() + months)
  return next
}

function isPlanName(value: string | null): value is PlanName {
  return Boolean(value && value in PLAN_HIERARCHY)
}

async function describeUnavailableVoucher(tx: Database, codeHash: string, orgId: string, now: Date): Promise<VoucherError> {
  const [voucher] = await tx
    .select()
    .from(voucherCodes)
    .where(eq(voucherCodes.codeHash, codeHash))
    .limit(1)

  if (!voucher) return new VoucherError('VOUCHER_NOT_FOUND', 'Access code not found.', 404)
  if (voucher.revokedAt) return new VoucherError('VOUCHER_REVOKED', 'This access code is no longer active.', 409)
  if (voucher.validFrom > now) return new VoucherError('VOUCHER_NOT_ACTIVE', 'This access code is not active yet.', 409)
  if (voucher.validUntil && voucher.validUntil <= now) return new VoucherError('VOUCHER_EXPIRED', 'This access code has expired.', 409)
  if (voucher.targetOrgId && voucher.targetOrgId !== orgId) {
    return new VoucherError('VOUCHER_NOT_ELIGIBLE', 'This access code is not valid for the active organization.', 403)
  }
  if (voucher.maxRedemptions !== null && voucher.redemptionCount >= voucher.maxRedemptions) {
    return new VoucherError('VOUCHER_EXHAUSTED', 'This access code has already reached its redemption limit.', 409)
  }
  return new VoucherError('VOUCHER_UNAVAILABLE', 'This access code cannot be applied.', 409)
}

export async function redeemVoucherCode(params: {
  db: Database
  cache: CacheProvider
  orgId: string
  userId: string
  code: string
}) {
  const normalizedCode = normalizeVoucherCode(params.code)
  const codeHash = await hashVoucherCode(normalizedCode)
  const now = new Date()
  const currentPlan = await getOrgPlan(params.db, params.cache, params.orgId)

  const result = await params.db.transaction(async (tx) => {
    const [voucher] = await tx
      .update(voucherCodes)
      .set({
        redemptionCount: sql<number>`${voucherCodes.redemptionCount} + 1`,
        updatedAt: now,
      })
      .where(and(
        eq(voucherCodes.codeHash, codeHash),
        isNull(voucherCodes.revokedAt),
        lte(voucherCodes.validFrom, now),
        or(isNull(voucherCodes.validUntil), gt(voucherCodes.validUntil, now)),
        or(isNull(voucherCodes.targetOrgId), eq(voucherCodes.targetOrgId, params.orgId)),
        or(isNull(voucherCodes.maxRedemptions), lt(voucherCodes.redemptionCount, voucherCodes.maxRedemptions)),
      ))
      .returning()

    if (!voucher) {
      throw await describeUnavailableVoucher(tx as unknown as Database, codeHash, params.orgId, now)
    }

    if (voucher.type === 'plan') {
      if (!isPlanName(voucher.plan)) {
        throw new VoucherError('VOUCHER_INVALID_BENEFIT', 'This access code cannot be applied.', 409)
      }
      if (PLAN_HIERARCHY[currentPlan] >= PLAN_HIERARCHY[voucher.plan]) {
        throw new VoucherError(
          'PLAN_ALREADY_INCLUDED',
          `Your active organization already has ${voucher.plan} or higher plan access.`,
          409,
        )
      }
    }

    const [redemption] = await tx
      .insert(voucherRedemptions)
      .values({
        voucherId: voucher.id,
        orgId: params.orgId,
        redeemedBy: params.userId,
        metadata: {
          voucherName: voucher.name,
          voucherType: voucher.type,
          plan: voucher.plan,
          addonId: voucher.addonId,
          quantity: voucher.quantity,
          durationMonths: voucher.durationMonths,
        },
      })
      .onConflictDoNothing({
        target: [voucherRedemptions.voucherId, voucherRedemptions.orgId],
      })
      .returning()

    if (!redemption) {
      throw new VoucherError('VOUCHER_ALREADY_REDEEMED', 'This organization has already used this access code.', 409)
    }

    const startsAt = now
    const expiresAt = addVoucherMonths(startsAt, voucher.durationMonths)
    const [grant] = await tx
      .insert(adminEntitlementGrants)
      .values({
        orgId: params.orgId,
        type: voucher.type,
        plan: voucher.type === 'plan' ? voucher.plan : null,
        addonId: voucher.type === 'addon' ? voucher.addonId : null,
        quantity: voucher.quantity,
        startsAt,
        expiresAt,
        reason: voucher.reason || `Voucher: ${voucher.name}`,
        grantedBy: voucher.createdBy,
      })
      .returning()

    await tx
      .update(voucherRedemptions)
      .set({
        grantId: grant.id,
        metadata: {
          voucherName: voucher.name,
          voucherType: voucher.type,
          plan: voucher.plan,
          addonId: voucher.addonId,
          quantity: voucher.quantity,
          durationMonths: voucher.durationMonths,
          grantId: grant.id,
          expiresAt: expiresAt.toISOString(),
        },
      })
      .where(eq(voucherRedemptions.id, redemption.id))

    return { voucher, redemption: { ...redemption, grantId: grant.id }, grant }
  })

  await Promise.all([
    invalidatePlanCache(params.cache, params.orgId),
    params.cache.delete(`usage:${params.orgId}`),
  ])

  return {
    ...result,
    normalizedCode,
  }
}
