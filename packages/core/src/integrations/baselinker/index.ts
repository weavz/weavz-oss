import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
type P = Record<string, unknown>
async function call(auth: unknown, method: string, params: P = {}) {
 const body = new URLSearchParams({ method, parameters: JSON.stringify(params) })
 const r = await fetch('https://api.baselinker.com/connector.php', { method: 'POST', headers: { 'X-BLToken': secretTextValue(auth), 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() , redirect: 'manual' }); if (r.status >= 300 && r.status < 400) throw new Error('Provider request redirected.');
 if (!r.ok) throw new Error(`BaseLinker request failed (${r.status}).`)
 const data = await r.json() as { status?: string; error_code?: string }
 if (data.status === 'ERROR') throw new Error(`BaseLinker request failed${data.error_code ? ` (${data.error_code})` : ''}.`)
 return data
}
const n = (displayName: string, required = false) => Property.Number({ displayName, required })
const txt = (displayName: string, required = false) => Property.ShortText({ displayName, required })
const statuses = createAction({ name: 'list_order_statuses', displayName: 'List Order Statuses', description: 'List order statuses.', requireAuth: true, props: {}, async run(c) { return call(c.auth, 'getOrderStatusList') } })
const orders = createAction({ name: 'list_orders', displayName: 'List Orders', description: 'Get orders by ID, status, or Unix timestamp. Results include customer details.', requireAuth: true, props: { order_id: n('Order ID'), status_id: n('Status ID'), date_confirmed_from: n('Confirmed From (Unix Seconds)'), get_unconfirmed_orders: Property.Checkbox({ displayName: 'Include Unconfirmed Orders', required: false }) }, async run(c) { return call(c.auth, 'getOrders', c.propsValue) } })
const setStatus = createAction({ name: 'set_order_status', displayName: 'Set Order Status', description: 'Change an order status.', requireAuth: true, props: { order_id: n('Order ID', true), status_id: n('Status ID', true) }, async run(c) { return call(c.auth, 'setOrderStatus', c.propsValue) } })
const payment = createAction({ name: 'set_order_payment', displayName: 'Set Order Payment', description: 'Replace the recorded order payment amount; this does not add to the previous amount.', requireAuth: true, props: { order_id: n('Order ID', true), payment_done: n('Payment Amount', true), payment_date: n('Payment Date (Unix Seconds)'), payment_comment: txt('Payment Comment'), external_payment_id: txt('External Payment ID') }, async run(c) { return call(c.auth, 'setOrderPayment', c.propsValue) } })
const add = createAction({ name: 'create_order', displayName: 'Create Order', description: 'Create an order with provider order fields and products.', requireAuth: true, props: { order: Property.Json({ displayName: 'Order', description: 'Provider addOrder object; include status, currency, product and delivery fields as needed.', required: true }) }, async run(c) { const p = c.propsValue.order; if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('Order must be an object.'); return call(c.auth, 'addOrder', p as P) } })
const inventories = createAction({ name: 'list_inventories', displayName: 'List Inventories', description: 'List Base catalogs.', requireAuth: true, props: {}, async run(c) { return call(c.auth, 'getInventories') } })
const products = createAction({ name: 'list_inventory_products', displayName: 'List Inventory Products', description: 'Search catalog products; 1,000 per page.', requireAuth: true, props: { inventory_id: n('Inventory ID', true), filter_sku: txt('SKU'), filter_name: txt('Name'), page: n('Page') }, async run(c) { return call(c.auth, 'getInventoryProductsList', c.propsValue) } })
export const baselinker = createPiece({ displayName: 'BaseLinker', description: 'Manage orders and inventory in Base.', logoUrl: 'https://weavz.io/integrations/baselinker.svg', authors: [], categories: [PieceCategory.COMMERCE], auth: PieceAuth.SecretText({ displayName: 'API Token', required: true }), actions: [statuses, orders, setStatus, payment, add, inventories, products], triggers: [] })
