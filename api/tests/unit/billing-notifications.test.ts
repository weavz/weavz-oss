import { describe, expect, it } from 'vitest'
import { billingDashboardUrl, formatBillingQuantity, shouldSendLimitWarning } from '@weavz/core/billing'

describe('Billing Notifications', () => {
  it('uses the 80% limit warning threshold for finite limits', () => {
    expect(shouldSendLimitWarning(79, 100)).toBe(false)
    expect(shouldSendLimitWarning(80, 100)).toBe(true)
    expect(shouldSendLimitWarning(81, 100)).toBe(true)
    expect(shouldSendLimitWarning(80, Infinity)).toBe(false)
    expect(shouldSendLimitWarning(1, 0)).toBe(false)
  })

  it('formats billing usage values for emails', () => {
    expect(formatBillingQuantity('actions', 123456)).toBe('123,456')
    expect(formatBillingQuantity('sandboxSeconds', 7200)).toBe('2 hr')
    expect(formatBillingQuantity('storageBytes', 2 * 1024 * 1024 * 1024)).toBe('2 GB')
    expect(formatBillingQuantity('kvEntries', Infinity)).toBe('Unlimited')
  })

  it('builds dashboard billing URLs from the configured app URL', () => {
    expect(billingDashboardUrl({ dashboardUrl: 'https://app.weavz.io/' })).toBe('https://app.weavz.io/billing')
    expect(billingDashboardUrl({ publicUrl: 'https://api.weavz.io' })).toBe('https://api.weavz.io/billing')
  })
})
