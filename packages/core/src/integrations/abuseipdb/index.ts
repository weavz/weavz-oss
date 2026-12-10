import { secretTextValue } from '../auth-helpers'
import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.abuseipdb.com/api/v2'
type Params = Record<string, string | number | boolean | undefined>

async function request(auth: unknown, path: string, params: Params = {}, method = 'GET', csv?: string) {
  const values = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') values.set(name, String(value))
  }
  const headers: Record<string, string> = { Key: secretTextValue(auth), Accept: 'application/json' }
  let body: BodyInit | undefined
  let url = `${BASE_URL}/${path}`
  if (csv !== undefined) {
    const form = new FormData()
    form.set('csv', new Blob([csv], { type: 'text/csv' }), 'reports.csv')
    body = form
  } else if (method === 'POST') {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    body = values.toString()
  } else if (values.size) url += `?${values.toString()}`
  const response = await fetch(url, { method, headers, body })
  if (!response.ok) throw new Error(`AbuseIPDB API error (${response.status}): ${await response.text()}`)
  return response.json()
}

const ipAddress = () => Property.ShortText({ displayName: 'IP Address', description: 'IPv4 or IPv6 address.', required: true })
const maxAge = () => Property.Number({ displayName: 'Maximum Age (days)', description: 'Only include reports within this number of days (1–365); plan limits may apply.', required: false })
const check = createAction({
  name: 'check_ip', displayName: 'Check IP Address', description: 'Look up abuse confidence and metadata for an IP address.', requireAuth: true,
  props: { ipAddress: ipAddress(), maxAgeInDays: maxAge(), verbose: Property.Checkbox({ displayName: 'Include Reports', description: 'Include individual reports in the response.', required: false, defaultValue: false }) },
  async run(context) { const p = context.propsValue as unknown as { ipAddress: string; maxAgeInDays?: number; verbose?: boolean }; return request(context.auth, 'check', { ipAddress: p.ipAddress, maxAgeInDays: p.maxAgeInDays, verbose: p.verbose ? true : undefined }) },
})
const reports = createAction({
  name: 'list_reports', displayName: 'List Reports', description: 'List reports for an IP address with pagination.', requireAuth: true,
  props: { ipAddress: ipAddress(), maxAgeInDays: maxAge(), page: Property.Number({ displayName: 'Page', required: false }), perPage: Property.Number({ displayName: 'Results per Page', description: '1–100.', required: false }) },
  async run(context) { const p = context.propsValue as unknown as { ipAddress: string; maxAgeInDays?: number; page?: number; perPage?: number }; return request(context.auth, 'reports', p) },
})
const blacklist = createAction({
  name: 'get_blacklist', displayName: 'Get Blacklist', description: 'Retrieve reported IPs above a confidence threshold. Availability and limits depend on your plan.', requireAuth: true,
  props: { confidenceMinimum: Property.Number({ displayName: 'Minimum Confidence', description: 'Minimum abuse confidence score, 25–100.', required: false }), limit: Property.Number({ displayName: 'Limit', description: 'Maximum addresses to return; plan limits apply.', required: false }), ipVersion: Property.StaticDropdown({ displayName: 'IP Version', required: false, options: { options: [{ label: 'IPv4', value: '4' }, { label: 'IPv6', value: '6' }] } }), onlyCountries: Property.ShortText({ displayName: 'Include Countries', description: 'Comma-separated ISO country codes; plan restrictions apply.', required: false }), exceptCountries: Property.ShortText({ displayName: 'Exclude Countries', description: 'Comma-separated ISO country codes; plan restrictions apply.', required: false }) },
  async run(context) { return request(context.auth, 'blacklist', context.propsValue as unknown as Params) },
})
const checkBlock = createAction({
  name: 'check_block', displayName: 'Check Network Block', description: 'Retrieve abuse data for a CIDR network. Network size and lookback limits depend on your plan.', requireAuth: true,
  props: { network: Property.ShortText({ displayName: 'Network', description: 'CIDR network such as 192.0.2.0/24.', required: true }), maxAgeInDays: maxAge() },
  async run(context) { return request(context.auth, 'check-block', context.propsValue as unknown as Params) },
})
const report = createAction({
  name: 'report_ip', displayName: 'Report IP Address', description: 'Submit an abuse report for one IP address to AbuseIPDB.', requireAuth: true,
  props: { ip: ipAddress(), categories: Property.ShortText({ displayName: 'Category IDs', description: 'Comma-separated AbuseIPDB category IDs, such as 18,22.', required: true }), comment: Property.LongText({ displayName: 'Comment', description: 'Evidence describing the abuse; remove personal information before submitting.', required: false }), timestamp: Property.ShortText({ displayName: 'Timestamp', description: 'When the incident occurred, as an ISO 8601 timestamp.', required: false }) },
  async run(context) { return request(context.auth, 'report', context.propsValue as unknown as Params, 'POST') },
})
const bulkReport = createAction({
  name: 'bulk_report', displayName: 'Bulk Report IP Addresses', description: 'Submit a CSV of abuse reports. Each row is submitted to AbuseIPDB.', requireAuth: true,
  props: { csv: Property.LongText({ displayName: 'CSV Content', description: 'CSV with IP, Categories, ReportDate and Comment. Maximum 10,000 lines and under 8 MB; report dates must be within two months. Remove personal information.', required: true }) },
  async run(context) { const { csv } = context.propsValue as unknown as { csv: string }; return request(context.auth, 'bulk-report', {}, 'POST', csv) },
})
const clear = createAction({
  name: 'clear_address', displayName: 'Clear My Reports for an Address', description: 'Delete all reports submitted by your account for the specified IP address.', requireAuth: true,
  props: { ipAddress: ipAddress() },
  async run(context) { return request(context.auth, 'clear-address', context.propsValue as unknown as Params, 'DELETE') },
})
export const abuseipdb = createPiece({
  displayName: 'AbuseIPDB', description: 'Check IP reputation and submit or manage abuse reports.', logoUrl: 'https://weavz.io/integrations/abuseipdb.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({ displayName: 'API Key', description: 'Your AbuseIPDB API key.', required: true }),
  actions: [check, reports, blacklist, checkBlock, report, bulkReport, clear], triggers: [],
})
