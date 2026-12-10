import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.letsdeel.com/rest/v2'

async function deelRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Deel API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listContractsAction = createAction({
  name: 'list_contracts',
  displayName: 'List Contracts',
  description: 'List all contracts',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    return deelRequest(context.auth as unknown as string, `/contracts?limit=${limit ?? 25}&offset=${offset ?? 0}`)
  },
})

const getContractAction = createAction({
  name: 'get_contract',
  displayName: 'Get Contract',
  description: 'Get a specific contract by ID',
  requireAuth: true,
  props: {
    contractId: Property.ShortText({ displayName: 'Contract ID', required: true }),
  },
  async run(context) {
    const { contractId } = context.propsValue as unknown as { contractId: string }
    return deelRequest(context.auth as unknown as string, `/contracts/${contractId}`)
  },
})

const listPeopleAction = createAction({
  name: 'list_people',
  displayName: 'List People',
  description: 'List all people (workers)',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { limit, offset } = context.propsValue as unknown as { limit?: number; offset?: number }
    return deelRequest(context.auth as unknown as string, `/people?limit=${limit ?? 25}&offset=${offset ?? 0}`)
  },
})

const createInvoiceAction = createAction({
  name: 'create_invoice',
  displayName: 'Create Invoice',
  description: 'Create a new invoice for a contract',
  requireAuth: true,
  props: {
    contractId: Property.ShortText({ displayName: 'Contract ID', required: true }),
    amount: Property.Number({ displayName: 'Amount', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: true }),
    dateSubmitted: Property.ShortText({ displayName: 'Date Submitted', description: 'ISO date (YYYY-MM-DD)', required: true }),
  },
  async run(context) {
    const { contractId, amount, description, dateSubmitted } = context.propsValue as unknown as {
      contractId: string; amount: number; description: string; dateSubmitted: string
    }
    return deelRequest(context.auth as unknown as string, `/contracts/${contractId}/invoices`, 'POST', {
      data: {
        amount,
        description,
        date_submitted: dateSubmitted,
      },
    })
  },
})

export const deel = createPiece({
  displayName: 'Deel',
  description: 'Global payroll and compliance platform for remote teams',
  logoUrl: 'https://cdn.activepieces.com/pieces/deel.png',
  authors: [],
  categories: [PieceCategory.HUMAN_RESOURCES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Deel API token',
    required: true,
  }),
  actions: [listContractsAction, getContractAction, listPeopleAction, createInvoiceAction],
  triggers: [],
})
