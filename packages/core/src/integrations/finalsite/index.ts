import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceOrigin } from '../url-safety'

type JsonObject = Record<string, unknown>

type FinalsiteAuth = {
  siteUrl: string
  apiToken: string
}

function finalsiteAuth(authInput: unknown): { origin: string; apiToken: string } {
  const auth = customAuthProps<FinalsiteAuth>(authInput, 'Finalsite authentication')
  return {
    origin: normalizePublicHttpsServiceOrigin(auth.siteUrl, 'Finalsite site URL'),
    apiToken: auth.apiToken.trim(),
  }
}

function appendQuery(url: URL, query: JsonObject = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
}

async function finalsiteRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; form?: JsonObject } = {}) {
  const auth = finalsiteAuth(authInput)
  if (!auth.apiToken) throw new Error('Finalsite API token is required.')
  const url = new URL(path, auth.origin)
  appendQuery(url, options.query)
  const method = options.method ?? 'GET'
  const form = new URLSearchParams()
  for (const [key, value] of Object.entries(options.form ?? {})) {
    if (value !== undefined && value !== null && value !== '') form.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method,
    headers: {
      Authorization: `Basic ${btoa(`apitoken:${auth.apiToken}`)}`,
      ...(method !== 'GET' && form.toString() ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    ...(method !== 'GET' && form.toString() ? { body: form.toString() } : {}),
  })
  const body = await response.text()
  if (!response.ok) throw new Error(`Finalsite API error (${response.status}): ${body || response.statusText}`)
  return { body }
}

function requireDeleteConfirmation(value: unknown, objectName: string): void {
  if (value !== 'DELETE') throw new Error(`Type DELETE to delete ${objectName}.`)
}

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'List Finalsite calendar and athletic events with date or modified-date filters.',
  requireAuth: true,
  props: {
    calendarIdList: Property.ShortText({ displayName: 'Calendar ID List', required: false }),
    athleticTeamIdList: Property.ShortText({ displayName: 'Athletic Team ID List', required: false }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    modifiedDate: Property.ShortText({ displayName: 'Modified Date', description: 'YYYY-MM-DD.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { calendarIdList?: string; athleticTeamIdList?: string; startDate?: string; endDate?: string; modifiedDate?: string }
    return finalsiteRequest(context.auth, '/api/events/events.cfm', {
      query: {
        CalendarIDList: props.calendarIdList,
        AthleticTeamIDList: props.athleticTeamIdList,
        StartDate: props.startDate,
        EndDate: props.endDate,
        ModifiedDate: props.modifiedDate,
      },
    })
  },
})

const listGroupsAction = createAction({
  name: 'list_groups',
  displayName: 'List Groups',
  description: 'List Finalsite groups by import IDs, school year, role, or archive status.',
  requireAuth: true,
  props: {
    importIdList: Property.ShortText({ displayName: 'Import ID List', required: false }),
    schoolYear: Property.ShortText({ displayName: 'School Year', required: false }),
    isRole: Property.Checkbox({ displayName: 'Roles Only', required: false }),
    isArchived: Property.Checkbox({ displayName: 'Archived Only', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { importIdList?: string; schoolYear?: string; isRole?: boolean; isArchived?: boolean }
    return finalsiteRequest(context.auth, '/api/groups/groups.cfm', {
      query: { ImportIDList: props.importIdList, SchoolYear: props.schoolYear, IsRole: props.isRole, IsArchived: props.isArchived },
    })
  },
})

const postGroupsAction = createAction({
  name: 'post_groups',
  displayName: 'Post Groups',
  description: 'Add or update Finalsite groups by XML payload.',
  requireAuth: true,
  props: {
    groupsXml: Property.LongText({ displayName: 'Groups XML', required: true }),
  },
  async run(context) {
    const { groupsXml } = context.propsValue as { groupsXml: string }
    return finalsiteRequest(context.auth, '/api/groups/groups.cfm', { method: 'POST', form: { Groups: groupsXml } })
  },
})

const deleteGroupsAction = createAction({
  name: 'delete_groups',
  displayName: 'Delete Groups',
  description: 'Delete Finalsite groups by ImportID list.',
  requireAuth: true,
  props: {
    importIdList: Property.ShortText({ displayName: 'Import ID List', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE to delete groups.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { importIdList: string; confirmation: string }
    requireDeleteConfirmation(props.confirmation, 'these Finalsite groups')
    return finalsiteRequest(context.auth, '/api/groups/groups.cfm', { method: 'DELETE', query: { ImportIDList: props.importIdList } })
  },
})

const listMembershipsAction = createAction({
  name: 'list_memberships',
  displayName: 'List Memberships',
  description: 'List Finalsite group memberships with group, person, school-year, and role filters.',
  requireAuth: true,
  props: {
    importIdList: Property.ShortText({ displayName: 'Constituent Import ID List', required: false }),
    groupImportIdList: Property.ShortText({ displayName: 'Group Import ID List', required: false }),
    groupNameList: Property.ShortText({ displayName: 'Group Name List', required: false }),
    schoolYear: Property.ShortText({ displayName: 'School Year', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { importIdList?: string; groupImportIdList?: string; groupNameList?: string; schoolYear?: string }
    return finalsiteRequest(context.auth, '/api/groups/memberships.cfm', {
      query: {
        ImportIDList: props.importIdList,
        ImportIDList_Group: props.groupImportIdList,
        GroupNameList: props.groupNameList,
        SchoolYear: props.schoolYear,
      },
    })
  },
})

const postMembershipsAction = createAction({
  name: 'post_memberships',
  displayName: 'Post Memberships',
  description: 'Add or update Finalsite group memberships by XML payload.',
  requireAuth: true,
  props: {
    membershipsXml: Property.LongText({ displayName: 'Memberships XML', required: true }),
    serviceId: Property.Number({ displayName: 'Service ID', required: true }),
    feedId: Property.Number({ displayName: 'Feed ID', required: true }),
    refreshMemberCache: Property.Checkbox({ displayName: 'Refresh Member Cache', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as { membershipsXml: string; serviceId: number; feedId: number; refreshMemberCache?: boolean }
    return finalsiteRequest(context.auth, '/api/groups/memberships.cfm', {
      method: 'POST',
      form: { Memberships: props.membershipsXml, serviceId: props.serviceId, feedId: props.feedId, RefreshMemberCache: props.refreshMemberCache },
    })
  },
})

const listHouseholdsAction = createAction({
  name: 'list_households',
  displayName: 'List Households',
  description: 'List Finalsite households with optional ImportID and modified-date filters.',
  requireAuth: true,
  props: {
    importIdList: Property.ShortText({ displayName: 'Constituent Import ID List', required: false }),
    householdImportIdList: Property.ShortText({ displayName: 'Household Import ID List', required: false }),
    modifiedDate: Property.ShortText({ displayName: 'Modified Date', description: 'YYYY-MM-DD.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { importIdList?: string; householdImportIdList?: string; modifiedDate?: string }
    return finalsiteRequest(context.auth, '/api/constituents/households.cfm', {
      query: { ImportIDList: props.importIdList, ImportIDList_Household: props.householdImportIdList, ModifiedDate: props.modifiedDate },
    })
  },
})

const postHouseholdsAction = createAction({
  name: 'post_households',
  displayName: 'Post Households',
  description: 'Add or update Finalsite households by XML payload.',
  requireAuth: true,
  props: { householdsXml: Property.LongText({ displayName: 'Households XML', required: true }) },
  async run(context) {
    const { householdsXml } = context.propsValue as { householdsXml: string }
    return finalsiteRequest(context.auth, '/api/constituents/households.cfm', { method: 'POST', form: { Households: householdsXml } })
  },
})

const listRelationshipsAction = createAction({
  name: 'list_relationships',
  displayName: 'List Relationships',
  description: 'List Finalsite constituent relationships.',
  requireAuth: true,
  props: {
    importIdList: Property.ShortText({ displayName: 'Import ID List', required: false }),
    importIdXml: Property.Checkbox({ displayName: 'Include Import ID XML', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { importIdList?: string; importIdXml?: boolean }
    return finalsiteRequest(context.auth, '/api/constituents/relationships.cfm', { query: { ImportIDList: props.importIdList, ImportIDXML: props.importIdXml } })
  },
})

const updatePasswordAction = createAction({
  name: 'update_constituent_password',
  displayName: 'Update Constituent Password',
  description: 'Update a constituent Finalsite password by username or ImportID.',
  requireAuth: true,
  props: {
    constituentUserName: Property.ShortText({ displayName: 'Constituent User Name', required: false }),
    importId: Property.ShortText({ displayName: 'Import ID', required: false }),
    newPassword: Property.ShortText({ displayName: 'New Password', required: true }),
  },
  async run(context) {
    const props = context.propsValue as { constituentUserName?: string; importId?: string; newPassword: string }
    return finalsiteRequest(context.auth, '/api/authentication/accounts.cfm', {
      method: 'POST',
      form: { ConstituentUserName: props.constituentUserName, ImportID: props.importId, NewPassword: props.newPassword },
    })
  },
})

const eventChangedTrigger = createTrigger({
  name: 'event_changed',
  displayName: 'Event Changed',
  description: 'Polling trigger for Finalsite events changed on or after a date.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    modifiedDate: Property.ShortText({ displayName: 'Modified Date', description: 'YYYY-MM-DD.', required: true }),
  },
  sampleData: { body: '<CalendarEvents />' },
  async onEnable(context) {
    const { modifiedDate } = context.propsValue as { modifiedDate: string }
    const result = await finalsiteRequest(context.auth, '/api/events/events.cfm', { query: { ModifiedDate: modifiedDate } })
    await context.store.put('finalsite_event_body', result.body)
  },
  async onDisable(context) {
    await context.store.delete('finalsite_event_body')
  },
  async run(context) {
    const { modifiedDate } = context.propsValue as { modifiedDate: string }
    const result = await finalsiteRequest(context.auth, '/api/events/events.cfm', { query: { ModifiedDate: modifiedDate } })
    const previous = await context.store.get<string>('finalsite_event_body')
    if (previous === result.body) return []
    await context.store.put('finalsite_event_body', result.body)
    return [result]
  },
})

export const finalsite = createPiece({
  displayName: 'Finalsite',
  description: 'Finalsite school website data APIs for events, groups, memberships, households, relationships, and accounts.',
  logoUrl: 'https://weavz.io/integrations/finalsite.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Finalsite API Token',
    required: true,
    props: {
      siteUrl: Property.ShortText({ displayName: 'Site URL', description: 'Public Finalsite school site origin, for example https://www.example.edu.', required: true }),
      apiToken: PieceAuth.SecretText({ displayName: 'API Token', required: true }),
    },
  }),
  actions: [
    listEventsAction,
    listGroupsAction,
    postGroupsAction,
    deleteGroupsAction,
    listMembershipsAction,
    postMembershipsAction,
    listHouseholdsAction,
    postHouseholdsAction,
    listRelationshipsAction,
    updatePasswordAction,
  ],
  triggers: [eventChangedTrigger],
})
