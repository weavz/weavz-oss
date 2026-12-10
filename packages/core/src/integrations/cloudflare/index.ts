import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.cloudflare.com/client/v4'

async function cloudflareRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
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
    throw new Error(`Cloudflare API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listZonesAction = createAction({
  name: 'list_zones',
  displayName: 'List Zones',
  description: 'List all zones in your Cloudflare account',
  requireAuth: true,
  props: {
    name: Property.ShortText({
      displayName: 'Domain Name',
      description: 'Filter by domain name (e.g., "example.com")',
      required: false,
    }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      options: {
        options: [
          { label: 'Active', value: 'active' },
          { label: 'Pending', value: 'pending' },
          { label: 'Initializing', value: 'initializing' },
          { label: 'Moved', value: 'moved' },
          { label: 'Deleted', value: 'deleted' },
        ],
      },
    }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 50 }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
  },
  async run(context) {
    const { name, status, perPage, page } = context.propsValue as unknown as {
      name?: string; status?: string; perPage?: number; page?: number
    }
    const params = new URLSearchParams()
    if (name) params.set('name', name)
    if (status) params.set('status', status)
    params.set('per_page', String(perPage ?? 50))
    params.set('page', String(page ?? 1))
    return cloudflareRequest(context.auth as unknown as string, `/zones?${params}`)
  },
})

const listDnsRecordsAction = createAction({
  name: 'list_dns_records',
  displayName: 'List DNS Records',
  description: 'List DNS records for a specific zone',
  requireAuth: true,
  props: {
    zoneId: Property.ShortText({ displayName: 'Zone ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Record Type',
      required: false,
      options: {
        options: [
          { label: 'A', value: 'A' },
          { label: 'AAAA', value: 'AAAA' },
          { label: 'CNAME', value: 'CNAME' },
          { label: 'MX', value: 'MX' },
          { label: 'TXT', value: 'TXT' },
          { label: 'NS', value: 'NS' },
          { label: 'SRV', value: 'SRV' },
          { label: 'CAA', value: 'CAA' },
        ],
      },
    }),
    name: Property.ShortText({ displayName: 'Record Name', description: 'Filter by record name', required: false }),
    perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { zoneId, type, name, perPage } = context.propsValue as unknown as {
      zoneId: string; type?: string; name?: string; perPage?: number
    }
    const params = new URLSearchParams()
    if (type) params.set('type', type)
    if (name) params.set('name', name)
    params.set('per_page', String(perPage ?? 100))
    return cloudflareRequest(context.auth as unknown as string, `/zones/${zoneId}/dns_records?${params}`)
  },
})

const createDnsRecordAction = createAction({
  name: 'create_dns_record',
  displayName: 'Create DNS Record',
  description: 'Create a new DNS record for a zone',
  requireAuth: true,
  props: {
    zoneId: Property.ShortText({ displayName: 'Zone ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Record Type',
      required: true,
      options: {
        options: [
          { label: 'A', value: 'A' },
          { label: 'AAAA', value: 'AAAA' },
          { label: 'CNAME', value: 'CNAME' },
          { label: 'MX', value: 'MX' },
          { label: 'TXT', value: 'TXT' },
          { label: 'NS', value: 'NS' },
          { label: 'SRV', value: 'SRV' },
        ],
      },
    }),
    name: Property.ShortText({ displayName: 'Name', description: 'DNS record name (e.g., "example.com")', required: true }),
    content: Property.ShortText({ displayName: 'Content', description: 'DNS record content (e.g., IP address)', required: true }),
    ttl: Property.Number({ displayName: 'TTL', description: 'Time to live in seconds (1 = automatic)', required: false, defaultValue: 1 }),
    proxied: Property.Checkbox({ displayName: 'Proxied', description: 'Whether the record is proxied through Cloudflare', required: false, defaultValue: false }),
    priority: Property.Number({ displayName: 'Priority', description: 'Priority for MX/SRV records', required: false }),
  },
  async run(context) {
    const { zoneId, type, name, content, ttl, proxied, priority } = context.propsValue as unknown as {
      zoneId: string; type: string; name: string; content: string; ttl?: number; proxied?: boolean; priority?: number
    }
    const body: Record<string, unknown> = { type, name, content, ttl: ttl ?? 1 }
    if (proxied !== undefined) body.proxied = proxied
    if (priority !== undefined) body.priority = priority
    return cloudflareRequest(context.auth as unknown as string, `/zones/${zoneId}/dns_records`, 'POST', body)
  },
})

const purgeCacheAction = createAction({
  name: 'purge_cache',
  displayName: 'Purge Cache',
  description: 'Purge cached content for a zone',
  requireAuth: true,
  props: {
    zoneId: Property.ShortText({ displayName: 'Zone ID', required: true }),
    purgeEverything: Property.Checkbox({
      displayName: 'Purge Everything',
      description: 'Purge all cached files for the zone',
      required: false,
      defaultValue: false,
    }),
    files: Property.Array({
      displayName: 'Files',
      description: 'URLs of specific files to purge (if not purging everything)',
      required: false,
    }),
  },
  async run(context) {
    const { zoneId, purgeEverything, files } = context.propsValue as unknown as {
      zoneId: string; purgeEverything?: boolean; files?: string[]
    }
    const body: Record<string, unknown> = {}
    if (purgeEverything) {
      body.purge_everything = true
    } else if (files && files.length > 0) {
      body.files = files
    } else {
      throw new Error('Either purge everything or provide specific file URLs to purge')
    }
    return cloudflareRequest(context.auth as unknown as string, `/zones/${zoneId}/purge_cache`, 'POST', body)
  },
})

const listWorkersAction = createAction({
  name: 'list_workers',
  displayName: 'List Workers',
  description: 'List all Workers scripts in your account',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({
      displayName: 'Account ID',
      description: 'Your Cloudflare account ID',
      required: true,
    }),
  },
  async run(context) {
    const { accountId } = context.propsValue as unknown as { accountId: string }
    return cloudflareRequest(context.auth as unknown as string, `/accounts/${accountId}/workers/scripts`)
  },
})

export const cloudflare = createPiece({
  displayName: 'Cloudflare',
  description: 'Web performance and security platform with DNS, CDN, and serverless compute',
  logoUrl: 'https://cdn.activepieces.com/pieces/cloudflare.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Cloudflare API token (create at dash.cloudflare.com/profile/api-tokens)',
    required: true,
  }),
  actions: [listZonesAction, listDnsRecordsAction, createDnsRecordAction, purgeCacheAction, listWorkersAction],
  triggers: [],
})
