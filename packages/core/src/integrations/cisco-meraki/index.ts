import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.meraki.com/api/v1'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function compact(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (hasValue(value)) result[key] = value
  }
  return result
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

function encodeSegment(value: unknown, label = 'ID'): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) {
    throw new Error(`Meraki ${label} must be a single path segment.`)
  }
  return encodeURIComponent(text)
}

function appendQuery(path: string, query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}?${suffix}` : path
}

function parseStringList(value: unknown, label: string): string[] {
  const values = Array.isArray(value)
    ? value
    : String(value ?? '').split(',')
  const result = values.map((entry) => String(entry ?? '').trim()).filter(Boolean)
  if (!result.length) throw new Error(`${label} must include at least one value.`)
  return result
}

async function merakiRequest(auth: unknown, path: string, method = 'GET', body?: JsonObject): Promise<unknown> {
  if (!path.startsWith('/')) throw new Error('Meraki API path must start with "/".')
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'X-Cisco-Meraki-API-Key': secretTextValue(auth, 'Meraki API key'),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) as unknown : { success: true, status: response.status }
  if (!response.ok) throw new Error(`Meraki API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  return data
}

const paginationProps = {
  perPage: Property.Number({ displayName: 'Per Page', required: false, defaultValue: 100 }),
  startingAfter: Property.ShortText({ displayName: 'Starting After', description: 'Meraki pagination cursor.', required: false }),
  endingBefore: Property.ShortText({ displayName: 'Ending Before', description: 'Meraki pagination cursor.', required: false }),
}

const listOrganizationsAction = createAction({
  name: 'list_organizations',
  displayName: 'List Organizations',
  description: 'List Meraki organizations available to the API key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return merakiRequest(context.auth, '/organizations')
  },
})

const listNetworksAction = createAction({
  name: 'list_networks',
  displayName: 'List Networks',
  description: 'List networks in a Meraki organization with bounded pagination.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    ...paginationProps,
  },
  async run(context) {
    const props = context.propsValue as { organizationId: string; perPage?: number; startingAfter?: string; endingBefore?: string }
    return merakiRequest(context.auth, appendQuery(`/organizations/${encodeSegment(props.organizationId, 'organization ID')}/networks`, compact({
      perPage: clampInt(props.perPage, 100, 3, 1000),
      startingAfter: props.startingAfter,
      endingBefore: props.endingBefore,
    })))
  },
})

const createNetworkAction = createAction({
  name: 'create_network',
  displayName: 'Create Network',
  description: 'Create a Meraki network in an organization.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    name: Property.ShortText({ displayName: 'Network Name', required: true }),
    productTypes: Property.ShortText({ displayName: 'Product Types', description: 'Comma-separated product types, for example appliance, switch, wireless.', required: true }),
    timeZone: Property.ShortText({ displayName: 'Time Zone', description: 'IANA time zone, for example America/Los_Angeles.', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated network tags.', required: false }),
    confirmCreate: Property.Checkbox({ displayName: 'Confirm Create Network', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { organizationId: string; name: string; productTypes: string; timeZone?: string; tags?: string; confirmCreate?: boolean }
    if (props.confirmCreate !== true) throw new Error('Confirm Create Network before running this action.')
    return merakiRequest(context.auth, `/organizations/${encodeSegment(props.organizationId, 'organization ID')}/networks`, 'POST', compact({
      name: props.name,
      productTypes: parseStringList(props.productTypes, 'Product Types'),
      timeZone: props.timeZone,
      tags: props.tags ? parseStringList(props.tags, 'Tags') : undefined,
    }))
  },
})

const listDeviceStatusesAction = createAction({
  name: 'list_device_statuses',
  displayName: 'List Device Statuses',
  description: 'List the status of every Meraki device in an organization.',
  requireAuth: true,
  props: {
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: true }),
    ...paginationProps,
    statuses: Property.ShortText({ displayName: 'Statuses', description: 'Optional comma-separated status filters such as online,offline,alerting.', required: false }),
    productTypes: Property.ShortText({ displayName: 'Product Types', description: 'Optional comma-separated product type filters.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { organizationId: string; perPage?: number; startingAfter?: string; endingBefore?: string; statuses?: string; productTypes?: string }
    return merakiRequest(context.auth, appendQuery(`/organizations/${encodeSegment(props.organizationId, 'organization ID')}/devices/statuses`, compact({
      perPage: clampInt(props.perPage, 100, 3, 1000),
      startingAfter: props.startingAfter,
      endingBefore: props.endingBefore,
      statuses: props.statuses,
      productTypes: props.productTypes,
    })))
  },
})

const getDeviceAction = createAction({
  name: 'get_device',
  displayName: 'Get Device',
  description: 'Get a Meraki device by exact serial number.',
  requireAuth: true,
  props: {
    serial: Property.ShortText({ displayName: 'Device Serial', required: true }),
  },
  async run(context) {
    const { serial } = context.propsValue as { serial: string }
    return merakiRequest(context.auth, `/devices/${encodeSegment(serial, 'device serial')}`)
  },
})

const updateDeviceAction = createAction({
  name: 'update_device',
  displayName: 'Update Device',
  description: 'Update mutable Meraki device metadata such as name, tags, notes, address, or move map marker.',
  requireAuth: true,
  props: {
    serial: Property.ShortText({ displayName: 'Device Serial', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    tags: Property.ShortText({ displayName: 'Tags', description: 'Comma-separated tag list.', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
    address: Property.ShortText({ displayName: 'Address', required: false }),
    moveMapMarker: Property.Checkbox({ displayName: 'Move Map Marker', required: false, defaultValue: false }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update Device', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { serial: string; name?: string; tags?: string; notes?: string; address?: string; moveMapMarker?: boolean; confirmUpdate?: boolean }
    if (props.confirmUpdate !== true) throw new Error('Confirm Update Device before running this action.')
    return merakiRequest(context.auth, `/devices/${encodeSegment(props.serial, 'device serial')}`, 'PUT', compact({
      name: props.name,
      tags: props.tags ? parseStringList(props.tags, 'Tags') : undefined,
      notes: props.notes,
      address: props.address,
      moveMapMarker: props.moveMapMarker,
    }))
  },
})

const rebootDeviceAction = createAction({
  name: 'reboot_device',
  displayName: 'Reboot Device',
  description: 'Reboot a Meraki device by exact serial number.',
  requireAuth: true,
  props: {
    serial: Property.ShortText({ displayName: 'Device Serial', required: true }),
    confirmReboot: Property.Checkbox({ displayName: 'Confirm Reboot Device', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { serial: string; confirmReboot?: boolean }
    if (props.confirmReboot !== true) throw new Error('Confirm Reboot Device before running this action.')
    return merakiRequest(context.auth, `/devices/${encodeSegment(props.serial, 'device serial')}/reboot`, 'POST', {})
  },
})

const claimNetworkDevicesAction = createAction({
  name: 'claim_network_devices',
  displayName: 'Claim Network Devices',
  description: 'Claim one or more Meraki device serials into a network.',
  requireAuth: true,
  props: {
    networkId: Property.ShortText({ displayName: 'Network ID', required: true }),
    serials: Property.LongText({ displayName: 'Device Serials', description: 'Comma-separated device serials to claim.', required: true }),
    confirmClaim: Property.Checkbox({ displayName: 'Confirm Claim Devices', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as { networkId: string; serials: string; confirmClaim?: boolean }
    if (props.confirmClaim !== true) throw new Error('Confirm Claim Devices before running this action.')
    return merakiRequest(context.auth, `/networks/${encodeSegment(props.networkId, 'network ID')}/devices/claim`, 'POST', {
      serials: parseStringList(props.serials, 'Device Serials'),
    })
  },
})

export const ciscoMeraki = createPiece({
  displayName: 'Cisco Meraki',
  description: 'Cloud-managed networking and security operations through the Meraki Dashboard API.',
  logoUrl: 'https://meraki.cisco.com/favicon.ico',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Meraki API Key',
    description: 'Cisco Meraki Dashboard API key sent in the X-Cisco-Meraki-API-Key header.',
    required: true,
  }),
  actions: [
    listOrganizationsAction,
    listNetworksAction,
    createNetworkAction,
    listDeviceStatusesAction,
    getDeviceAction,
    updateDeviceAction,
    rebootDeviceAction,
    claimNetworkDevicesAction,
  ],
  triggers: [],
})
