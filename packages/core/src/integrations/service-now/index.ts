import { createPiece, PieceAuth, createAction, createTrigger, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type ServiceNowAuth = {
  instance: string
  username: string
  password: string
}

function getBaseUrl(auth: ServiceNowAuth) {
  const instance = String(auth.instance ?? '').trim().replace(/^https?:\/\//, '').replace(/\.service-now\.com\/?$/, '')
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(instance)) {
    throw new Error('ServiceNow instance must be the instance name only, for example mycompany')
  }
  return `https://${instance}.service-now.com/api/now`
}

function getAuthHeader(auth: ServiceNowAuth) {
  return `Basic ${btoa(`${auth.username}:${auth.password}`)}`
}

async function snowRequest(
  auth: ServiceNowAuth,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
  queryParams?: Record<string, string>,
): Promise<unknown> {
  const baseUrl = getBaseUrl(auth)
  let url = `${baseUrl}${path}`
  if (queryParams) {
    const params = new URLSearchParams(queryParams)
    const qs = params.toString()
    if (qs) url += `?${qs}`
  }
  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': getAuthHeader(auth),
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`ServiceNow API error (${response.status}): ${error}`)
  }
  return response.json()
}

function encodePathPart(value: string): string {
  return encodeURIComponent(value)
}

const listRecordsAction = createAction({
  name: 'list_records',
  displayName: 'List Records',
  description: 'List records from a ServiceNow table',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({
      displayName: 'Table Name',
      description: 'The ServiceNow table name (e.g., incident, sys_user, change_request)',
      required: true,
    }),
    query: Property.ShortText({
      displayName: 'Query',
      description: 'Encoded query string (sysparm_query)',
      required: false,
    }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Maximum number of records to return',
      required: false,
      defaultValue: 20,
    }),
    offset: Property.Number({
      displayName: 'Offset',
      description: 'Starting record index',
      required: false,
    }),
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated list of fields to return',
      required: false,
    }),
    orderBy: Property.ShortText({
      displayName: 'Order By',
      description: 'Field to order results by (prefix with - for descending)',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { tableName, query, limit, offset, fields, orderBy } = context.propsValue as unknown as {
      tableName: string; query?: string; limit?: number; offset?: number; fields?: string; orderBy?: string
    }
    const params: Record<string, string> = {}
    if (query) params.sysparm_query = query
    if (limit !== undefined) params.sysparm_limit = String(limit)
    if (offset !== undefined) params.sysparm_offset = String(offset)
    if (fields) params.sysparm_fields = fields
    if (orderBy) params.sysparm_orderby = orderBy
    return snowRequest(auth, `/table/${encodePathPart(tableName)}`, 'GET', undefined, params)
  },
})

const getRecordAction = createAction({
  name: 'get_record',
  displayName: 'Get Record',
  description: 'Get a single record from a ServiceNow table',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({
      displayName: 'Table Name',
      required: true,
    }),
    sysId: Property.ShortText({
      displayName: 'Sys ID',
      description: 'The sys_id of the record',
      required: true,
    }),
    fields: Property.ShortText({
      displayName: 'Fields',
      description: 'Comma-separated list of fields to return',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { tableName, sysId, fields } = context.propsValue as unknown as {
      tableName: string; sysId: string; fields?: string
    }
    const params: Record<string, string> = {}
    if (fields) params.sysparm_fields = fields
    return snowRequest(auth, `/table/${encodePathPart(tableName)}/${encodePathPart(sysId)}`, 'GET', undefined, params)
  },
})

const createRecordAction = createAction({
  name: 'create_record',
  displayName: 'Create Record',
  description: 'Create a new record in a ServiceNow table',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({
      displayName: 'Table Name',
      required: true,
    }),
    data: Property.Json({
      displayName: 'Record Data',
      description: 'JSON object with field values for the new record',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { tableName, data } = context.propsValue as unknown as {
      tableName: string; data: Record<string, unknown>
    }
    return snowRequest(auth, `/table/${encodePathPart(tableName)}`, 'POST', data)
  },
})

const updateRecordAction = createAction({
  name: 'update_record',
  displayName: 'Update Record',
  description: 'Update an existing record in a ServiceNow table',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({
      displayName: 'Table Name',
      required: true,
    }),
    sysId: Property.ShortText({
      displayName: 'Sys ID',
      description: 'The sys_id of the record to update',
      required: true,
    }),
    data: Property.Json({
      displayName: 'Record Data',
      description: 'JSON object with field values to update',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { tableName, sysId, data } = context.propsValue as unknown as {
      tableName: string; sysId: string; data: Record<string, unknown>
    }
    return snowRequest(auth, `/table/${encodePathPart(tableName)}/${encodePathPart(sysId)}`, 'PATCH', data)
  },
})

const deleteRecordAction = createAction({
  name: 'delete_record',
  displayName: 'Delete Record',
  description: 'Delete a record from a ServiceNow table',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({
      displayName: 'Table Name',
      required: true,
    }),
    sysId: Property.ShortText({
      displayName: 'Sys ID',
      description: 'The sys_id of the record to delete',
      required: true,
    }),
    confirm: Property.ShortText({
      displayName: 'Confirmation',
      description: 'Type DELETE followed by the table and sys_id, for example: DELETE incident abc123.',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { tableName, sysId, confirm } = context.propsValue as unknown as {
      tableName: string; sysId: string; confirm: string
    }
    const expected = `DELETE ${tableName} ${sysId}`
    if (confirm !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
    const response = await fetch(`${getBaseUrl(auth)}/table/${encodePathPart(tableName)}/${encodePathPart(sysId)}`, {
      method: 'DELETE',
      headers: {
        'Authorization': getAuthHeader(auth),
        'Accept': 'application/json',
      },
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`ServiceNow API error (${response.status}): ${error}`)
    }
    return { success: true, deleted: sysId }
  },
})

const searchRecordsAction = createAction({
  name: 'search_records',
  displayName: 'Search Records',
  description: 'Search records across a ServiceNow table using a text query',
  requireAuth: true,
  props: {
    tableName: Property.ShortText({
      displayName: 'Table Name',
      required: true,
    }),
    searchTerm: Property.ShortText({
      displayName: 'Search Term',
      description: 'Text to search for',
      required: true,
    }),
    searchFields: Property.ShortText({
      displayName: 'Search Fields',
      description: 'Comma-separated field names to search in (e.g., short_description,description)',
      required: false,
    }),
    limit: Property.Number({
      displayName: 'Limit',
      required: false,
      defaultValue: 20,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { tableName, searchTerm, searchFields, limit } = context.propsValue as unknown as {
      tableName: string; searchTerm: string; searchFields?: string; limit?: number
    }
    let query: string
    if (searchFields) {
      const fields = searchFields.split(',').map(f => f.trim())
      query = fields.map(f => `${f}LIKE${searchTerm}`).join('^OR')
    } else {
      query = `123TEXTQUERY321=${searchTerm}`
    }
    const params: Record<string, string> = {
      sysparm_query: query,
      sysparm_limit: String(limit || 20),
    }
    return snowRequest(auth, `/table/${encodePathPart(tableName)}`, 'GET', undefined, params)
  },
})

const listIncidentsAction = createAction({
  name: 'list_incidents',
  displayName: 'List Incidents',
  description: 'List ServiceNow incident records with a bounded query.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Encoded Query', description: 'Optional sysparm_query for incidents.', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return.', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { query, limit, fields } = context.propsValue as unknown as { query?: string; limit?: number; fields?: string }
    return snowRequest(auth, '/table/incident', 'GET', undefined, {
      ...(query ? { sysparm_query: query } : {}),
      sysparm_limit: String(limit || 20),
      ...(fields ? { sysparm_fields: fields } : {}),
    })
  },
})

const createIncidentAction = createAction({
  name: 'create_incident',
  displayName: 'Create Incident',
  description: 'Create a ServiceNow incident.',
  requireAuth: true,
  props: {
    short_description: Property.ShortText({ displayName: 'Short Description', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    caller_id: Property.ShortText({ displayName: 'Caller ID', description: 'User sys_id or lookup value accepted by the instance.', required: false }),
    urgency: Property.StaticDropdown({
      displayName: 'Urgency',
      required: false,
      options: { options: [
        { label: 'High', value: '1' },
        { label: 'Medium', value: '2' },
        { label: 'Low', value: '3' },
      ] },
    }),
    impact: Property.StaticDropdown({
      displayName: 'Impact',
      required: false,
      options: { options: [
        { label: 'High', value: '1' },
        { label: 'Medium', value: '2' },
        { label: 'Low', value: '3' },
      ] },
    }),
    assignment_group: Property.ShortText({ displayName: 'Assignment Group', required: false }),
    assigned_to: Property.ShortText({ displayName: 'Assigned To', required: false }),
    additional_fields: Property.Json({ displayName: 'Additional Fields', required: false }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { short_description, description, caller_id, urgency, impact, assignment_group, assigned_to, additional_fields } = context.propsValue as any
    return snowRequest(auth, '/table/incident', 'POST', {
      ...(additional_fields && typeof additional_fields === 'object' && !Array.isArray(additional_fields) ? additional_fields : {}),
      short_description,
      description,
      caller_id,
      urgency,
      impact,
      assignment_group,
      assigned_to,
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to ServiceNow',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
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
    path: Property.ShortText({
      displayName: 'Path',
      description: 'API path after /api/now (e.g., /table/incident)',
      required: true,
    }),
    queryParams: Property.Json({
      displayName: 'Query Parameters',
      description: 'Query parameters as JSON object',
      required: false,
    }),
    body: Property.Json({
      displayName: 'Body',
      description: 'Request body (JSON)',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { method, path, queryParams, body } = context.propsValue as unknown as {
      method: string; path: string; queryParams?: Record<string, string>; body?: Record<string, unknown>
    }
    if (!path.startsWith('/') || path.includes('://')) throw new Error('Path must be a relative /api/now path such as /table/incident')
    return snowRequest(auth, path, method, body ?? undefined, queryParams ?? undefined)
  },
})

const newRecordTrigger = createTrigger({
  name: 'new_record',
  displayName: 'New Record',
  description: 'Triggers when a new record is created in a ServiceNow table',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    tableName: Property.ShortText({
      displayName: 'Table Name',
      description: 'The ServiceNow table to watch (e.g., incident)',
      required: true,
    }),
  },
  sampleData: {
    sys_id: 'abc123',
    sys_created_on: '2024-01-01 00:00:00',
    short_description: 'Sample record',
  },
  async onEnable(context) {
    await context.store.put('lastCreatedOn', new Date().toISOString().replace('T', ' ').slice(0, 19))
  },
  async onDisable(context) {
    await context.store.put('lastCreatedOn', null)
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { tableName } = context.propsValue as unknown as { tableName: string }
    const lastCreatedOn = (await context.store.get('lastCreatedOn') as string | null) ?? '1970-01-01 00:00:00'

    const params: Record<string, string> = {
      sysparm_query: `sys_created_on>${lastCreatedOn}^ORDERBYDESCsys_created_on`,
      sysparm_limit: '50',
    }

    const result = await snowRequest(auth, `/table/${encodePathPart(tableName)}`, 'GET', undefined, params) as {
      result?: Array<Record<string, unknown>>
    }
    const records = result.result ?? []

    if (records.length > 0) {
      const newest = records[0].sys_created_on as string
      if (newest) await context.store.put('lastCreatedOn', newest)
    }

    return records
  },
})

const recordUpdatedTrigger = createTrigger({
  name: 'record_updated',
  displayName: 'Record Updated',
  description: 'Triggers when a record is updated in a ServiceNow table',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    tableName: Property.ShortText({
      displayName: 'Table Name',
      description: 'The ServiceNow table to watch (e.g., incident)',
      required: true,
    }),
  },
  sampleData: {
    sys_id: 'abc123',
    sys_updated_on: '2024-01-01 00:00:00',
    short_description: 'Updated record',
  },
  async onEnable(context) {
    await context.store.put('lastUpdatedOn', new Date().toISOString().replace('T', ' ').slice(0, 19))
  },
  async onDisable(context) {
    await context.store.put('lastUpdatedOn', null)
  },
  async run(context) {
    const auth = context.auth as unknown as ServiceNowAuth
    const { tableName } = context.propsValue as unknown as { tableName: string }
    const lastUpdatedOn = (await context.store.get('lastUpdatedOn') as string | null) ?? '1970-01-01 00:00:00'

    const params: Record<string, string> = {
      sysparm_query: `sys_updated_on>${lastUpdatedOn}^ORDERBYDESCsys_updated_on`,
      sysparm_limit: '50',
    }

    const result = await snowRequest(auth, `/table/${encodePathPart(tableName)}`, 'GET', undefined, params) as {
      result?: Array<Record<string, unknown>>
    }
    const records = result.result ?? []

    if (records.length > 0) {
      const newest = records[0].sys_updated_on as string
      if (newest) await context.store.put('lastUpdatedOn', newest)
    }

    return records
  },
})

export const serviceNow = createPiece({
  displayName: 'ServiceNow',
  description: 'IT service management platform for incident, change, and request management',
  logoUrl: 'https://weavz.io/integrations/service-now.svg',
  authors: [],
  categories: [PieceCategory.CUSTOMER_SUPPORT, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your ServiceNow credentials',
    required: true,
    props: {
      instance: Property.ShortText({
        displayName: 'Instance',
        description: 'Your ServiceNow instance name (e.g., mycompany)',
        required: true,
      }),
      username: Property.ShortText({
        displayName: 'Username',
        required: true,
      }),
      password: PieceAuth.SecretText({
        displayName: 'Password',
        required: true,
      }),
    },
  }),
  actions: [
    listIncidentsAction,
    createIncidentAction,
    listRecordsAction,
    getRecordAction,
    createRecordAction,
    updateRecordAction,
    deleteRecordAction,
    searchRecordsAction,
    customApiCallAction,
  ],
  triggers: [newRecordTrigger, recordUpdatedTrigger],
})
