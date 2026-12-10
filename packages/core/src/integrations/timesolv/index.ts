import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.timesolv.com/v1'

async function timesolvRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`TimeSolv API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listTimeEntriesAction = createAction({
  name: 'list_time_entries',
  displayName: 'List Time Entries',
  description: 'List all time entries in your TimeSolv account',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', description: 'Filter by matter', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'Filter entries from this date (YYYY-MM-DD)', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'Filter entries until this date (YYYY-MM-DD)', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { matterId, startDate, endDate, limit } = context.propsValue as unknown as {
      matterId?: string; startDate?: string; endDate?: string; limit?: number
    }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    if (matterId) params.set('matter_id', matterId)
    if (startDate) params.set('start_date', startDate)
    if (endDate) params.set('end_date', endDate)
    return timesolvRequest(context.auth as unknown as string, `/time_entries?${params}`)
  },
})

const createTimeEntryAction = createAction({
  name: 'create_time_entry',
  displayName: 'Create Time Entry',
  description: 'Create a new time entry in TimeSolv',
  requireAuth: true,
  props: {
    matterId: Property.ShortText({ displayName: 'Matter ID', required: true }),
    date: Property.ShortText({ displayName: 'Date', description: 'Entry date (YYYY-MM-DD)', required: true }),
    hours: Property.Number({ displayName: 'Hours', description: 'Number of hours', required: true }),
    description: Property.LongText({ displayName: 'Description', description: 'Work description', required: false }),
    rate: Property.Number({ displayName: 'Rate', description: 'Hourly rate', required: false }),
    billable: Property.Checkbox({ displayName: 'Billable', required: false, defaultValue: true }),
  },
  async run(context) {
    const { matterId, date, hours, description, rate, billable } = context.propsValue as unknown as {
      matterId: string; date: string; hours: number; description?: string; rate?: number; billable?: boolean
    }
    const entryData: Record<string, unknown> = {
      matter_id: matterId,
      date,
      hours,
      billable: billable !== false,
    }
    if (description) entryData.description = description
    if (rate !== undefined) entryData.rate = rate
    return timesolvRequest(context.auth as unknown as string, '/time_entries', 'POST', entryData)
  },
})

const listMattersAction = createAction({
  name: 'list_matters',
  displayName: 'List Matters',
  description: 'List all matters in your TimeSolv account',
  requireAuth: true,
  props: {
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Inactive', value: 'inactive' },
          { label: 'All', value: 'all' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { status, limit } = context.propsValue as unknown as { status?: string; limit?: number }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 50))
    if (status) params.set('status', status)
    return timesolvRequest(context.auth as unknown as string, `/matters?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the TimeSolv API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return timesolvRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const timesolv = createPiece({
  displayName: 'TimeSolv',
  description: 'Legal time tracking and billing software for law firms and professionals',
  logoUrl: 'https://weavz.io/integrations/timesolv.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your TimeSolv API key',
    required: true,
  }),
  actions: [listTimeEntriesAction, createTimeEntryAction, listMattersAction, customApiCallAction],
  triggers: [],
})
