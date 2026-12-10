import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const CONSOLE_BASE_URL = 'https://console.jumpcloud.com/api'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.trunc(parsed), min), max)
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value)
}

function appendQuery(path: string, query: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!hasValue(value)) continue
    params.set(key, String(value))
  }
  const suffix = params.toString()
  if (!suffix) return path
  return `${path}${path.includes('?') ? '&' : '?'}${suffix}`
}

async function jumpcloudRequest(auth: unknown, path: string) {
  if (!path.startsWith('/')) throw new Error('JumpCloud request path must start with "/".')
  const response = await fetch(`${CONSOLE_BASE_URL}${path}`, {
    headers: {
      'x-api-key': secretTextValue(auth, 'JumpCloud API key'),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`JumpCloud API error (${response.status}): ${text}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function listQuery(props: { limit?: number; skip?: number; search?: string; filter?: string }): JsonObject {
  return {
    limit: clampInt(props.limit, 100, 1, 500),
    skip: clampInt(props.skip, 0, 0, 100000),
    search: props.search,
    filter: props.filter,
  }
}

const paginationProps = {
  limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
  skip: Property.Number({ displayName: 'Skip', description: 'Number of records to skip for pagination.', required: false, defaultValue: 0 }),
}

const listSystemUsersAction = createAction({
  name: 'list_system_users',
  displayName: 'List System Users',
  description: 'List system users in your JumpCloud organization.',
  requireAuth: true,
  props: {
    ...paginationProps,
    search: Property.ShortText({ displayName: 'Search', description: 'Search by username, email, or name.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; skip?: number; search?: string }
    return jumpcloudRequest(context.auth, appendQuery('/systemusers', listQuery(props)))
  },
})

const getSystemUserAction = createAction({
  name: 'get_system_user',
  displayName: 'Get System User',
  description: 'Get a specific JumpCloud system user by ID.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
  },
  async run(context) {
    const { userId } = context.propsValue as { userId: string }
    return jumpcloudRequest(context.auth, `/systemusers/${encodeSegment(userId)}`)
  },
})

const listSystemsAction = createAction({
  name: 'list_systems',
  displayName: 'List Systems',
  description: 'List systems and devices in your JumpCloud organization.',
  requireAuth: true,
  props: paginationProps,
  async run(context) {
    const props = context.propsValue as { limit?: number; skip?: number }
    return jumpcloudRequest(context.auth, appendQuery('/systems', listQuery(props)))
  },
})

const getSystemAction = createAction({
  name: 'get_system',
  displayName: 'Get System',
  description: 'Get a specific JumpCloud system by ID.',
  requireAuth: true,
  props: {
    systemId: Property.ShortText({ displayName: 'System ID', required: true }),
  },
  async run(context) {
    const { systemId } = context.propsValue as { systemId: string }
    return jumpcloudRequest(context.auth, `/systems/${encodeSegment(systemId)}`)
  },
})

const listUserGroupsAction = createAction({
  name: 'list_user_groups',
  displayName: 'List User Groups',
  description: 'List JumpCloud user groups.',
  requireAuth: true,
  props: {
    ...paginationProps,
    nameEquals: Property.ShortText({ displayName: 'Name Equals', description: 'Optional exact name filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; skip?: number; nameEquals?: string }
    const filter = props.nameEquals ? `name:eq:${props.nameEquals}` : undefined
    return jumpcloudRequest(context.auth, appendQuery('/v2/usergroups', listQuery({ ...props, filter })))
  },
})

const getUserGroupAction = createAction({
  name: 'get_user_group',
  displayName: 'Get User Group',
  description: 'Get a JumpCloud user group by ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return jumpcloudRequest(context.auth, `/v2/usergroups/${encodeSegment(groupId)}`)
  },
})

const listSystemGroupsAction = createAction({
  name: 'list_system_groups',
  displayName: 'List System Groups',
  description: 'List JumpCloud system groups.',
  requireAuth: true,
  props: {
    ...paginationProps,
    nameEquals: Property.ShortText({ displayName: 'Name Equals', description: 'Optional exact name filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; skip?: number; nameEquals?: string }
    const filter = props.nameEquals ? `name:eq:${props.nameEquals}` : undefined
    return jumpcloudRequest(context.auth, appendQuery('/v2/systemgroups', listQuery({ ...props, filter })))
  },
})

const getSystemGroupAction = createAction({
  name: 'get_system_group',
  displayName: 'Get System Group',
  description: 'Get a JumpCloud system group by ID.',
  requireAuth: true,
  props: {
    groupId: Property.ShortText({ displayName: 'Group ID', required: true }),
  },
  async run(context) {
    const { groupId } = context.propsValue as { groupId: string }
    return jumpcloudRequest(context.auth, `/v2/systemgroups/${encodeSegment(groupId)}`)
  },
})

const listApplicationsAction = createAction({
  name: 'list_applications',
  displayName: 'List Applications',
  description: 'List JumpCloud applications, optionally filtered by exact application name.',
  requireAuth: true,
  props: {
    ...paginationProps,
    nameEquals: Property.ShortText({ displayName: 'Name Equals', description: 'Optional exact application name filter.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { limit?: number; skip?: number; nameEquals?: string }
    const filter = props.nameEquals ? `name:$eq:${props.nameEquals}` : undefined
    return jumpcloudRequest(context.auth, appendQuery('/applications', listQuery({ ...props, filter })))
  },
})

export const jumpcloud = createPiece({
  displayName: 'JumpCloud',
  description: 'Cloud directory platform for identity, access, and device management.',
  logoUrl: 'https://jumpcloud.com/wp-content/themes/jumpcloud/assets/images/favicons/favicon-32x32-light.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your JumpCloud API key for the x-api-key header.',
    required: true,
  }),
  actions: [
    listSystemUsersAction,
    getSystemUserAction,
    listSystemsAction,
    getSystemAction,
    listUserGroupsAction,
    getUserGroupAction,
    listSystemGroupsAction,
    getSystemGroupAction,
    listApplicationsAction,
  ],
  triggers: [],
})
