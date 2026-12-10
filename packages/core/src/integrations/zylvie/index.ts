import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const unknown = { status: 'unknown', message: 'Check the coupon list for this code before retrying; the coupon may have been created.' }
async function request(auth: unknown, path: string, body?: unknown) {
  let r: Response
  try { r = await fetch(`https://api.zylvie.com/${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }) }
  catch (error) { if (body) return unknown; throw error }
  if (r.status >= 300 && r.status < 400) throw new Error(`Zylvie request failed (${r.status})`)
  if (!r.ok) { if (body && r.status >= 500) return unknown; throw new Error(`Zylvie request failed (${r.status})`) }
  let v: any
  try { v = await r.json() } catch { if (body) return unknown; throw new Error('Invalid Zylvie response') }
  if (body && !(typeof v?.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(v.id))) return unknown
  return v
}
const me = createAction({ name: 'get_account', displayName: 'Get Account', description: 'Get the authenticated brand.', requireAuth: true, props: {}, async run(c) { return request(c.auth, 'me') } })
const list = createAction({ name: 'list_coupons', displayName: 'List Coupons', description: 'List active or archived coupons.', requireAuth: true, props: { archived: Property.Checkbox({ displayName: 'Archived', required: false, defaultValue: false }) }, async run(c) { return request(c.auth, `coupons/list?archived=${c.propsValue.archived === true}`) } })
const create = createAction({ name: 'create_coupon', displayName: 'Create Inactive Coupon', description: 'Create an inactive, storewide coupon. Confirm discounts before enabling them in Zylvie; check existing coupon codes before retrying an uncertain response.', requireAuth: true, props: { code: Property.ShortText({ displayName: 'Coupon Code', required: true }), type: Property.StaticDropdown({ displayName: 'Discount Type', required: true, options: { options: [{ label: 'Percentage', value: 'percentage' }, { label: 'Fixed', value: 'fixed' }] } }), amount: Property.Number({ displayName: 'Discount Amount', required: true }) }, async run(c) { const { code, type, amount } = c.propsValue; if (code.trim().length < 2 || code.length > 100 || !['percentage', 'fixed'].includes(type) || !Number.isFinite(amount) || amount < 0.1 || amount > (type === 'percentage' ? 100 : 999999.99)) throw new Error('Invalid coupon'); return request(c.auth, 'coupons/create', { code, type, amount, is_storewide: true, is_live: false }) } })
export const zylvie = createPiece({ displayName: 'Zylvie', description: 'Manage Zylvie coupons.', logoUrl: 'https://weavz.io/integrations/zylvie.svg', authors: [], categories: [PieceCategory.MARKETING], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [me, list, create], triggers: [] })
