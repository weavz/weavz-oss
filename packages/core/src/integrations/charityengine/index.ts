import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

type JsonObject = Record<string, unknown>

type CharityEngineAuth = {
  clientDomain?: string
}

const BASE_URL = 'https://apidocs.charityengine.net'

function authProps(auth: unknown): { clientDomain: string } {
  const props = customAuthProps<CharityEngineAuth>(auth, 'CharityEngine authentication')
  const clientDomain = props.clientDomain?.trim()
  if (!clientDomain) throw new Error('CharityEngine client domain is required.')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(clientDomain)) throw new Error('CharityEngine client domain contains unsupported characters.')
  return { clientDomain }
}

async function parseResponse(response: Response) {
  const text = await response.text()
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function charityEngineRequest(auth: unknown, path: string, options: { method?: string; body?: JsonObject } = {}) {
  const { clientDomain } = authProps(auth)
  const method = options.method ?? 'POST'
  const response = await fetch(`${BASE_URL}${path.replace('{client_domain}', encodeURIComponent(clientDomain))}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const data = await parseResponse(response)
  if (!response.ok) throw new Error(`CharityEngine API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function publicPostAction(name: string, displayName: string, path: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      data: Property.Json({ displayName: 'Data', description: 'CharityEngine public REST JSON request body.', required: false }),
    },
    async run(context) {
      const props = context.propsValue as { data?: JsonObject }
      return charityEngineRequest(context.auth, path, { method: 'POST', body: props.data ?? {} })
    },
  })
}

const searchEventsAction = publicPostAction('search_events', 'Search Events', '/v/1/Rest/Public/{client_domain}/Events', 'Search public CharityEngine events.')
const searchP2pDonationsAction = publicPostAction('search_peer_to_peer_donations', 'Search Peer-to-Peer Donations', '/v/1/Rest/Public/{client_domain}/PeerToPeer/Donations', 'Search public peer-to-peer donations.')
const searchP2pPagesAction = publicPostAction('search_peer_to_peer_pages', 'Search Peer-to-Peer Pages', '/v/1/Rest/Public/{client_domain}/PeerToPeer/Pages', 'Search public peer-to-peer pages.')
const searchTeamMembersAction = publicPostAction('search_team_members', 'Search Team Members', '/v/1/Rest/Public/{client_domain}/PeerToPeer/Team/Members', 'Search public peer-to-peer team members.')
const listOptInAction = publicPostAction('list_opt_in', 'Opt Contact Into List', '/v/1/Rest/Public/{client_domain}/Campaigns/ListOptIn', 'Opt a contact into a CharityEngine campaign list.')
const webPaymentAction = publicPostAction('create_web_payment', 'Create Web Payment', '/v/1/Rest/Public/{client_domain}/Donations/WebPayment', 'Perform a CharityEngine public donation web payment using the official request body.')

const getEventAction = createAction({
  name: 'get_event',
  displayName: 'Get Event',
  description: 'Get one public CharityEngine event by ID.',
  requireAuth: true,
  props: {
    eventId: Property.ShortText({ displayName: 'Event ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { eventId: string }
    return charityEngineRequest(context.auth, `/v/1/Rest/Public/{client_domain}/Events/${encodeURIComponent(props.eventId)}`, { method: 'GET' })
  },
})

const getMicrositeDonationsAction = createAction({
  name: 'get_microsite_donations',
  displayName: 'Get Microsite Donations',
  description: 'Get public peer-to-peer donations for a microsite.',
  requireAuth: true,
  props: {
    micrositeId: Property.ShortText({ displayName: 'Microsite ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { micrositeId: string }
    return charityEngineRequest(context.auth, `/v/1/Rest/Public/{client_domain}/PeerToPeer/Donations/${encodeURIComponent(props.micrositeId)}`, { method: 'GET' })
  },
})

const getMicrositePagesAction = createAction({
  name: 'get_microsite_pages',
  displayName: 'Get Microsite Pages',
  description: 'Get public peer-to-peer pages for a microsite.',
  requireAuth: true,
  props: {
    micrositeId: Property.ShortText({ displayName: 'Microsite ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { micrositeId: string }
    return charityEngineRequest(context.auth, `/v/1/Rest/Public/{client_domain}/PeerToPeer/Pages/${encodeURIComponent(props.micrositeId)}`, { method: 'GET' })
  },
})

export const charityengine = createPiece({
  displayName: 'CharityEngine',
  description: 'Public CharityEngine event, peer-to-peer, campaign opt-in, and web payment endpoints.',
  logoUrl: 'https://weavz.io/integrations/charityengine.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PAYMENT_PROCESSING],
  auth: PieceAuth.CustomAuth({
    displayName: 'CharityEngine Client Domain',
    description: 'Public API client domain used in CharityEngine public REST endpoints.',
    required: true,
    props: {
      clientDomain: Property.ShortText({ displayName: 'Client Domain', required: true }),
    },
  }),
  actions: [
    searchEventsAction,
    getEventAction,
    searchP2pDonationsAction,
    getMicrositeDonationsAction,
    searchP2pPagesAction,
    getMicrositePagesAction,
    searchTeamMembersAction,
    listOptInAction,
    webPaymentAction,
  ],
  triggers: [],
})
