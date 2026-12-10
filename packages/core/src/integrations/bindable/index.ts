import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

const DEFAULT_BASE_URL = 'https://api.policycrusher.com'

const bindableAuth = PieceAuth.OAuth2({
  displayName: 'Bindable OAuth2',
  description: 'Use a Bindable OAuth client configured for the client credentials grant.',
  required: true,
  props: {
    apiBaseUrl: Property.ShortText({ displayName: 'API Base URL', required: true, defaultValue: DEFAULT_BASE_URL }),
  },
  authUrl: '{apiBaseUrl}/token',
  tokenUrl: '{apiBaseUrl}/token',
  scope: [],
})
;(bindableAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(bindableAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'HEADER'

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseObject(value: unknown, label: string): JsonObject {
  if (isObject(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = JSON.parse(value) as unknown
    if (isObject(parsed)) return parsed
  }
  throw new Error(`${label} must be a JSON object.`)
}

function normalizeBaseUrl(auth: unknown) {
  const props = isObject(auth) && isObject(auth.props) ? auth.props : {}
  return normalizePublicHttpsServiceUrl(props.apiBaseUrl, 'Bindable API Base URL', DEFAULT_BASE_URL)
}

async function bindableRequest(auth: unknown, endpoint: string, body: JsonObject) {
  const response = await fetch(`${normalizeBaseUrl(auth)}/${endpoint.replace(/^\/+/, '')}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${oauthAccessToken(auth, 'Bindable OAuth access token')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : null
  if (!response.ok) throw new Error(`Bindable API error (${response.status}): ${text || response.statusText}`)
  return data
}

function endpointAction(name: string, displayName: string, description: string, endpoint: string, bodyLabel = 'Body') {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      body: Property.Json({ displayName: bodyLabel, required: true }),
    },
    async run(context) {
      return bindableRequest(context.auth, endpoint, parseObject(context.propsValue.body, bodyLabel))
    },
  })
}

export const bindable = createPiece({
  displayName: 'Bindable',
  description: 'Embedded personal-lines insurance lead, policy shell, quote, return URL, and agent-contact workflows.',
  logoUrl: 'https://weavz.io/integrations/bindable.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PRODUCTIVITY],
  auth: bindableAuth,
  actions: [
    endpointAction('create_lead', 'Create Lead', 'Create a Bindable lead/customer record.', '/createLead'),
    endpointAction('update_lead', 'Update Lead', 'Update an existing Bindable lead.', '/updateLead'),
    endpointAction('create_policy_shell', 'Create Policy Shell', 'Create a Bindable policy shell for Auto, Home, Condo, or Renters quoting.', '/createPolicyShell', 'Policy Shell Request'),
    endpointAction('update_policy_shell', 'Update Policy Shell', 'Update underwriting or consent data on a Bindable policy shell.', '/updatePolicyShell', 'Policy Shell Update'),
    endpointAction('quote_policy_shell', 'Quote Policy Shell', 'Submit a fully validated policy shell for carrier quotes.', '/quotePolicyShell', 'Quote Request'),
    endpointAction('get_quote', 'Get Quote', 'Retrieve a carrier quote by RefCode, LeadUUID, PolicyShellUUID, and QuoteUUID.', '/getQuote', 'Quote Lookup'),
    endpointAction('select_quote', 'Select Quote', 'Mark the customer-selected carrier quote for agency follow-up.', '/selectQuote', 'Quote Selection'),
    endpointAction('get_carriers', 'Get Carriers', 'Retrieve Bindable carrier information for the supplied context.', '/getCarriers'),
    endpointAction('create_return_url', 'Create Return URL', 'Create a tokenized customer URL for the Bindable-hosted quoting experience.', '/createReturnURL'),
    endpointAction('validate_return_url', 'Validate Return URL', 'Validate whether a Bindable return URL is still usable.', '/validateReturnURL'),
    endpointAction('expire_return_url', 'Expire Return URL', 'Manually expire a Bindable return URL.', '/expireReturnURL'),
    endpointAction('create_agent_url', 'Create Agent URL', 'Create an agent-facing URL for a customer or policy shell.', '/createAgentURL'),
    endpointAction('lookup_driver_data', 'Lookup Driver Data', 'Lookup driver data for an auto policy shell.', '/lookupDriverData'),
    endpointAction('lookup_vehicle_data', 'Lookup Vehicle Data', 'Lookup vehicle data for an auto policy shell.', '/lookupVehicleData'),
    endpointAction('lookup_home_data', 'Lookup Home Data', 'Lookup property data for a home policy shell; returned data must be reviewed and applied through Update Policy Shell.', '/lookupHomeData'),
    endpointAction('contact_lead', 'Contact Lead', 'Request Bindable agency contact for a consented customer.', '/contactLead'),
  ],
  triggers: [],
})
