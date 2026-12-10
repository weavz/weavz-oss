import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type NewRelicAuth = {
  userKey: string
  region?: 'us' | 'eu'
}

type JsonObject = Record<string, unknown>

const newRelicAuth = PieceAuth.CustomAuth({
  displayName: 'User API Key',
  description: 'Use a New Relic user key for NerdGraph queries and configuration reads.',
  required: true,
  props: {
    userKey: PieceAuth.SecretText({
      displayName: 'User API Key',
      description: 'New Relic user key used with the NerdGraph API-Key header.',
      required: true,
    }),
    region: Property.StaticDropdown({
      displayName: 'Region',
      required: true,
      defaultValue: 'us',
      options: {
        options: [
          { label: 'US', value: 'us' },
          { label: 'EU', value: 'eu' },
        ],
      },
    }),
  },
})

function getAuth(auth: unknown): NewRelicAuth {
  const value = customAuthPropsWithLegacySecret<NewRelicAuth>(
    auth,
    userKey => ({ userKey, region: 'us' }),
    'New Relic authentication',
  )
  if (!value?.userKey) throw new Error('New Relic user API key is required.')
  return value
}

function endpoint(auth: NewRelicAuth): string {
  return auth.region === 'eu'
    ? 'https://api.eu.newrelic.com/graphql'
    : 'https://api.newrelic.com/graphql'
}

function asInt(value: unknown, fieldName: string): number {
  const number = Number(value)
  if (!Number.isInteger(number)) throw new Error(`${fieldName} must be an integer.`)
  return number
}

function optionalInt(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const number = Number(value)
  if (!Number.isInteger(number)) return undefined
  return number
}

async function nerdgraphRequest(auth: NewRelicAuth, query: string, variables?: JsonObject): Promise<JsonObject> {
  const response = await fetch(endpoint(auth), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'API-Key': auth.userKey,
    },
    body: JSON.stringify({ query, variables: variables ?? {} }),
  })

  const text = await response.text()
  let parsed: JsonObject = {}
  if (text) {
    try {
      parsed = JSON.parse(text) as JsonObject
    } catch {
      parsed = { body: text }
    }
  }

  if (!response.ok) {
    throw new Error(`New Relic NerdGraph error (${response.status}): ${text || response.statusText}`)
  }
  if (Array.isArray(parsed.errors) && parsed.errors.length) {
    const message = parsed.errors
      .map((error) => error && typeof error === 'object' && 'message' in error ? String((error as { message?: unknown }).message) : undefined)
      .filter(Boolean)
      .join('; ')
    throw new Error(`New Relic NerdGraph error: ${message || 'GraphQL errors returned.'}`)
  }

  return parsed
}

const listAccountsAction = createAction({
  name: 'list_accounts',
  displayName: 'List Accounts',
  description: 'List New Relic accounts available to the user key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return nerdgraphRequest(getAuth(context.auth), `
      query {
        actor {
          accounts {
            id
            name
          }
        }
      }
    `)
  },
})

const runNrqlQueryAction = createAction({
  name: 'run_nrql_query',
  displayName: 'Run NRQL Query',
  description: 'Run a bounded NRQL query for one account and return raw results.',
  requireAuth: true,
  props: {
    accountId: Property.Number({ displayName: 'Account ID', required: true }),
    query: Property.LongText({ displayName: 'NRQL Query', required: true }),
    timeout: Property.Number({ displayName: 'Timeout Seconds', description: 'Optional NerdGraph NRQL timeout.', required: false }),
  },
  async run(context) {
    const { accountId, query, timeout } = context.propsValue as { accountId: number; query: string; timeout?: number }
    const timeoutValue = optionalInt(timeout)
    const nrqlArgs = timeoutValue ? 'query: $query, timeout: $timeout' : 'query: $query'
    const variables = timeoutValue ? '$accountId: Int!, $query: String!, $timeout: Int' : '$accountId: Int!, $query: String!'
    return nerdgraphRequest(getAuth(context.auth), `
      query(${variables}) {
        actor {
          account(id: $accountId) {
            nrql(${nrqlArgs}) {
              results
            }
          }
        }
      }
    `, {
      accountId: asInt(accountId, 'Account ID'),
      query,
      ...(timeoutValue ? { timeout: timeoutValue } : {}),
    })
  },
})

const searchEntitiesAction = createAction({
  name: 'search_entities',
  displayName: 'Search Entities',
  description: 'Search New Relic entities by NerdGraph entity search query.',
  requireAuth: true,
  props: {
    query: Property.ShortText({
      displayName: 'Entity Search Query',
      description: "For example: name LIKE 'api' AND domainType IN ('APM-APPLICATION')",
      required: true,
    }),
  },
  async run(context) {
    const { query } = context.propsValue as { query: string }
    return nerdgraphRequest(getAuth(context.auth), `
      query($query: String!) {
        actor {
          entitySearch(query: $query) {
            count
            query
            results {
              entities {
                name
                entityType
                guid
                reporting
                ... on AlertableEntityOutline {
                  alertSeverity
                }
              }
            }
          }
        }
      }
    `, { query })
  },
})

const getEntityAction = createAction({
  name: 'get_entity',
  displayName: 'Get Entity',
  description: 'Get a New Relic entity by GUID.',
  requireAuth: true,
  props: {
    guid: Property.ShortText({ displayName: 'Entity GUID', required: true }),
  },
  async run(context) {
    const { guid } = context.propsValue as { guid: string }
    return nerdgraphRequest(getAuth(context.auth), `
      query($guid: EntityGuid!) {
        actor {
          entity(guid: $guid) {
            name
            entityType
            guid
            reporting
            ... on AlertableEntityOutline {
              alertSeverity
            }
          }
        }
      }
    `, { guid })
  },
})

const listAlertIssuesAction = createAction({
  name: 'list_alert_issues',
  displayName: 'List Alert Issues',
  description: 'List New Relic alert issues for an account. Without filters, New Relic returns the default recent issue window.',
  requireAuth: true,
  props: {
    accountId: Property.Number({ displayName: 'Account ID', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'nextCursor from a previous response.', required: false }),
  },
  async run(context) {
    const { accountId, cursor } = context.propsValue as { accountId: number; cursor?: string }
    return nerdgraphRequest(getAuth(context.auth), `
      query($accountId: Int!, $cursor: String) {
        actor {
          account(id: $accountId) {
            aiIssues {
              issues(cursor: $cursor) {
                issues {
                  issueId
                  priority
                  state
                  title
                  createdAt
                  updatedAt
                  totalIncidents
                }
                nextCursor
              }
            }
          }
        }
      }
    `, { accountId: asInt(accountId, 'Account ID'), cursor: cursor || '' })
  },
})

const getAlertIssueAction = createAction({
  name: 'get_alert_issue',
  displayName: 'Get Alert Issue',
  description: 'Get one New Relic alert issue by issue ID.',
  requireAuth: true,
  props: {
    accountId: Property.Number({ displayName: 'Account ID', required: true }),
    issueId: Property.ShortText({ displayName: 'Issue ID', required: true }),
  },
  async run(context) {
    const { accountId, issueId } = context.propsValue as { accountId: number; issueId: string }
    return nerdgraphRequest(getAuth(context.auth), `
      query($accountId: Int!, $issueIds: [ID!]) {
        actor {
          account(id: $accountId) {
            aiIssues {
              issues(filter: {ids: $issueIds}) {
                issues {
                  issueId
                  priority
                  state
                  title
                  createdAt
                  updatedAt
                  totalIncidents
                  incidentIds
                  entityNames
                  entityGuids
                }
              }
            }
          }
        }
      }
    `, { accountId: asInt(accountId, 'Account ID'), issueIds: [issueId] })
  },
})

const listAlertPoliciesAction = createAction({
  name: 'list_alert_policies',
  displayName: 'List Alert Policies',
  description: 'List New Relic alert policies with cursor pagination.',
  requireAuth: true,
  props: {
    accountId: Property.Number({ displayName: 'Account ID', required: true }),
    cursor: Property.ShortText({ displayName: 'Cursor', description: 'nextCursor from a previous response.', required: false }),
  },
  async run(context) {
    const { accountId, cursor } = context.propsValue as { accountId: number; cursor?: string }
    return nerdgraphRequest(getAuth(context.auth), `
      query($accountId: Int!, $cursor: String) {
        actor {
          account(id: $accountId) {
            alerts {
              policiesSearch(cursor: $cursor) {
                nextCursor
                totalCount
                policies {
                  id
                  name
                  incidentPreference
                }
              }
            }
          }
        }
      }
    `, { accountId: asInt(accountId, 'Account ID'), cursor: cursor || null })
  },
})

const newOrUpdatedAlertIssueTrigger = createTrigger({
  name: 'new_or_updated_alert_issue',
  displayName: 'New or Updated Alert Issue',
  description: 'Poll New Relic alert issues and emit issues updated since the previous poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    accountId: Property.Number({ displayName: 'Account ID', required: true }),
  },
  sampleData: {
    issueId: '123456',
    priority: 'CRITICAL',
    state: 'ACTIVATED',
    title: 'High error rate',
    updatedAt: 1782043200000,
    _dedupe_key: '123456:1782043200000',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', Date.now())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const { accountId } = context.propsValue as { accountId: number }
    const lastPoll = Number((await context.store.get('lastPoll')) ?? 0)
    const now = Date.now()
    const result = await nerdgraphRequest(getAuth(context.auth), `
      query($accountId: Int!) {
        actor {
          account(id: $accountId) {
            aiIssues {
              issues {
                issues {
                  issueId
                  priority
                  state
                  title
                  createdAt
                  updatedAt
                  totalIncidents
                  incidentIds
                  entityNames
                  entityGuids
                }
              }
            }
          }
        }
      }
    `, { accountId: asInt(accountId, 'Account ID') })
    await context.store.put('lastPoll', now)
    const actor = result.data && typeof result.data === 'object' ? (result.data as JsonObject).actor as JsonObject | undefined : undefined
    const account = actor?.account && typeof actor.account === 'object' ? actor.account as JsonObject : undefined
    const aiIssues = account?.aiIssues && typeof account.aiIssues === 'object' ? account.aiIssues as JsonObject : undefined
    const issuesConnection = aiIssues?.issues && typeof aiIssues.issues === 'object' ? aiIssues.issues as JsonObject : undefined
    const issues = Array.isArray(issuesConnection?.issues) ? issuesConnection.issues as JsonObject[] : []
    return issues
      .filter((issue) => Number(issue.updatedAt ?? issue.createdAt ?? 0) > lastPoll)
      .map((issue) => ({ ...issue, _dedupe_key: `${issue.issueId ?? 'issue'}:${issue.updatedAt ?? issue.createdAt ?? now}` }))
  },
})

export const newRelic = createPiece({
  displayName: 'New Relic',
  description: 'Observability platform for telemetry, entities, NRQL, and alert issues',
  logoUrl: 'https://weavz.io/integrations/new-relic.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: newRelicAuth,
  actions: [
    listAccountsAction,
    runNrqlQueryAction,
    searchEntitiesAction,
    getEntityAction,
    listAlertIssuesAction,
    getAlertIssueAction,
    listAlertPoliciesAction,
  ],
  triggers: [newOrUpdatedAlertIssueTrigger],
})
