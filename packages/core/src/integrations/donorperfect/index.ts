import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://www.donorperfect.net/prod/xmlrequest.asp'

async function donorPerfectRequest(auth: unknown, params: Record<string, string>) {
  const body = new URLSearchParams()
  body.set('apikey', secretTextValue(auth, 'DonorPerfect API key'))
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') body.set(key, value)
  }
  const response = await fetch(BASE_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/xml,text/xml,text/plain,*/*',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`DonorPerfect XML API error (${response.status}): ${text || response.statusText}`)
  return { body: text }
}

function paramsFromJson(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const params: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value as JsonObject)) {
    if (raw !== undefined && raw !== null && raw !== '') params[key] = String(raw)
  }
  return params
}

const xmlApiRequestAction = createAction({
  name: 'xml_api_request',
  displayName: 'XML API Request',
  description: 'Call the DonorPerfect Online XML API with an official action/procedure name and parameters. Returns XML text.',
  requireAuth: true,
  props: {
    action: Property.ShortText({ displayName: 'Action', description: 'DonorPerfect XML API action or stored procedure name from your DPO XML API manual.', required: true }),
    parameters: Property.Json({ displayName: 'Parameters', description: 'Name/value parameters to send with the XML API request.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { action: string; parameters?: JsonObject }
    return donorPerfectRequest(context.auth, { action: props.action, ...paramsFromJson(props.parameters) })
  },
})

const submitFormAction = createAction({
  name: 'submit_online_form_record',
  displayName: 'Submit Online Form Record',
  description: 'Submit donor/gift-style field values to a configured DonorPerfect XML API form action.',
  requireAuth: true,
  props: {
    action: Property.ShortText({ displayName: 'Action', description: 'Configured DonorPerfect form action/procedure name.', required: true }),
    donorId: Property.ShortText({ displayName: 'Donor ID', required: false }),
    firstName: Property.ShortText({ displayName: 'First Name', required: false }),
    lastName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    amount: Property.Number({ displayName: 'Gift Amount', required: false }),
    giftDate: Property.ShortText({ displayName: 'Gift Date', description: 'YYYY-MM-DD or the date format expected by the configured DonorPerfect action.', required: false }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', description: 'Additional DonorPerfect XML API parameters using your configured field names.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { action: string; additionalFields?: JsonObject }
    return donorPerfectRequest(context.auth, {
      action: props.action,
      ...paramsFromJson(props.additionalFields),
      donor_id: props.donorId ? String(props.donorId) : '',
      first_name: props.firstName ? String(props.firstName) : '',
      last_name: props.lastName ? String(props.lastName) : '',
      email: props.email ? String(props.email) : '',
      amount: props.amount !== undefined && props.amount !== null ? String(props.amount) : '',
      gift_date: props.giftDate ? String(props.giftDate) : '',
    })
  },
})

const getDonorAction = createAction({
  name: 'get_donor_by_configured_action',
  displayName: 'Get Donor By Configured Action',
  description: 'Run a configured DonorPerfect XML API donor lookup action with a donor ID parameter.',
  requireAuth: true,
  props: {
    action: Property.ShortText({ displayName: 'Lookup Action', description: 'Configured donor lookup action/procedure name.', required: true }),
    donorId: Property.ShortText({ displayName: 'Donor ID', required: true }),
    additionalFields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { action: string; donorId: string; additionalFields?: JsonObject }
    return donorPerfectRequest(context.auth, { action: props.action, ...paramsFromJson(props.additionalFields), donor_id: props.donorId })
  },
})

export const donorperfect = createPiece({
  displayName: 'DonorPerfect',
  description: 'DonorPerfect Online XML API bridge for configured donor and gift integration calls.',
  logoUrl: 'https://weavz.io/integrations/donorperfect.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.ACCOUNTING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'DonorPerfect Online XML API key.',
    required: true,
  }),
  actions: [xmlApiRequestAction, submitFormAction, getDonorAction],
  triggers: [],
})
