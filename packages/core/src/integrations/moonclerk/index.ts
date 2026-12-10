import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type Resource = 'forms' | 'customers' | 'payments'
type Shape = { [key: string]: true | Shape }
const paymentMethod: Shape = { type: true, last4: true, exp_month: true, exp_year: true, brand: true }
const coupon: Shape = { code: true, duration: true, amount_off: true, currency: true, percent_off: true, duration_in_months: true, max_redemptions: true, redeem_by: true }
const checkout: Shape = { amount_due: true, coupon_amount: true, coupon_code: true, date: true, fee: true, subtotal: true, total: true, trial_period_days: true, upfront_amount: true }
const plan: Shape = { id: true, plan_reference: true, amount: true, amount_description: true, currency: true, interval: true, interval_count: true }
const subscription: Shape = { id: true, subscription_reference: true, status: true, start: true, first_payment_attempt: true, next_payment_attempt: true, current_period_start: true, current_period_end: true, trial_start: true, trial_end: true, trial_period_days: true, expires_at: true, canceled_at: true, ended_at: true, plan }
const shapes: Record<Resource, Shape> = {
  forms: { id: true, title: true, currency: true, payment_volume: true, successful_checkout_count: true, created_at: true, updated_at: true },
  customers: { id: true, account_balance: true, name: true, email: true, payment_method: paymentMethod, custom_id: true, customer_reference: true, discount: { coupon, starts_at: true, ends_at: true }, delinquent: true, form_id: true, checkout, subscription },
  payments: { id: true, date: true, status: true, currency: true, amount: true, fee: true, amount_refunded: true, amount_description: true, name: true, email: true, payment_method: paymentMethod, charge_reference: true, customer_id: true, customer_reference: true, invoice_reference: true, form_id: true, custom_id: true, checkout, coupon },
}
// Only copy scalar fields and explicitly shaped objects, even when a provider adds fields.
function project(value: unknown, shape: Shape): unknown {
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) return {}
  const result: Record<string, unknown> = {}
  for (const [key, rule] of Object.entries(shape)) {
    const field = (value as Record<string, unknown>)[key]
    if (field === undefined) continue
    if (rule === true) {
      if (field === null || ['string', 'number', 'boolean'].includes(typeof field)) result[key] = field
    } else if (field === null || (typeof field === 'object' && !Array.isArray(field))) result[key] = project(field, rule)
  }
  return result
}
async function request(auth: unknown, path: string, resource: Resource, single: boolean) {
  const r = await fetch(`https://api.moonclerk.com/${path}`, { redirect: 'manual', headers: { Authorization: `Token token=${secretTextValue(auth)}`, Accept: 'application/vnd.moonclerk+json;version=1' } })
  if (!r.ok) throw new Error(`MoonClerk request failed (${r.status})`)
  const data: unknown = await r.json()
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid MoonClerk response')
  const key = single ? resource.slice(0, -1) : resource
  const value = (data as Record<string, unknown>)[key]
  if (single) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid MoonClerk response')
    return { [key]: project(value, shapes[resource]) }
  }
  if (!Array.isArray(value)) throw new Error('Invalid MoonClerk response')
  return { [key]: value.map(item => project(item, shapes[resource])) }
}
function list(name: string, label: string, resource: Resource) {
  return createAction({ name, displayName: `List ${label}`, description: `List ${label.toLowerCase()}. Results omit management URLs, tokens, and custom fields; they can contain personal and payment data.`, requireAuth: true,
    props: { count: Property.Number({ displayName: 'Count', required: false }), offset: Property.Number({ displayName: 'Offset', required: false }) },
    async run(c) {
      const { count, offset } = c.propsValue
      if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 100)) throw new Error('Count must be an integer between 1 and 100')
      if (offset !== undefined && (!Number.isSafeInteger(offset) || offset < 0)) throw new Error('Offset must be a nonnegative integer')
      const q = new URLSearchParams()
      if (count !== undefined) q.set('count', String(count))
      if (offset !== undefined) q.set('offset', String(offset))
      return request(c.auth, `${resource}${q.size ? `?${q}` : ''}`, resource, false)
    } })
}
function get(name: string, label: string, resource: Resource) {
  return createAction({ name, displayName: `Get ${label}`, description: `Get a ${label.toLowerCase()} by ID. Results omit management URLs, tokens, and custom fields; they can contain personal and payment data.`, requireAuth: true, props: { id: Property.ShortText({ displayName: `${label} ID`, required: true }) }, async run(c) { const id = c.propsValue.id?.trim(); if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid ID'); return request(c.auth, `${resource}/${id}`, resource, true) } })
}
export const moonclerk = createPiece({ displayName:'MoonClerk', description:'Read payment forms, customers, and payments from MoonClerk.', logoUrl:'https://weavz.io/integrations/moonclerk.svg', authors:[], categories:[PieceCategory.COMMERCE], auth:PieceAuth.SecretText({ displayName:'API Key', required:true }), actions:[list('list_forms','Forms','forms'),get('get_form','Form','forms'),list('list_customers','Customers','customers'),get('get_customer','Customer','customers'),list('list_payments','Payments','payments'),get('get_payment','Payment','payments')], triggers:[] })
