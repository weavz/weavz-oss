import { describe, expect, it, vi } from 'vitest'
import { createStripeAddonItem, getActiveAddonMonthlySpendCents } from '../../src/routes/billing'

describe('Stripe add-on subscription items', () => {
  it('uses an existing Stripe product for inline add-on price data', async () => {
    const stripe = {
      products: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'prod_weavz_addon_extra_actions_100k',
          tax_code: 'txcd_10103001',
        }),
        create: vi.fn(),
        update: vi.fn(),
      },
      subscriptionItems: {
        create: vi.fn().mockResolvedValue({ id: 'si_test' }),
      },
    }

    await createStripeAddonItem(stripe, {
      stripeSubscriptionId: 'sub_test',
      addon: {
        id: 'extra_actions_100k',
        name: '100K Extra Actions',
        description: '+100,000 actions/month',
        price: 25,
        unit: 'actions',
        amount: 100_000,
        minPlan: 'pro',
      },
      category: 'actions',
      quantity: 2,
      orgId: 'org_test',
    })

    expect(stripe.products.retrieve).toHaveBeenCalledWith('prod_weavz_addon_extra_actions_100k')
    expect(stripe.products.create).not.toHaveBeenCalled()
    expect(stripe.products.update).not.toHaveBeenCalled()
    expect(stripe.subscriptionItems.create).toHaveBeenCalledWith(expect.objectContaining({
      subscription: 'sub_test',
      payment_behavior: 'error_if_incomplete',
      proration_behavior: 'always_invoice',
      quantity: 2,
      price_data: {
        currency: 'usd',
        product: 'prod_weavz_addon_extra_actions_100k',
        recurring: { interval: 'month' },
        tax_behavior: 'exclusive',
        unit_amount: 2500,
      },
    }))
    expect(stripe.subscriptionItems.create.mock.calls[0][0].price_data).not.toHaveProperty('product_data')
  })

  it('creates a deterministic Stripe product before creating the add-on item', async () => {
    const stripe = {
      products: {
        retrieve: vi.fn()
          .mockRejectedValueOnce({ code: 'resource_missing' })
          .mockResolvedValueOnce({ id: 'prod_weavz_addon_extra_storage_10gb' }),
        create: vi.fn().mockResolvedValue({ id: 'prod_weavz_addon_extra_storage_10gb' }),
        update: vi.fn(),
      },
      subscriptionItems: {
        create: vi.fn().mockResolvedValue({ id: 'si_test' }),
      },
    }

    await createStripeAddonItem(stripe, {
      stripeSubscriptionId: 'sub_test',
      addon: {
        id: 'extra_storage_10gb',
        name: '+10 GB Storage',
        description: '+10 GB storage capacity',
        price: 10,
        unit: 'storage_bytes',
        amount: 10 * 1024 * 1024 * 1024,
        minPlan: 'pro',
      },
      category: 'storage',
      quantity: 1,
      orgId: 'org_test',
    })

    expect(stripe.products.create).toHaveBeenCalledWith({
      id: 'prod_weavz_addon_extra_storage_10gb',
      name: '+10 GB Storage',
      tax_code: 'txcd_10103001',
      metadata: {
        addonId: 'extra_storage_10gb',
        category: 'storage',
        managedBy: 'weavz',
      },
    })
    expect(stripe.subscriptionItems.create.mock.calls[0][0].price_data.product)
      .toBe('prod_weavz_addon_extra_storage_10gb')
  })

  it('updates existing add-on products with the SaaS tax code before pricing', async () => {
    const stripe = {
      products: {
        retrieve: vi.fn().mockResolvedValue({ id: 'prod_weavz_addon_extra_kv_100k', tax_code: null }),
        create: vi.fn(),
        update: vi.fn().mockResolvedValue({ id: 'prod_weavz_addon_extra_kv_100k', tax_code: 'txcd_10103001' }),
      },
      subscriptionItems: {
        create: vi.fn().mockResolvedValue({ id: 'si_test' }),
      },
    }

    await createStripeAddonItem(stripe, {
      stripeSubscriptionId: 'sub_test',
      addon: {
        id: 'extra_kv_100k',
        name: '+100K KV Entries',
        description: '+100,000 KV store entries',
        price: 10,
        unit: 'kv_entries',
        amount: 100_000,
        minPlan: 'pro',
      },
      category: 'kv',
      quantity: 1,
      orgId: 'org_test',
    })

    expect(stripe.products.update).toHaveBeenCalledWith('prod_weavz_addon_extra_kv_100k', {
      name: '+100K KV Entries',
      tax_code: 'txcd_10103001',
      metadata: {
        addonId: 'extra_kv_100k',
        category: 'kv',
        managedBy: 'weavz',
      },
    })
  })

  it('can recreate an add-on item without immediate proration', async () => {
    const stripe = {
      products: {
        retrieve: vi.fn().mockResolvedValue({
          id: 'prod_weavz_addon_extra_sandbox_10h',
          tax_code: 'txcd_10103001',
        }),
        create: vi.fn(),
        update: vi.fn(),
      },
      subscriptionItems: {
        create: vi.fn().mockResolvedValue({ id: 'si_test' }),
      },
    }

    await createStripeAddonItem(stripe, {
      stripeSubscriptionId: 'sub_test',
      addon: {
        id: 'extra_sandbox_10h',
        name: '+10 Hours Sandbox',
        description: '+10 hours sandbox time/month',
        price: 15,
        unit: 'sandbox_hours',
        amount: 36_000,
        minPlan: 'pro',
      },
      category: 'sandbox',
      quantity: 1,
      orgId: 'org_test',
      prorationBehavior: 'none',
    })

    expect(stripe.subscriptionItems.create.mock.calls[0][0].proration_behavior).toBe('none')
  })
})

describe('Add-on spend caps', () => {
  it('counts existing monthly add-on subscription spend in cents', async () => {
    const rows = [
      { addonId: 'extra_actions_100k', quantity: 2 },
      { addonId: 'extra_storage_10gb', quantity: 3 },
      { addonId: 'unknown_legacy_addon', quantity: 10 },
    ]
    const where = vi.fn().mockResolvedValue(rows)
    const from = vi.fn().mockReturnValue({ where })
    const db = {
      select: vi.fn().mockReturnValue({ from }),
    } as any

    const cents = await getActiveAddonMonthlySpendCents(db, 'org_test')

    expect(cents).toBe(8_000)
    expect(where).toHaveBeenCalled()
  })
})
