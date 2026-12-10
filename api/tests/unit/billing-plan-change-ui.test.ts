import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { isSelfServePaidPlan, shouldSchedulePlanDowngrade } from '../../../packages/core/src/billing/catalog'

// Exercise the actual route callbacks without adding a DOM dependency or
// copying their financial side-effect logic into a parallel test helper.
const text = readFileSync(new URL('../../../dashboard/src/routes/_dashboard/billing.tsx', import.meta.url), 'utf8')
const source = ts.createSourceFile('billing.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
let upgrade: ts.Node | undefined
let checkoutEffect: ts.Node | undefined
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'handleUpgrade') upgrade = node.initializer
  if (ts.isCallExpression(node) && node.expression.getText(source) === 'useEffect') {
    const callback = node.arguments[0]
    if (callback?.getText(source).includes('handledCheckoutIntentRef.current')) checkoutEffect = callback
  }
  ts.forEachChild(node, visit)
}
visit(source)
function callback(node: ts.Node | undefined, context: Record<string, unknown>) {
  if (!node) throw new Error('Billing callback not found')
  const javascript = ts.transpileModule(`(${node.getText(source)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  return runInNewContext(javascript, context)
}

describe('billing plan-change side effects', () => {
  it.each([
    { plan: 'pro', subscription: { plan: 'pro' } },
    { plan: 'scale', subscription: { plan: 'scale' } },
    { plan: 'free', subscription: null, hasBillingHistory: true },
    { plan: 'pro', subscription: null },
  ])('does not apply existing access or subscription changes from a stored checkout URL', planData => {
    const handleUpgrade = vi.fn()
    callback(checkoutEffect, {
      billingIntent: { plan: 'team', checkout: true }, loading: false, planData,
      handledCheckoutIntentRef: { current: false }, handleUpgrade, isSelfServePlan: isSelfServePaidPlan,
    })()
    expect(handleUpgrade).not.toHaveBeenCalled()
  })

  it('continues a new Free account to checkout but never starts a Scale checkout', () => {
    for (const plan of ['pro', 'scale']) {
      const handleUpgrade = vi.fn()
      callback(checkoutEffect, {
        billingIntent: { plan, checkout: true }, loading: false, planData: { plan: 'free', subscription: null },
        handledCheckoutIntentRef: { current: false }, handleUpgrade, isSelfServePlan: isSelfServePaidPlan,
      })()
      expect(handleUpgrade).toHaveBeenCalledTimes(plan === 'pro' ? 1 : 0)
    }
  })

  it.each([
    { current: 'scale', target: 'team', scheduled: true },
    { current: 'team', target: 'pro', scheduled: true },
    { current: 'pro', target: 'team', scheduled: false },
  ])('sends the actual subscription ID and correct plan-change timing: $current to $target', async ({ current, target, scheduled }) => {
    const change = vi.fn(async () => undefined)
    const action = callback(upgrade, {
      planData: { orgId: 'org', plan: current, subscription: { plan: current, stripeSubscriptionId: 'sub_current' } },
      plans: [{ name: target, checkout: { monthly: true, annual: true } }],
      isSelfServePlan: isSelfServePaidPlan, shouldSchedulePlanDowngrade, isAnnual: false,
      window: { location: { origin: 'https://dashboard.example.com' } },
      subscription: { upgrade: change }, setUpgrading: vi.fn(), setBillingIntent: vi.fn(),
      toast: { error: vi.fn(), info: vi.fn() }, console: { error: vi.fn() },
      getBillingAuthErrorMessage: (_error: unknown, fallback: string) => fallback,
    })
    await action(target)
    expect(change).toHaveBeenCalledOnce()
    expect(change.mock.calls[0]?.[0]).toMatchObject({ plan: target, subscriptionId: 'sub_current', scheduleAtPeriodEnd: scheduled })
  })
})
