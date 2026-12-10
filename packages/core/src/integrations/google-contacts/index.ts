import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://people.googleapis.com/v1'

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function contactsRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const url = path.startsWith('http') ? path : `${BASE_URL}${path}`
  const response = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Contacts API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const PERSON_FIELDS = 'names,emailAddresses,phoneNumbers,addresses,organizations,biographies,birthdays,urls,photos,memberships'

const listContactsAction = createAction({
  name: 'list_contacts',
  displayName: 'List Contacts',
  description: 'List all contacts in the authenticated user\'s account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    sortOrder: Property.StaticDropdown({
      displayName: 'Sort Order',
      required: false,
      defaultValue: 'LAST_MODIFIED_DESCENDING',
      options: { options: [
        { label: 'Last Modified (Descending)', value: 'LAST_MODIFIED_DESCENDING' },
        { label: 'Last Modified (Ascending)', value: 'LAST_MODIFIED_ASCENDING' },
        { label: 'First Name (Ascending)', value: 'FIRST_NAME_ASCENDING' },
        { label: 'Last Name (Ascending)', value: 'LAST_NAME_ASCENDING' },
      ] },
    }),
  },
  async run(context) {
    const token = getToken(context)
    const { pageSize, pageToken, sortOrder } = context.propsValue as unknown as {
      pageSize?: number; pageToken?: string; sortOrder?: string
    }
    const params = new URLSearchParams({
      personFields: PERSON_FIELDS,
      pageSize: String(pageSize ?? 100),
      sortOrder: sortOrder || 'LAST_MODIFIED_DESCENDING',
    })
    if (pageToken) params.set('pageToken', pageToken)
    return contactsRequest(token, `/people/me/connections?${params}`)
  },
})

const getContactAction = createAction({
  name: 'get_contact',
  displayName: 'Get Contact',
  description: 'Get details for a specific contact',
  requireAuth: true,
  props: {
    resourceName: Property.ShortText({ displayName: 'Resource Name', description: 'Contact resource name (e.g., people/c1234567890)', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { resourceName } = context.propsValue as unknown as { resourceName: string }
    const params = new URLSearchParams({ personFields: PERSON_FIELDS })
    return contactsRequest(token, `/${resourceName}?${params}`)
  },
})

const createContactAction = createAction({
  name: 'create_contact',
  displayName: 'Create Contact',
  description: 'Create a new contact',
  requireAuth: true,
  props: {
    givenName: Property.ShortText({ displayName: 'First Name', required: true }),
    familyName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    organization: Property.ShortText({ displayName: 'Organization', required: false }),
    jobTitle: Property.ShortText({ displayName: 'Job Title', required: false }),
    notes: Property.LongText({ displayName: 'Notes', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { givenName, familyName, email, phone, organization, jobTitle, notes } = context.propsValue as unknown as {
      givenName: string; familyName?: string; email?: string; phone?: string; organization?: string; jobTitle?: string; notes?: string
    }
    const person: Record<string, unknown> = {
      names: [{ givenName, familyName }],
    }
    if (email) person.emailAddresses = [{ value: email }]
    if (phone) person.phoneNumbers = [{ value: phone }]
    if (organization || jobTitle) person.organizations = [{ name: organization, title: jobTitle }]
    if (notes) person.biographies = [{ value: notes, contentType: 'TEXT_PLAIN' }]
    return contactsRequest(token, '/people:createContact', 'POST', person)
  },
})

const updateContactAction = createAction({
  name: 'update_contact',
  displayName: 'Update Contact',
  description: 'Update an existing contact',
  requireAuth: true,
  props: {
    resourceName: Property.ShortText({ displayName: 'Resource Name', description: 'Contact resource name (e.g., people/c1234567890)', required: true }),
    givenName: Property.ShortText({ displayName: 'First Name', required: false }),
    familyName: Property.ShortText({ displayName: 'Last Name', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    phone: Property.ShortText({ displayName: 'Phone', required: false }),
    organization: Property.ShortText({ displayName: 'Organization', required: false }),
    jobTitle: Property.ShortText({ displayName: 'Job Title', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { resourceName, givenName, familyName, email, phone, organization, jobTitle } = context.propsValue as unknown as {
      resourceName: string; givenName?: string; familyName?: string; email?: string; phone?: string; organization?: string; jobTitle?: string
    }
    // First get the current contact to get the etag
    const params = new URLSearchParams({ personFields: PERSON_FIELDS })
    const current = await contactsRequest(token, `/${resourceName}?${params}`) as { etag: string; names?: unknown[]; emailAddresses?: unknown[]; phoneNumbers?: unknown[]; organizations?: unknown[] }
    const updateFields: string[] = []
    const person: Record<string, unknown> = { etag: current.etag }
    if (givenName || familyName) {
      person.names = [{ givenName: givenName || '', familyName: familyName || '' }]
      updateFields.push('names')
    }
    if (email) {
      person.emailAddresses = [{ value: email }]
      updateFields.push('emailAddresses')
    }
    if (phone) {
      person.phoneNumbers = [{ value: phone }]
      updateFields.push('phoneNumbers')
    }
    if (organization || jobTitle) {
      person.organizations = [{ name: organization, title: jobTitle }]
      updateFields.push('organizations')
    }
    const updateParams = new URLSearchParams({
      updatePersonFields: updateFields.join(','),
      personFields: PERSON_FIELDS,
    })
    return contactsRequest(token, `/${resourceName}:updateContact?${updateParams}`, 'PATCH', person)
  },
})

const searchContactsAction = createAction({
  name: 'search_contacts',
  displayName: 'Search Contacts',
  description: 'Search for contacts by name, email, or phone',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const token = getToken(context)
    const { query, pageSize } = context.propsValue as unknown as { query: string; pageSize?: number }
    const params = new URLSearchParams({
      query,
      readMask: PERSON_FIELDS,
      pageSize: String(pageSize ?? 20),
    })
    return contactsRequest(token, `/people:searchContacts?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google People API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

const newContactTrigger = createTrigger({
  name: 'new_contact',
  displayName: 'New Contact',
  description: 'Triggers when a new contact is added',
  props: {},
  type: TriggerStrategy.POLLING,
  sampleData: { resourceName: 'people/c1234567890', names: [{ givenName: 'John', familyName: 'Doe' }] },
  async onEnable(context) {
    const token = getToken(context)
    // Get initial sync token
    const params = new URLSearchParams({
      personFields: PERSON_FIELDS,
      pageSize: '1',
      requestSyncToken: 'true',
    })
    let syncToken: string | undefined
    let pageToken: string | undefined
    // Drain pages to get syncToken
    do {
      if (pageToken) params.set('pageToken', pageToken)
      const result = await contactsRequest(token, `/people/me/connections?${params}`) as {
        nextPageToken?: string; nextSyncToken?: string
      }
      pageToken = result.nextPageToken
      if (result.nextSyncToken) syncToken = result.nextSyncToken
    } while (pageToken)
    if (syncToken) await context.store.put('syncToken', syncToken)
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(_context) {},
  async run(context) {
    const token = getToken(context)
    const syncToken = (await context.store.get('syncToken') as string) || ''

    if (syncToken) {
      try {
        const params = new URLSearchParams({
          personFields: PERSON_FIELDS,
          syncToken,
          requestSyncToken: 'true',
        })
        const result = await contactsRequest(token, `/people/me/connections?${params}`) as {
          connections?: any[]; nextSyncToken?: string
        }
        if (result.nextSyncToken) await context.store.put('syncToken', result.nextSyncToken)
        return result.connections ?? []
      } catch {
        // Sync token expired — fall back to full list
      }
    }

    // Fallback: list recent contacts
    const params = new URLSearchParams({
      personFields: PERSON_FIELDS,
      pageSize: '50',
      sortOrder: 'LAST_MODIFIED_DESCENDING',
      requestSyncToken: 'true',
    })
    const result = await contactsRequest(token, `/people/me/connections?${params}`) as {
      connections?: any[]; nextSyncToken?: string
    }
    if (result.nextSyncToken) await context.store.put('syncToken', result.nextSyncToken)
    return result.connections ?? []
  },
})

export const googleContacts = createPiece({
  displayName: 'Google Contacts',
  description: 'Manage contacts and people data with Google Contacts',
  logoUrl: 'https://weavz.io/integrations/google-contacts.svg',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: ['https://www.googleapis.com/auth/contacts'],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    listContactsAction,
    getContactAction,
    createContactAction,
    updateContactAction,
    searchContactsAction,
    customApiCallAction,
  ],
  triggers: [newContactTrigger],
})
