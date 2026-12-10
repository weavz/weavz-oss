import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
async function request(auth: unknown, path: string, method = 'GET', body?: unknown) {
  const r = await fetch(`https://api.fidel.uk/v1${path}`, { method, redirect: 'manual', headers: { 'Fidel-Key': secretTextValue(auth), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
  if (!r.ok) throw new Error(`Fidel API request failed (${r.status})`)
  const text = await r.text(); return text ? JSON.parse(text) : { success: true }
}
const createProgram = createAction({ name: 'create_program', displayName: 'Create Program', description: 'Create a card-linked program.', requireAuth: true, props: { name: Property.ShortText({ displayName: 'Program Name', required: true }) }, async run(c) { const name = c.propsValue.name; if (!name.trim() || name.length > 200) throw new Error('Invalid program name'); return request(c.auth, '/programs', 'POST', { name: name.trim() }) } })
const marketplace = createAction({ name: 'list_marketplace_offers', displayName: 'List Marketplace Offers', description: 'Browse available Fidel marketplace offers.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/marketplace-offers?order=asc') } })
const deleteOffer = createAction({ name: 'delete_offer', displayName: 'Delete Self-Sourced Offer', description: 'Delete a self-sourced offer. Marketplace and content-provider offers cannot be deleted.', requireAuth: true, props: { offerId: Property.ShortText({ displayName: 'Offer ID', required: true }) }, async run(c) { const id = c.propsValue.offerId; if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw new Error('Invalid offer ID'); return request(c.auth, `/offers/${id}`, 'DELETE') } })
export const fidelApi = createPiece({ displayName: 'Fidel API', description: 'Manage card-linked programs and offers.', logoUrl: 'https://weavz.io/integrations/fidel-api.svg', authors: [], categories: [PieceCategory.COMMERCE], auth: PieceAuth.SecretText({ displayName: 'API Key', required: true }), actions: [createProgram, marketplace, deleteOffer], triggers: [] })
