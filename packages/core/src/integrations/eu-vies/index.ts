import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api'

async function viesRequest(path: string, body: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`EU VIES API error (${response.status}): ${text || response.statusText}`)
  return data
}

const checkVatNumberAction = createAction({
  name: 'check_vat_number',
  displayName: 'Check VAT Number',
  description: 'Validate an EU VAT number through the European Commission VIES REST API.',
  requireAuth: false,
  props: {
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'EU member state code, for example DE.', required: true }),
    vatNumber: Property.ShortText({ displayName: 'VAT Number', description: 'VAT number without country prefix.', required: true }),
    requesterMemberStateCode: Property.ShortText({ displayName: 'Requester Member State Code', required: false }),
    requesterNumber: Property.ShortText({ displayName: 'Requester VAT Number', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return viesRequest('/check-vat-number', {
      countryCode: props.countryCode,
      vatNumber: props.vatNumber,
      requesterMemberStateCode: props.requesterMemberStateCode,
      requesterNumber: props.requesterNumber,
    })
  },
})

export const euVies = createPiece({
  displayName: 'EU VIES',
  description: 'Public EU VAT number validation through the European Commission VIES REST API.',
  logoUrl: 'https://weavz.io/integrations/eu-vies.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [checkVatNumberAction],
  triggers: [],
})
