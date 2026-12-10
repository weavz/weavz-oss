import { describe, it, expect } from 'vitest'
import {
  verificationEmail,
  passwordResetEmail,
  invitationEmail,
  endUserInviteEmail,
  billingAddonPurchasedEmail,
  billingLimitWarningEmail,
  billingPlanChangedEmail,
  billingPlanPurchasedEmail,
  billingSubscriptionDowngradeEmail,
} from '@weavz/core/auth'

function expectBrandedShell(html: string) {
  expect(html).toContain('https://weavz.io/icon-512.png')
  expect(html).toContain('#0B0A08')
  expect(html).toContain('#EAAC7A')
  expect(html).toContain('A product of Fnctn Inc.')
  expect(html).not.toContain('#6d28d9')
  expect(html).not.toContain('#7c3aed')
  expect(html).not.toContain('linear-gradient(135deg,#6d28d9,#4f46e5)')
}

describe('Email Templates', () => {
  describe('verificationEmail', () => {
    it('returns subject and html', () => {
      const result = verificationEmail('https://example.com/verify?token=abc')
      expect(result.subject).toBe('Verify your email — Weavz')
      expect(result.html).toBeTruthy()
    })

    it('includes the verification URL in html', () => {
      const url = 'https://app.weavz.dev/verify-email?token=test123'
      const result = verificationEmail(url)
      expect(result.html).toContain(url)
    })

    it('includes Weavz branding', () => {
      const result = verificationEmail('https://example.com')
      expect(result.html).toContain('Weavz')
      expect(result.html).toContain('Verify your email')
      expect(result.html).toContain('Verify Email')
    })

    it('is valid HTML', () => {
      const result = verificationEmail('https://example.com')
      expect(result.html).toContain('<!DOCTYPE html>')
      expect(result.html).toContain('</html>')
    })

    it('uses the branded Weavz email shell', () => {
      const result = verificationEmail('https://example.com')
      expectBrandedShell(result.html)
    })
  })

  describe('invitationEmail', () => {
    it('includes invite details and escapes dynamic text', () => {
      const result = invitationEmail({
        inviterName: '<Admin>',
        orgName: 'ACME & Co',
        role: 'admin',
        acceptUrl: 'https://dashboard.weavz.io/invite/inv_123',
      })

      expect(result.subject).toBe('<Admin> invited you to ACME & Co on Weavz')
      expect(result.html).toContain('Workspace invitation')
      expect(result.html).toContain('Accept Invitation')
      expect(result.html).toContain('https://dashboard.weavz.io/invite/inv_123')
      expect(result.html).toContain('&lt;Admin&gt;')
      expect(result.html).toContain('ACME &amp; Co')
      expect(result.html).not.toContain('<Admin> invited')
      expectBrandedShell(result.html)
    })
  })

  describe('endUserInviteEmail', () => {
    it('includes connect URL, workspace context, expiry copy, and escaping', () => {
      const result = endUserInviteEmail({
        connectUrl: 'https://platform.weavz.io/connect/portal?token=eut_test',
        integrationName: 'Slack & Chat',
        workspaceName: '<Prod workspace>',
        expiresInDays: 1,
      })

      expect(result.subject).toBe('Connect your Slack & Chat account')
      expect(result.html).toContain('Connection request')
      expect(result.html).toContain('Connect Now')
      expect(result.html).toContain('https://platform.weavz.io/connect/portal?token=eut_test')
      expect(result.html).toContain('Slack &amp; Chat')
      expect(result.html).toContain('&lt;Prod workspace&gt;')
      expect(result.html).toContain('This link expires in 1 day.')
      expect(result.html).not.toContain('<Prod workspace>')
      expectBrandedShell(result.html)
    })
  })

  describe('passwordResetEmail', () => {
    it('returns subject and html', () => {
      const result = passwordResetEmail('https://example.com/reset?token=xyz')
      expect(result.subject).toBe('Reset your password — Weavz')
      expect(result.html).toBeTruthy()
    })

    it('includes the reset URL in html', () => {
      const url = 'https://app.weavz.dev/reset-password?token=reset456'
      const result = passwordResetEmail(url)
      expect(result.html).toContain(url)
    })

    it('includes Weavz branding and reset language', () => {
      const result = passwordResetEmail('https://example.com')
      expect(result.html).toContain('Weavz')
      expect(result.html).toContain('Reset your password')
      expect(result.html).toContain('Reset Password')
    })

    it('includes safety note about ignoring if not requested', () => {
      const result = passwordResetEmail('https://example.com')
      expect(result.html).toContain('safely ignore')
    })
  })

  describe('billing emails', () => {
    it('renders plan purchase details with the shared brand shell', () => {
      const result = billingPlanPurchasedEmail({
        orgName: 'ACME & Co',
        planName: 'pro',
        billingInterval: 'month',
        periodEnd: 1_798_761_600,
        dashboardUrl: 'https://app.weavz.io/billing',
      })

      expect(result.subject).toBe('Your Weavz Pro plan is active')
      expect(result.html).toContain('Pro is active')
      expect(result.html).toContain('ACME &amp; Co')
      expect(result.html).toContain('Open Billing')
      expectBrandedShell(result.html)
    })

    it('renders plan change and scheduled downgrade emails', () => {
      const changed = billingPlanChangedEmail({
        orgName: 'ACME',
        previousPlanName: 'team',
        planName: 'pro',
        changeType: 'downgrade',
        dashboardUrl: 'https://app.weavz.io/billing',
      })
      const scheduled = billingSubscriptionDowngradeEmail({
        orgName: 'ACME',
        currentPlanName: 'pro',
        targetPlanName: 'free',
        effectiveAt: '2026-07-01T00:00:00Z',
        dashboardUrl: 'https://app.weavz.io/billing',
      })

      expect(changed.subject).toBe('Your Weavz plan changed to Pro')
      expect(changed.html).toContain('Previous plan')
      expect(changed.html).toContain('Current plan')
      expect(scheduled.subject).toBe('Your Weavz subscription is scheduled to move to Free')
      expect(scheduled.html).toContain('Scheduled move to Free')
      expect(scheduled.html).toContain('Manage Billing')
      expectBrandedShell(changed.html)
      expectBrandedShell(scheduled.html)
    })

    it('renders add-on purchase and limit warning emails', () => {
      const addon = billingAddonPurchasedEmail({
        orgName: 'ACME',
        addonName: '100K Extra Actions',
        quantity: 2,
        monthlyCost: 50,
        includedAmount: '200,000 extra actions',
        dashboardUrl: 'https://app.weavz.io/billing',
      })
      const warning = billingLimitWarningEmail({
        orgName: 'ACME',
        metricLabel: 'Sandbox time',
        current: '1.6 hr',
        limit: '2 hr',
        percentUsed: 80,
        planName: 'pro',
        dashboardUrl: 'https://app.weavz.io/billing',
      })

      expect(addon.subject).toBe('Your Weavz add-on is active: 100K Extra Actions')
      expect(addon.html).toContain('200,000 extra actions')
      expect(addon.html).toContain('$50/mo')
      expect(warning.subject).toBe('Weavz limit notice: Sandbox time is at 80%')
      expect(warning.html).toContain('Finite limits are prepaid capacity caps')
      expectBrandedShell(addon.html)
      expectBrandedShell(warning.html)
    })
  })
})
