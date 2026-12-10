import { XMLParser } from 'fast-xml-parser'
import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>

type OdooAuthInput = {
  props?: {
    base_url?: string
    database?: string
    username?: string
    api_key?: string
  }
  base_url?: string
  database?: string
  username?: string
  api_key?: string
}

type OdooAuth = {
  baseUrl: string
  database: string
  username: string
  apiKey: string
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
})

export const odooAuth = PieceAuth.CustomAuth({
  props: {
    base_url: Property.ShortText({
      displayName: 'Odoo URL',
      description: 'Enter the base URL',
      required: true,
    }),
    database: Property.ShortText({
      displayName: 'Odoo Database',
      description: 'Enter the database name',
      required: true,
    }),
    username: Property.ShortText({
      displayName: 'Odoo Username',
      description: 'Enter the username',
      required: true,
    }),
    api_key: PieceAuth.SecretText({
      displayName: 'Odoo API Key',
      description: 'Enter the API Key',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await authenticate(getAuth(auth))
      return { valid: true }
    } catch {
      return {
        valid: false,
        error: 'Connection failed. Please check your credentials and try again.',
      }
    }
  },
  required: true,
})

function getAuth(auth: unknown): OdooAuth {
  const value = (auth ?? {}) as OdooAuthInput
  const props = value.props ?? value
  const baseUrl = props.base_url?.trim()
  const database = props.database?.trim()
  const username = props.username?.trim()
  const apiKey = props.api_key
  if (!baseUrl || !database || !username || !apiKey) {
    throw new Error('Odoo URL, database, username, and API key are required')
  }
  return {
    baseUrl: normalizePublicHttpsServiceUrl(baseUrl, 'Odoo URL'),
    database,
    username,
    apiKey,
  }
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function xmlValue(value: unknown): string {
  if (value === null || value === undefined) return '<value><boolean>0</boolean></value>'
  if (typeof value === 'boolean') return `<value><boolean>${value ? '1' : '0'}</boolean></value>`
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('XML-RPC numbers must be finite')
    if (Number.isInteger(value)) return `<value><int>${value}</int></value>`
    return `<value><double>${value}</double></value>`
  }
  if (value instanceof Date) {
    return `<value><dateTime.iso8601>${value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}</dateTime.iso8601></value>`
  }
  if (Array.isArray(value)) {
    return `<value><array><data>${value.map(xmlValue).join('')}</data></array></value>`
  }
  if (typeof value === 'object') {
    const members = Object.entries(value as JsonObject)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => `<member><name>${xmlEscape(key)}</name>${xmlValue(entry)}</member>`)
      .join('')
    return `<value><struct>${members}</struct></value>`
  }
  return `<value><string>${xmlEscape(String(value))}</string></value>`
}

function methodCallXml(method: string, params: unknown[]): string {
  return `<?xml version="1.0"?><methodCall><methodName>${xmlEscape(method)}</methodName><params>${params
    .map((param) => `<param>${xmlValue(param)}</param>`)
    .join('')}</params></methodCall>`
}

function toArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

function textValue(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'object' && '#text' in (value as JsonObject)) return String((value as JsonObject)['#text'])
  return String(value)
}

function parseXmlValue(valueNode: unknown): unknown {
  if (valueNode === undefined || valueNode === null) return null
  if (typeof valueNode !== 'object') return textValue(valueNode)

  const node = valueNode as JsonObject
  if ('nil' in node) return null
  if ('string' in node) return textValue(node.string)
  if ('int' in node) return Number(textValue(node.int))
  if ('i4' in node) return Number(textValue(node.i4))
  if ('double' in node) return Number(textValue(node.double))
  if ('boolean' in node) return textValue(node.boolean) === '1' || textValue(node.boolean).toLowerCase() === 'true'
  if ('dateTime.iso8601' in node) return textValue(node['dateTime.iso8601'])
  if ('base64' in node) return textValue(node.base64).replace(/\s+/g, '')
  if ('array' in node) {
    const arrayNode = node.array as JsonObject
    const dataNode = (arrayNode?.data ?? {}) as JsonObject
    return toArray(dataNode.value).map(parseXmlValue)
  }
  if ('struct' in node) {
    const result: JsonObject = {}
    const structNode = node.struct as JsonObject
    for (const member of toArray(structNode.member as JsonObject | JsonObject[] | undefined)) {
      result[textValue(member.name)] = parseXmlValue(member.value)
    }
    return result
  }

  if ('#text' in node) return textValue(node)
  const keys = Object.keys(node)
  if (keys.length === 1) return parseXmlValue(node[keys[0]])
  return node
}

function parseXmlResponse(xml: string): unknown {
  const parsed = xmlParser.parse(xml) as JsonObject
  const response = parsed.methodResponse as JsonObject | undefined
  if (!response) throw new Error('Invalid XML-RPC response')

  if (response.fault) {
    const faultValue = parseXmlValue(((response.fault as JsonObject).value))
    const fault = faultValue && typeof faultValue === 'object' ? faultValue as JsonObject : {}
    throw new Error(`Odoo XML-RPC fault ${String(fault.faultCode ?? '')}: ${String(fault.faultString ?? faultValue ?? 'Unknown fault')}`)
  }

  const params = (response.params as JsonObject | undefined)
  const param = toArray(params?.param as JsonObject | JsonObject[] | undefined)[0]
  return parseXmlValue(param?.value)
}

async function xmlRpcCall(auth: OdooAuth, path: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(`${auth.baseUrl}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'text/xml',
      'Content-Type': 'text/xml',
    },
    body: methodCallXml(method, params),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Odoo XML-RPC HTTP error (${response.status}): ${text.slice(0, 500)}`)
  }
  return parseXmlResponse(text)
}

async function authenticate(auth: OdooAuth): Promise<number> {
  const uid = await xmlRpcCall(auth, '/xmlrpc/2/common', 'authenticate', [
    auth.database,
    auth.username,
    auth.apiKey,
    {},
  ])
  if (typeof uid !== 'number' || uid <= 0) throw new Error('Odoo authentication did not return a valid user id')
  return uid
}

async function executeKw(auth: OdooAuth, model: string, method: string, args: unknown[] = [], kwargs?: JsonObject): Promise<unknown> {
  const uid = await authenticate(auth)
  const params: unknown[] = [auth.database, uid, auth.apiKey, model, method, args]
  if (kwargs && Object.keys(kwargs).length > 0) params.push(kwargs)
  return xmlRpcCall(auth, '/xmlrpc/2/object', 'execute_kw', params)
}

function compactObject(value: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue
    if (Array.isArray(entry) && entry.length === 0) continue
    result[key] = entry
  }
  return result
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      throw new Error(`${label} must be a JSON object`)
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be a JSON object`)
  return value as JsonObject
}

function parseDomain(value: unknown): unknown[] {
  if (value === undefined || value === null || value === '') return []
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      throw new Error('Domain must be a JSON array')
    }
  }
  if (!Array.isArray(value)) throw new Error('Domain must be a JSON array')
  return value
}

function parseFields(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value.map(String).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter(Boolean)
  return undefined
}

function normalizeRecordId(value: unknown): number {
  const id = typeof value === 'number' ? value : Number.parseInt(String(value), 10)
  if (!Number.isInteger(id) || id <= 0) throw new Error('Record ID must be a positive integer')
  return id
}

async function searchPartnerByName(auth: OdooAuth, name: string, isCompany: boolean): Promise<number[]> {
  const ids = await executeKw(auth, 'res.partner', 'search', [
    [['is_company', '=', isCompany], ['name', '=', name]],
  ], { limit: 1 })
  return Array.isArray(ids) ? ids.map(Number).filter(Number.isInteger) : []
}

async function upsertPartner(auth: OdooAuth, fields: JsonObject, isCompany: boolean): Promise<{ success: true; id: number; action: 'created' | 'updated' }> {
  const name = String(fields.name ?? '')
  const existingIds = await searchPartnerByName(auth, name, isCompany)
  if (existingIds.length > 0) {
    await executeKw(auth, 'res.partner', 'write', [[existingIds[0]], fields])
    return { success: true, id: existingIds[0], action: 'updated' }
  }
  const created = await executeKw(auth, 'res.partner', 'create', [fields])
  const id = Array.isArray(created) ? Number(created[0]) : Number(created)
  if (!Number.isInteger(id) || id <= 0) throw new Error('Odoo did not return a created record id')
  return { success: true, id, action: 'created' }
}

const getContacts = createAction({
  name: 'get_contacts',
  auth: odooAuth,
  displayName: 'Get contacts',
  description: 'Get contacts on Odoo',
  props: {
    type: Property.StaticDropdown({
      displayName: 'Type',
      description: 'Select which contact type to get',
      required: true,
      options: {
        options: [
          { label: 'Contact', value: false },
          { label: 'Company', value: true },
        ],
      },
    }),
    name: Property.ShortText({
      displayName: 'Contact Name',
      description: 'Would you like to search any specific name?',
      required: false,
    }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const isCompany = Boolean((context.propsValue as JsonObject).type)
    const name = (context.propsValue as JsonObject).name
    const domain = name
      ? [['is_company', '=', isCompany], ['name', 'like', String(name)]]
      : [['is_company', '=', isCompany]]
    const fields = isCompany
      ? ['name', 'phone', 'email', 'country_id']
      : ['name', 'phone', 'email', 'company_name', 'function']
    return executeKw(auth, 'res.partner', 'search_read', [domain], { fields })
  },
})

const createContact = createAction({
  name: 'create_contact',
  auth: odooAuth,
  displayName: 'Create contact',
  description: 'Create/Update contact on Odoo',
  props: {
    name: Property.ShortText({ displayName: 'Contact Name', required: true }),
    phone: Property.ShortText({ displayName: 'Contact Phone', required: true }),
    email: Property.ShortText({ displayName: 'Contact E-mail', required: true }),
    company: Property.ShortText({ displayName: 'Company Name', required: true }),
    title: Property.ShortText({ displayName: 'Job Title', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return upsertPartner(getAuth(context.auth), compactObject({
      name: props.name,
      phone: props.phone,
      email: props.email,
      company_name: props.company,
      function: props.title,
      is_company: false,
    }), false)
  },
})

const createCompany = createAction({
  name: 'create_company',
  auth: odooAuth,
  displayName: 'Create company',
  description: 'Create/Update company on Odoo',
  props: {
    name: Property.ShortText({ displayName: 'Company Name', required: true }),
    phone: Property.ShortText({ displayName: 'Company Phone', required: true }),
    email: Property.ShortText({ displayName: 'Company E-mail', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return upsertPartner(getAuth(context.auth), compactObject({
      name: props.name,
      phone: props.phone,
      email: props.email,
      is_company: true,
    }), true)
  },
})

const getRecords = createAction({
  name: 'get_records',
  auth: odooAuth,
  displayName: 'Custom Search and read records',
  description: 'Records can be listed and filtered',
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'Model name. e.g.: res.partner',
      required: true,
      defaultValue: 'res.partner',
    }),
    domain: Property.Json({
      displayName: 'Search domains',
      required: false,
      description: 'A domain is a list of criteria, each criterion being a triple of (field_name, operator, value).',
      defaultValue: [['is_company', '=', true]],
    }),
    fields: Property.Array({
      displayName: 'Fields',
      description: 'Returns the requested fields of the records. When undefined, returns all fields.',
      required: false,
    }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const kwargs = compactObject({
      fields: parseFields(props.fields),
      offset: props.offset,
      limit: props.limit,
    })
    return executeKw(getAuth(context.auth), String(props.model), 'search_read', [parseDomain(props.domain)], kwargs)
  },
})

const createRecord = createAction({
  name: 'create_record',
  auth: odooAuth,
  displayName: 'Custom Create Record',
  description: 'Create a new record in the specified model',
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'Model name. e.g.: res.partner',
      required: true,
      defaultValue: 'res.partner',
    }),
    fields: Property.Json({
      displayName: 'Fields and Values',
      description: 'JSON object of field names and their corresponding values',
      required: true,
      defaultValue: { name: 'New Partner', email: 'newpartner@example.com' },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const id = await executeKw(getAuth(context.auth), String(props.model), 'create', [parseJsonObject(props.fields, 'Fields')])
    return { id }
  },
})

const updateRecord = createAction({
  name: 'update_record',
  auth: odooAuth,
  displayName: 'Custom Update Record',
  description: 'Update an existing record in the specified model',
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'Model name. e.g.: res.partner',
      required: true,
      defaultValue: 'res.partner',
    }),
    recordId: Property.Number({
      displayName: 'Record ID',
      description: 'ID of the record to update',
      required: true,
    }),
    fields: Property.Json({
      displayName: 'Fields and Values',
      description: 'JSON object of field names and their corresponding values',
      required: true,
      defaultValue: { email: 'updatedemail@example.com' },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const success = await executeKw(getAuth(context.auth), String(props.model), 'write', [
      [normalizeRecordId(props.recordId)],
      parseJsonObject(props.fields, 'Fields'),
    ])
    return { success }
  },
})

function customMethodParams(method: string, methodParams: JsonObject): { args: unknown[]; kwargs?: JsonObject } {
  switch (method) {
    case 'read':
      return {
        args: [Array.isArray(methodParams.record_ids) ? methodParams.record_ids.map(normalizeRecordId) : []],
        kwargs: compactObject({ fields: parseFields(methodParams.fields) }),
      }
    case 'search_read':
      return {
        args: [parseDomain(methodParams.domain)],
        kwargs: compactObject({
          fields: parseFields(methodParams.fields),
          offset: methodParams.offset,
          limit: methodParams.limit,
        }),
      }
    case 'search':
      return {
        args: [parseDomain(methodParams.domain)],
        kwargs: compactObject({ offset: methodParams.offset, limit: methodParams.limit }),
      }
    case 'search_count':
      return { args: [parseDomain(methodParams.domain)] }
    case 'create':
      return { args: [parseJsonObject(methodParams.values, 'Values')] }
    case 'write':
      return {
        args: [[normalizeRecordId(methodParams.record_id)], parseJsonObject(methodParams.values, 'Values')],
      }
    case 'unlink':
      if (methodParams.confirm_unlink !== true) throw new Error('Odoo unlink requires delete confirmation.')
      return { args: [[normalizeRecordId(methodParams.record_id)]] }
    case 'fields_get':
      return { args: [], kwargs: compactObject({ attributes: parseFields(methodParams.attributes) }) }
    default:
      throw new Error(`Unsupported Odoo method: ${method}`)
  }
}

const customOdooApiCall = createAction({
  name: 'custom_odoo_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom XML-RPC API call to Odoo',
  auth: odooAuth,
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'The Odoo model to interact with (e.g., res.partner, product.product)',
      required: true,
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      description: 'The method to call on the model',
      options: {
        options: [
          { value: 'read', label: 'Read' },
          { value: 'search_read', label: 'Search read' },
          { value: 'search_count', label: 'Search count' },
          { value: 'search', label: 'Search' },
          { value: 'create', label: 'Create' },
          { value: 'write', label: 'Write' },
          { value: 'unlink', label: 'Unlink' },
          { value: 'fields_get', label: 'Fields get' },
        ],
      },
      required: true,
    }),
    method_params: Property.DynamicProperties({
      auth: odooAuth,
      displayName: '',
      required: true,
      refreshers: ['method'],
      props: async ({ method }) => {
        if (!method) return {}
        const propsMap: Record<string, any> = {
          read: {
            record_ids: Property.Array({ displayName: 'Record IDs', description: 'IDs of the records to read', required: true }),
            fields: Property.Array({ displayName: 'Fields', description: 'Returns the requested fields of the records. When undefined, returns all fields.', required: false }),
          },
          search: {
            domain: Property.Json({ displayName: 'Domain', defaultValue: [['is_company', '=', true]], required: false }),
            limit: Property.Number({ displayName: 'Limit', required: false }),
            offset: Property.Number({ displayName: 'Offset', required: false }),
          },
          search_read: {
            domain: Property.Json({ displayName: 'Domain', defaultValue: [['is_company', '=', true]], required: false }),
            fields: Property.Array({ displayName: 'Fields', description: 'Returns the requested fields of the records. When undefined, returns all fields.', required: false }),
            limit: Property.Number({ displayName: 'Limit', required: false }),
            offset: Property.Number({ displayName: 'Offset', required: false }),
          },
          search_count: {
            domain: Property.Json({ displayName: 'Domain', defaultValue: [['is_company', '=', true]], required: false }),
          },
          create: {
            values: Property.Object({ displayName: 'Values', description: 'Values to create', required: true }),
          },
          write: {
            record_id: Property.Number({ displayName: 'Record ID', description: 'ID of the record to update', required: true }),
            values: Property.Object({ displayName: 'Values', description: 'Values to update', required: true }),
          },
          unlink: {
            record_id: Property.Number({ displayName: 'Record ID', description: 'ID of the record to delete', required: true }),
            confirm_unlink: Property.Checkbox({
              displayName: 'Confirm Unlink',
              description: 'Confirm deletion of the exact Odoo record ID.',
              required: true,
              defaultValue: false,
            }),
          },
          fields_get: {
            attributes: Property.Array({ displayName: 'Attributes', required: false, defaultValue: ['string', 'help', 'type'] }),
          },
        }
        return propsMap[String(method)] ?? {}
      },
    }),
  },
  async run({ auth, propsValue }) {
    const props = propsValue as JsonObject
    const params = customMethodParams(String(props.method), parseJsonObject(props.method_params ?? {}, 'Method parameters'))
    return executeKw(getAuth(auth), String(props.model), String(props.method), params.args, params.kwargs)
  },
})

export const odoo = createPiece({
  displayName: 'Odoo',
  description: 'Open source all-in-one management software',
  auth: odooAuth,
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://weavz.io/integrations/odoo.svg',
  authors: ['mariomeyer', 'kishanprmr', 'abuaboud', 'weavz'],
  categories: [PieceCategory.COMMERCE, PieceCategory.ACCOUNTING, PieceCategory.PRODUCTIVITY],
  actions: [
    getContacts,
    createContact,
    createCompany,
    getRecords,
    createRecord,
    updateRecord,
    customOdooApiCall,
  ],
  triggers: [],
})
