import {
  pgTable,
  pgEnum,
  uuid,
  text,
  jsonb,
  timestamp,
  boolean,
  integer,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'

// ============================================================================
// ENUMS
// ============================================================================

export const connectionTypeEnum = pgEnum('connection_type', [
  'OAUTH2',
  'CLOUD_OAUTH2',
  'PLATFORM_OAUTH2',
  'SECRET_TEXT',
  'BASIC_AUTH',
  'CUSTOM_AUTH',
])

export const connectionStatusEnum = pgEnum('connection_status', [
  'ACTIVE',
  'ERROR',
  'EXPIRED',
])

export const connectionScopeEnum = pgEnum('connection_scope', [
  'ORGANIZATION',
  'WORKSPACE',
  'USER',
])

export const triggerTypeEnum = pgEnum('trigger_type', [
  'WEBHOOK',
  'POLLING',
  'APP_WEBHOOK',
  'SCHEDULE',
])

export const connectionStrategyEnum = pgEnum('connection_strategy', [
  'fixed',
  'per_user',
  'per_user_with_fallback',
])

export const workspaceMemberRoleEnum = pgEnum('workspace_member_role', [
  'admin',
  'member',
])

export const mcpServerModeEnum = pgEnum('mcp_server_mode', ['TOOLS', 'CODE'])

export const mcpServerAuthModeEnum = pgEnum('mcp_server_auth_mode', [
  'oauth',
  'bearer',
  'oauth_and_bearer',
])

export const mcpServerEndUserAccessEnum = pgEnum('mcp_server_end_user_access', [
  'restricted',
  'open',
])

export const toolTypeEnum = pgEnum('tool_type', [
  'ACTION',
  'TRIGGER',
])

export const approvalRequestStatusEnum = pgEnum('approval_request_status', [
  'pending',
  'approved',
  'rejected',
  'expired',
  'canceled',
  'consumed',
])

export const approvalDecisionEnum = pgEnum('approval_decision', [
  'approved',
  'rejected',
  'canceled',
  'expired',
])

export const approvalSourceEnum = pgEnum('approval_source', [
  'rest',
  'sdk',
  'mcp_tools',
  'mcp_code',
  'playground',
  'trigger',
])

export const approvalPolicyDecisionEnum = pgEnum('approval_policy_decision', [
  'require_approval',
  'notify_only',
  'block',
  'auto_approve',
])

export const approvalRiskModeEnum = pgEnum('approval_risk_mode', [
  'always',
  'rules',
  'model_assisted',
])

// ============================================================================
// AUTH (BetterAuth core tables)
// ============================================================================

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  stripeCustomerId: text('stripe_customer_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  activeOrganizationId: text('active_organization_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const accounts = pgTable('accounts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
  scope: text('scope'),
  idToken: text('id_token'),
  password: text('password'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const verifications = pgTable('verifications', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// ============================================================================
// LAUNCH WAITLIST
// ============================================================================

export const waitlistEntries = pgTable(
  'waitlist_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull(),
    name: text('name'),
    company: text('company'),
    useCase: text('use_case'),
    status: text('status').notNull().default('pending'),
    source: text('source'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at'),
    inviteSentAt: timestamp('invite_sent_at'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('waitlist_entries_email_idx').on(table.email),
    index('waitlist_entries_status_created_idx').on(table.status, table.createdAt.desc()),
  ]
)

// ============================================================================
// ORGANIZATIONS (BetterAuth organization plugin — defined for FK references)
// ============================================================================

export const organizations = pgTable('organizations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').unique(),
  logo: text('logo'),
  metadata: text('metadata'),
  stripeCustomerId: text('stripe_customer_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at'),
})

// ============================================================================
// MEMBERS (BetterAuth organization plugin — defined for FK references)
// ============================================================================

export const members = pgTable(
  'members',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('members_org_user_idx').on(table.organizationId, table.userId),
  ]
)

// ============================================================================
// INVITATIONS (BetterAuth organization plugin)
// ============================================================================

export const invitations = pgTable('invitations', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  inviterId: text('inviter_id').references(() => users.id),
  organizationId: text('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  status: text('status').notNull().default('pending'),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// ============================================================================
// WORKSPACES
// ============================================================================

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    suspended: boolean('suspended').default(false).notNull(),
    suspendedAt: timestamp('suspended_at'),
    suspendReason: text('suspend_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('workspaces_org_slug_idx').on(table.orgId, table.slug),
    index('workspaces_suspended_idx').on(table.suspended, table.orgId),
    index('workspaces_org_created_idx').on(table.orgId, table.createdAt.desc()),
  ]
)

// ============================================================================
// WORKSPACE MEMBERS
// ============================================================================

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    memberId: text('member_id').notNull().references(() => members.id, { onDelete: 'cascade' }),
    role: workspaceMemberRoleEnum('role').notNull().default('member'),
  },
  (table) => [
    uniqueIndex('workspace_members_workspace_member_idx').on(table.workspaceId, table.memberId),
  ]
)

// ============================================================================
// OAUTH APPS
// ============================================================================

export const oauthApps = pgTable(
  'oauth_apps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id'),
    integrationName: text('integration_name').notNull(),
    displayName: text('display_name'),
    clientId: text('client_id').notNull(),
    clientSecret: jsonb('client_secret').notNull(),
    authUrl: text('auth_url'),
    tokenUrl: text('token_url'),
    scope: text('scope'),
    extraParams: jsonb('extra_params'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('oauth_apps_org_integration_idx').on(table.orgId, table.integrationName),
    uniqueIndex('oauth_apps_org_integration_client_idx').on(table.orgId, table.integrationName, table.clientId),
    uniqueIndex('oauth_apps_platform_integration_client_idx')
      .on(table.integrationName, table.clientId)
      .where(sql`${table.orgId} is null`),
    index('oauth_apps_integration_name_idx').on(table.integrationName),
  ]
)

// ============================================================================
// END USERS
// ============================================================================

export const endUsers = pgTable(
  'end_users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    externalId: text('external_id'),
    authUserId: text('auth_user_id').references(() => users.id),
    displayName: text('display_name'),
    email: text('email'),
    metadata: jsonb('metadata'),
    connectTokenHash: text('connect_token_hash'),
    connectTokenConfig: jsonb('connect_token_config'),
    connectTokenExpiresAt: timestamp('connect_token_expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('end_users_org_workspace_external_idx').on(table.orgId, table.workspaceId, table.externalId),
    uniqueIndex('end_users_org_workspace_auth_user_idx').on(table.orgId, table.workspaceId, table.authUserId),
    index('end_users_org_idx').on(table.orgId),
    index('end_users_workspace_idx').on(table.workspaceId),
  ]
)

// ============================================================================
// CONNECTIONS
// ============================================================================

export const connections = pgTable(
  'connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'set null' }),
    scope: connectionScopeEnum('scope').notNull().default('ORGANIZATION'),
    externalId: text('external_id').notNull(),
    displayName: text('display_name').notNull(),
    integrationName: text('integration_name').notNull(),
    integrationVersion: text('integration_version'),
    authMethodKey: text('auth_method_key'),
    type: connectionTypeEnum('type').notNull(),
    status: connectionStatusEnum('status').notNull().default('ACTIVE'),
    value: jsonb('value').notNull(),
    oauthAppId: uuid('oauth_app_id').references(() => oauthApps.id, { onDelete: 'set null' }),
    metadata: jsonb('metadata'),
    suspended: boolean('suspended').default(false).notNull(),
    suspendedAt: timestamp('suspended_at'),
    suspendReason: text('suspend_reason'),
    lastUsedAt: timestamp('last_used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('connections_org_id_idx').on(table.orgId),
    uniqueIndex('connections_org_integration_external_auth_idx').on(
      table.orgId,
      table.integrationName,
      table.externalId,
      sql`coalesce(${table.authMethodKey}, '')`,
    ),
    index('connections_integration_name_idx').on(table.integrationName),
    index('connections_status_idx').on(table.status),
    index('connections_suspended_idx').on(table.suspended, table.orgId),
    index('connections_org_created_idx').on(table.orgId, table.createdAt.desc()),
    index('connections_org_last_used_idx').on(table.orgId, table.lastUsedAt),
  ]
)

// ============================================================================
// WORKSPACE INTEGRATIONS
// ============================================================================

export const workspaceIntegrations = pgTable(
  'workspace_integrations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    integrationName: text('integration_name').notNull(),
    alias: text('alias').notNull(),
    authMethodKey: text('auth_method_key'),
    oauthAppMode: text('oauth_app_mode'),
    oauthAppId: uuid('oauth_app_id').references(() => oauthApps.id, { onDelete: 'set null' }),
    connectionStrategy: connectionStrategyEnum('connection_strategy').notNull().default('fixed'),
    connectionId: uuid('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    displayName: text('display_name'),
    enabledActions: jsonb('enabled_actions'),
    settings: jsonb('settings').notNull().default({}),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('workspace_integrations_workspace_alias_idx').on(table.workspaceId, table.alias),
    index('workspace_integrations_workspace_idx').on(table.workspaceId),
    index('workspace_integrations_connection_idx').on(table.connectionId),
    index('workspace_integrations_oauth_app_idx').on(table.oauthAppId),
    check('workspace_integrations_oauth_app_mode_check', sql`${table.oauthAppMode} is null or ${table.oauthAppMode} in ('weavz_managed', 'custom')`),
  ]
)

// ============================================================================
// TRIGGER SOURCES
// ============================================================================

export const triggerSources = pgTable(
  'trigger_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    triggerType: triggerTypeEnum('trigger_type').notNull(),
    integrationName: text('integration_name').notNull(),
    triggerName: text('trigger_name').notNull(),
    webhookPath: text('webhook_path'),
    schedule: jsonb('schedule'),
    schedulerJobId: text('scheduler_job_id'),
    renewalCron: text('renewal_cron'),
    renewalJobId: text('renewal_job_id'),
    pollingIntervalMinutes: integer('polling_interval_minutes'),
    lastPolledAt: timestamp('last_polled_at'),
    simulate: boolean('simulate').notNull().default(false),
    callbackUrl: text('callback_url'),
    callbackHeaders: jsonb('callback_headers'),
    callbackMetadata: jsonb('callback_metadata'),
    connectionResolve: jsonb('connection_resolve'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('trigger_sources_org_id_idx').on(table.orgId),
    uniqueIndex('trigger_sources_webhook_path_idx').on(table.webhookPath),
  ]
)

// ============================================================================
// APP WEBHOOK SECRETS
// ============================================================================

export const appWebhookSecrets = pgTable(
  'app_webhook_secrets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    integrationName: text('integration_name').notNull(),
    secret: jsonb('secret').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('app_webhook_secrets_org_integration_idx').on(table.orgId, table.integrationName),
  ]
)

// ============================================================================
// APP EVENT ROUTES
// ============================================================================

export const appEventRoutes = pgTable(
  'app_event_routes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    triggerSourceId: uuid('trigger_source_id')
      .notNull()
      .references(() => triggerSources.id, { onDelete: 'cascade' }),
    appName: text('app_name').notNull(),
    event: text('event').notNull(),
    identifierValue: text('identifier_value').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('app_event_routes_trigger_event_identifier_idx').on(table.triggerSourceId, table.appName, table.event, table.identifierValue),
    index('app_event_routes_lookup_idx').on(table.appName, table.event, table.identifierValue),
    index('app_event_routes_org_idx').on(table.orgId),
    index('app_event_routes_trigger_source_idx').on(table.triggerSourceId),
  ]
)

// ============================================================================
// TRIGGER EVENTS — sample data
// ============================================================================

export const triggerEvents = pgTable(
  'trigger_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    triggerSourceId: uuid('trigger_source_id')
      .references(() => triggerSources.id, { onDelete: 'cascade' }),
    sourceName: text('source_name').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('trigger_events_trigger_source_idx').on(table.triggerSourceId),
    index('trigger_events_created_at_idx').on(table.createdAt),
  ]
)

// ============================================================================
// STORE ENTRIES — key-value state for triggers
// ============================================================================

export const storeEntries = pgTable(
  'store_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    contextId: text('context_id').notNull(),
    key: text('key').notNull(),
    value: jsonb('value'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('store_entries_org_context_key_idx').on(table.orgId, table.contextId, table.key),
  ]
)

// ============================================================================
// MCP SERVERS
// ============================================================================

export type McpServerSettings = {
  codeMode?: {
    approvalWaitSeconds?: number
  }
  mcpApp?: {
    enabled?: boolean
  }
  connector?: {
    enabled?: boolean
    provider?: string
  }
}

export const mcpServers = pgTable(
  'mcp_servers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    isCanonical: boolean('is_canonical').notNull().default(false),
    legacySetupAvailable: boolean('legacy_setup_available').notNull().default(false),
    allowWorkspaceMembers: boolean('allow_workspace_members').notNull().default(false),
    name: text('name').notNull(),
    description: text('description'),
    authMode: mcpServerAuthModeEnum('auth_mode').notNull().default('oauth'),
    endUserAccess: mcpServerEndUserAccessEnum('end_user_access').notNull().default('restricted'),
    bearerTokenHash: text('bearer_token_hash'),
    mode: mcpServerModeEnum('mode').notNull().default('TOOLS'),
    settings: jsonb('settings').$type<McpServerSettings>().notNull().default({}),
    createdBy: text('created_by').notNull(),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'cascade' }),
    suspended: boolean('suspended').default(false).notNull(),
    suspendedAt: timestamp('suspended_at'),
    suspendReason: text('suspend_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('mcp_servers_org_idx').on(table.orgId),
    uniqueIndex('mcp_servers_canonical_workspace_idx').on(table.workspaceId).where(sql`${table.isCanonical} = true`),
    index('mcp_servers_bearer_token_hash_idx').on(table.bearerTokenHash),
    index('mcp_servers_suspended_idx').on(table.suspended, table.orgId),
    index('mcp_servers_org_created_idx').on(table.orgId, table.createdAt.desc()),
  ]
)

// ============================================================================
// MCP OAUTH TOKENS
// ============================================================================

export const mcpOAuthTokens = pgTable(
  'mcp_oauth_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    mcpServerId: uuid('mcp_server_id')
      .notNull()
      .references(() => mcpServers.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id')
      .notNull()
      .references(() => endUsers.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    scopes: jsonb('scopes'),
    issuedBy: text('issued_by'),
    lastUsedAt: timestamp('last_used_at'),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('mcp_oauth_tokens_hash_idx').on(table.tokenHash),
    index('mcp_oauth_tokens_server_idx').on(table.mcpServerId),
    index('mcp_oauth_tokens_end_user_idx').on(table.endUserId),
    index('mcp_oauth_tokens_expires_idx').on(table.expiresAt),
  ]
)

export const mcpOAuthClients = pgTable(
  'mcp_oauth_clients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: text('client_id').notNull(),
    clientName: text('client_name').notNull(),
    redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
    grantTypes: jsonb('grant_types').$type<string[]>().notNull(),
    responseTypes: jsonb('response_types').$type<string[]>().notNull(),
    scopes: jsonb('scopes').$type<string[]>().notNull(),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method').notNull().default('none'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('mcp_oauth_clients_client_id_idx').on(table.clientId),
    index('mcp_oauth_clients_created_idx').on(table.createdAt),
  ]
)

export const mcpOAuthAuthorizationCodes = pgTable(
  'mcp_oauth_authorization_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    mcpServerId: uuid('mcp_server_id')
      .notNull()
      .references(() => mcpServers.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id')
      .notNull()
      .references(() => endUsers.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    clientId: text('client_id').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    resource: text('resource').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    codeChallengeMethod: text('code_challenge_method').notNull().default('S256'),
    scopes: jsonb('scopes'),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('mcp_oauth_codes_hash_idx').on(table.codeHash),
    index('mcp_oauth_codes_server_idx').on(table.mcpServerId),
    index('mcp_oauth_codes_expires_idx').on(table.expiresAt),
  ]
)

export const mcpOAuthDeviceCodes = pgTable(
  'mcp_oauth_device_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceCodeHash: text('device_code_hash').notNull(),
    userCodeHash: text('user_code_hash').notNull(),
    clientId: text('client_id').notNull(),
    resource: text('resource').notNull(),
    scopes: jsonb('scopes'),
    provider: text('provider').notNull().default('custom'),
    intervalSeconds: integer('interval_seconds').notNull().default(5),
    lastPolledAt: timestamp('last_polled_at'),
    pollCount: integer('poll_count').notNull().default(0),
    status: text('status').notNull().default('pending'),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    mcpServerId: uuid('mcp_server_id').references(() => mcpServers.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'cascade' }),
    authUserId: text('auth_user_id').references(() => users.id, { onDelete: 'cascade' }),
    approvedAt: timestamp('approved_at'),
    consumedAt: timestamp('consumed_at'),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('mcp_oauth_device_codes_device_hash_idx').on(table.deviceCodeHash),
    uniqueIndex('mcp_oauth_device_codes_user_hash_idx').on(table.userCodeHash),
    index('mcp_oauth_device_codes_status_expires_idx').on(table.status, table.expiresAt),
    index('mcp_oauth_device_codes_server_idx').on(table.mcpServerId),
    index('mcp_oauth_device_codes_workspace_idx').on(table.workspaceId),
    check(
      'mcp_oauth_device_codes_status_check',
      sql`${table.status} in ('pending', 'approved', 'denied')`
    ),
  ]
)

// ============================================================================
// MCP CONNECTOR PROFILES
// ============================================================================

export const mcpConnectorProfiles = pgTable(
  'mcp_connector_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    authUserId: text('auth_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id').notNull().references(() => endUsers.id, { onDelete: 'cascade' }),
    mcpServerId: uuid('mcp_server_id').notNull().references(() => mcpServers.id, { onDelete: 'cascade' }),
    resource: text('resource').notNull(),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('mcp_connector_profiles_provider_user_resource_workspace_idx').on(table.provider, table.authUserId, table.resource, table.workspaceId),
    index('mcp_connector_profiles_auth_user_idx').on(table.authUserId),
    index('mcp_connector_profiles_server_idx').on(table.mcpServerId),
    index('mcp_connector_profiles_workspace_idx').on(table.workspaceId),
  ]
)

// ============================================================================
// MCP SERVER TOOLS
// ============================================================================

export const mcpServerTools = pgTable(
  'mcp_server_tools',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mcpServerId: uuid('mcp_server_id')
      .notNull()
      .references(() => mcpServers.id, { onDelete: 'cascade' }),
    integrationName: text('integration_name').notNull(),
    integrationAlias: text('integration_alias').notNull(),
    actionName: text('action_name').notNull(),
    toolType: toolTypeEnum('tool_type').notNull().default('ACTION'),
    connectionId: uuid('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    sourceWorkspaceIntegrationId: uuid('source_workspace_integration_id')
      .references(() => workspaceIntegrations.id, { onDelete: 'cascade' }),
    displayName: text('display_name'),
    description: text('description'),
    inputDefaults: jsonb('input_defaults'),
    partialIds: jsonb('partial_ids'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('mcp_server_tools_server_alias_action_idx').on(
      table.mcpServerId, table.integrationAlias, table.actionName
    ),
    index('mcp_server_tools_server_idx').on(table.mcpServerId),
    index('mcp_server_tools_source_wi_idx').on(table.sourceWorkspaceIntegrationId),
  ]
)

// ============================================================================
// SANDBOX INSTANCES
// ============================================================================

export const sandboxInstances = pgTable(
  'sandbox_instances',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    workspaceId: uuid('workspace_id'),
    endUserId: uuid('end_user_id'),
    sandboxId: text('sandbox_id').notNull(),
    runtime: text('runtime').notNull().default('advanced-code'),
    persistent: boolean('persistent').notNull().default(false),
    storagePrefix: text('storage_prefix'),
    status: text('status').notNull().default('active'),
    cleanupAttempts: integer('cleanup_attempts').notNull().default(0),
    destroyError: text('destroy_error'),
    lastUsedAt: timestamp('last_used_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    destroyedAt: timestamp('destroyed_at'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('sandbox_instances_sandbox_id_idx').on(table.sandboxId),
    index('sandbox_instances_org_status_idx').on(table.orgId, table.status),
    index('sandbox_instances_workspace_idx').on(table.orgId, table.workspaceId),
    index('sandbox_instances_expires_idx').on(table.status, table.expiresAt),
  ]
)

// ============================================================================
// ACTIVITY LOG
// ============================================================================

export const activityLog = pgTable(
  'activity_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    type: text('type').notNull(),
    integrationName: text('integration_name'),
    actionName: text('action_name'),
    triggerName: text('trigger_name'),
    resourceId: text('resource_id'),
    status: text('status').notNull(),
    duration: integer('duration'),
    userId: text('user_id'),
    workspaceId: uuid('workspace_id'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('activity_log_org_created_idx').on(table.orgId, table.createdAt),
    index('activity_log_org_type_idx').on(table.orgId, table.type),
    index('activity_log_org_integration_idx').on(table.orgId, table.integrationName),
    index('activity_log_workspace_idx').on(table.orgId, table.workspaceId),
  ]
)

// ============================================================================
// API KEYS
// ============================================================================

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    keyHash: text('key_hash').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    permissions: jsonb('permissions'),
    lastUsedAt: timestamp('last_used_at'),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('api_keys_org_idx').on(table.orgId),
    index('api_keys_key_hash_idx').on(table.keyHash),
  ]
)

// ============================================================================
// SUBSCRIPTIONS (BetterAuth Stripe plugin — declared here for typed queries)
// ============================================================================

export const subscriptions = pgTable('subscriptions', {
  id: text('id').primaryKey(),
  plan: text('plan').notNull(),
  referenceId: text('reference_id').notNull(),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  status: text('status').notNull(),
  periodStart: timestamp('period_start'),
  periodEnd: timestamp('period_end'),
  cancelAtPeriodEnd: boolean('cancel_at_period_end'),
  cancelAt: timestamp('cancel_at'),
  canceledAt: timestamp('canceled_at'),
  endedAt: timestamp('ended_at'),
  seats: integer('seats'),
  trialStart: timestamp('trial_start'),
  trialEnd: timestamp('trial_end'),
  billingInterval: text('billing_interval'),
  stripeScheduleId: text('stripe_schedule_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// ============================================================================
// USAGE RECORDS — monthly usage counters per org
// ============================================================================

export const usageRecords = pgTable(
  'usage_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    periodStart: timestamp('period_start').notNull(),
    periodEnd: timestamp('period_end').notNull(),
    actionExecutions: integer('action_executions').notNull().default(0),
    codeExecutions: integer('code_executions').notNull().default(0),
    sandboxSeconds: integer('sandbox_seconds').notNull().default(0),
    extraActionsQuota: integer('extra_actions_quota').notNull().default(0),
    extraSandboxSeconds: integer('extra_sandbox_seconds').notNull().default(0),
    extraStorageBytes: integer('extra_storage_bytes').notNull().default(0),
    extraKvEntries: integer('extra_kv_entries').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('usage_records_org_period_idx').on(table.orgId, table.periodStart),
    index('usage_records_org_idx').on(table.orgId),
  ]
)

// ============================================================================
// ADDON SUBSCRIPTIONS — recurring add-on subscription items
// ============================================================================

export const addonSubscriptions = pgTable(
  'addon_subscriptions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    addonId: text('addon_id').notNull(),
    category: text('category').notNull(),
    quantity: integer('quantity').notNull(),
    stripeSubscriptionItemId: text('stripe_subscription_item_id').notNull().unique(),
    canceledAt: timestamp('canceled_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('addon_subscriptions_org_idx').on(table.orgId),
    index('addon_subscriptions_stripe_item_idx').on(table.stripeSubscriptionItemId),
  ]
)

// ============================================================================
// ADMIN ENTITLEMENT GRANTS — product-admin controlled temporary capacity.
// ============================================================================

export const adminEntitlementGrants = pgTable(
  'admin_entitlement_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    plan: text('plan'),
    addonId: text('addon_id'),
    quantity: integer('quantity').notNull().default(1),
    startsAt: timestamp('starts_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    reason: text('reason'),
    grantedBy: text('granted_by').references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp('revoked_at'),
    revokedBy: text('revoked_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('admin_entitlement_grants_org_idx').on(table.orgId),
    index('admin_entitlement_grants_active_idx').on(table.orgId, table.type, table.expiresAt),
    check('admin_entitlement_grants_type_chk', sql`${table.type} in ('plan', 'addon')`),
    check('admin_entitlement_grants_shape_chk', sql`(
      (${table.type} = 'plan' and ${table.plan} in ('pro', 'team', 'scale', 'enterprise') and ${table.addonId} is null and ${table.quantity} = 1)
      or
      (${table.type} = 'addon' and ${table.addonId} is not null and ${table.plan} is null and ${table.quantity} between 1 and 10)
    )`),
    check('admin_entitlement_grants_window_chk', sql`${table.expiresAt} > ${table.startsAt}`),
  ]
)

// ============================================================================
// VOUCHERS — product-admin managed promotional grants.
// ============================================================================

export const voucherCodes = pgTable(
  'voucher_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    codeHash: text('code_hash').notNull(),
    codePrefix: text('code_prefix').notNull(),
    name: text('name').notNull(),
    redemptionMode: text('redemption_mode').notNull(),
    type: text('type').notNull(),
    plan: text('plan'),
    addonId: text('addon_id'),
    quantity: integer('quantity').notNull().default(1),
    durationMonths: integer('duration_months').notNull(),
    validFrom: timestamp('valid_from').defaultNow().notNull(),
    validUntil: timestamp('valid_until'),
    maxRedemptions: integer('max_redemptions'),
    redemptionCount: integer('redemption_count').notNull().default(0),
    targetOrgId: text('target_org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    reason: text('reason'),
    metadata: jsonb('metadata'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp('revoked_at'),
    revokedBy: text('revoked_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('voucher_codes_code_hash_idx').on(table.codeHash),
    index('voucher_codes_active_idx').on(table.revokedAt, table.validUntil),
    index('voucher_codes_target_org_idx').on(table.targetOrgId),
    check('voucher_codes_redemption_mode_chk', sql`${table.redemptionMode} in ('generic', 'one_off')`),
    check('voucher_codes_type_chk', sql`${table.type} in ('plan', 'addon')`),
    check('voucher_codes_duration_chk', sql`${table.durationMonths} between 1 and 36`),
    check('voucher_codes_max_redemptions_chk', sql`${table.maxRedemptions} is null or ${table.maxRedemptions} > 0`),
    check('voucher_codes_redemption_count_chk', sql`${table.redemptionCount} >= 0`),
    check('voucher_codes_mode_shape_chk', sql`(
      (${table.redemptionMode} = 'one_off' and ${table.maxRedemptions} = 1)
      or
      (${table.redemptionMode} = 'generic' and (${table.maxRedemptions} is null or ${table.maxRedemptions} > 1))
    )`),
    check('voucher_codes_shape_chk', sql`(
      (${table.type} = 'plan' and ${table.plan} in ('pro', 'team', 'scale') and ${table.addonId} is null and ${table.quantity} = 1)
      or
      (${table.type} = 'addon' and ${table.addonId} is not null and ${table.plan} is null and ${table.quantity} between 1 and 10)
    )`),
    check('voucher_codes_window_chk', sql`${table.validUntil} is null or ${table.validUntil} > ${table.validFrom}`),
  ]
)

export const voucherRedemptions = pgTable(
  'voucher_redemptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    voucherId: uuid('voucher_id').notNull().references(() => voucherCodes.id, { onDelete: 'cascade' }),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    redeemedBy: text('redeemed_by').references(() => users.id, { onDelete: 'set null' }),
    grantId: uuid('grant_id').references(() => adminEntitlementGrants.id, { onDelete: 'set null' }),
    metadata: jsonb('metadata'),
    redeemedAt: timestamp('redeemed_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('voucher_redemptions_voucher_org_idx').on(table.voucherId, table.orgId),
    index('voucher_redemptions_voucher_idx').on(table.voucherId),
    index('voucher_redemptions_org_idx').on(table.orgId),
    index('voucher_redemptions_grant_idx').on(table.grantId),
  ]
)

// ============================================================================
// CONNECT SESSIONS — hosted connect flow sessions
// ============================================================================

export const connectSessions = pgTable(
  'connect_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    workspaceId: uuid('workspace_id'),
    tokenHash: text('token_hash').notNull().unique(),
    integrationName: text('integration_name').notNull(),
    workspaceIntegrationId: uuid('workspace_integration_id').references(() => workspaceIntegrations.id, { onDelete: 'set null' }),
    // Nullable for tokens issued before snapshots were introduced. Keep the
    // historical connection ID without a FK so deletion cannot erase intent.
    workspaceIntegrationStrategy: connectionStrategyEnum('workspace_integration_strategy'),
    workspaceIntegrationConnectionId: uuid('workspace_integration_connection_id'),
    authMethodKey: text('auth_method_key'),
    connectionName: text('connection_name').notNull(),
    externalId: text('external_id').notNull(),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull().default('ORGANIZATION'),
    oauthAppMode: text('oauth_app_mode'),
    oauthAppId: uuid('oauth_app_id').references(() => oauthApps.id, { onDelete: 'set null' }),
    // OAuth state
    oauthState: text('oauth_state'),
    codeVerifier: text('code_verifier'),
    // Origin for postMessage targeting
    origin: text('origin'),
    // Redirect mode
    successRedirectUri: text('success_redirect_uri'),
    errorRedirectUri: text('error_redirect_uri'),
    // Result
    status: text('status').notNull().default('PENDING'),
    connectionId: uuid('connection_id'),
    error: text('error'),
    // Lifecycle
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('connect_sessions_org_idx').on(table.orgId),
    index('connect_sessions_workspace_integration_idx').on(table.workspaceIntegrationId),
    index('connect_sessions_oauth_state_idx').on(table.oauthState),
    index('connect_sessions_expires_at_idx').on(table.expiresAt),
    check('connect_sessions_oauth_app_mode_check', sql`${table.oauthAppMode} is null or ${table.oauthAppMode} in ('weavz_managed', 'custom')`),
  ]
)

// ============================================================================
// INPUT PARTIALS — saved parameter presets for actions/triggers
// ============================================================================

export const inputPartials = pgTable(
  'input_partials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull(),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    workspaceIntegrationId: uuid('workspace_integration_id').references(() => workspaceIntegrations.id, { onDelete: 'cascade' }),
    integrationName: text('integration_name').notNull(),
    integrationAlias: text('integration_alias'),
    actionName: text('action_name'),
    triggerName: text('trigger_name'),
    name: text('name').notNull(),
    description: text('description'),
    values: jsonb('values').notNull().default({}),
    enforcedKeys: jsonb('enforced_keys').notNull().default([]),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('input_partials_workspace_name_idx').on(table.workspaceId, table.name),
    index('input_partials_workspace_idx').on(table.workspaceId),
    index('input_partials_workspace_integration_id_idx').on(table.workspaceIntegrationId),
    index('input_partials_workspace_integration_action_idx').on(
      table.workspaceId, table.integrationName, table.integrationAlias, table.actionName
    ),
    index('input_partials_workspace_integration_trigger_idx').on(
      table.workspaceId, table.integrationName, table.integrationAlias, table.triggerName
    ),
    check('input_partials_single_operation_scope_chk', sql`(${table.actionName} is null or ${table.triggerName} is null)`),
  ]
)

// ============================================================================
// APPROVALS — Human Gates for action execution
// ============================================================================

export const approvalPolicies = pgTable(
  'approval_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    enabled: boolean('enabled').notNull().default(true),
    priority: integer('priority').notNull().default(100),
    sources: jsonb('sources').notNull().default([]),
    mcpServerIds: jsonb('mcp_server_ids').notNull().default([]),
    workspaceIntegrationIds: jsonb('workspace_integration_ids').notNull().default([]),
    integrationAliases: jsonb('integration_aliases').notNull().default([]),
    integrationNames: jsonb('integration_names').notNull().default([]),
    actionNames: jsonb('action_names').notNull().default([]),
    connectionStrategies: jsonb('connection_strategies').notNull().default([]),
    endUserMode: text('end_user_mode').notNull().default('any'),
    decision: approvalPolicyDecisionEnum('decision').notNull().default('require_approval'),
    riskMode: approvalRiskModeEnum('risk_mode').notNull().default('rules'),
    rules: jsonb('rules').notNull().default({}),
    approvers: jsonb('approvers').notNull().default([]),
    timeoutSeconds: integer('timeout_seconds').notNull().default(3600),
    defaultOnTimeout: text('default_on_timeout').notNull().default('reject'),
    reuseWindowSeconds: integer('reuse_window_seconds'),
    approvalAccessMode: text('approval_access_mode').notNull().default('dashboard_and_hosted_link'),
    metadata: jsonb('metadata'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('approval_policies_org_workspace_idx').on(table.orgId, table.workspaceId),
    index('approval_policies_org_enabled_idx').on(table.orgId, table.enabled),
    index('approval_policies_priority_idx').on(table.orgId, table.priority),
    check('approval_policies_end_user_mode_chk', sql`${table.endUserMode} in ('any', 'end_user_present', 'no_end_user')`),
    check('approval_policies_default_timeout_chk', sql`${table.defaultOnTimeout} in ('reject', 'expire')`),
    check('approval_policies_access_mode_chk', sql`${table.approvalAccessMode} in ('dashboard_only', 'dashboard_and_hosted_link', 'hosted_link_only')`),
  ]
)

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: text('id').primaryKey().$defaultFn(() => `apr_${crypto.randomUUID().replace(/-/g, '')}`),
    policyId: uuid('policy_id').references(() => approvalPolicies.id, { onDelete: 'set null' }),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'set null' }),
    source: approvalSourceEnum('source').notNull(),
    status: approvalRequestStatusEnum('status').notNull().default('pending'),
    mcpServerId: uuid('mcp_server_id').references(() => mcpServers.id, { onDelete: 'set null' }),
    mcpMode: mcpServerModeEnum('mcp_mode'),
    mcpAuthMode: mcpServerAuthModeEnum('mcp_auth_mode'),
    workspaceIntegrationId: uuid('workspace_integration_id').references(() => workspaceIntegrations.id, { onDelete: 'set null' }),
    integrationName: text('integration_name').notNull(),
    integrationAlias: text('integration_alias'),
    actionName: text('action_name').notNull(),
    connectionStrategy: connectionStrategyEnum('connection_strategy'),
    connectionScopeSummary: text('connection_scope_summary'),
    partialIds: jsonb('partial_ids').notNull().default([]),
    enforcedKeys: jsonb('enforced_keys').notNull().default([]),
    inputHash: text('input_hash').notNull(),
    inputPreview: jsonb('input_preview').notNull().default({}),
    redactedPaths: jsonb('redacted_paths').notNull().default([]),
    riskScore: integer('risk_score'),
    riskCategory: text('risk_category'),
    riskReasons: jsonb('risk_reasons').notNull().default([]),
    approverSpec: jsonb('approver_spec').notNull().default([]),
    defaultOnTimeout: text('default_on_timeout').notNull().default('reject'),
    approvalAccessMode: text('approval_access_mode').notNull().default('dashboard_and_hosted_link'),
    approvalUrl: text('approval_url'),
    approvalTokenHash: text('approval_token_hash'),
    approvalTokenExpiresAt: timestamp('approval_token_expires_at'),
    externalCorrelationId: text('external_correlation_id'),
    idempotencyKey: text('idempotency_key'),
    requestedByType: text('requested_by_type'),
    requestedById: text('requested_by_id'),
    decidedAt: timestamp('decided_at'),
    consumedAt: timestamp('consumed_at'),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('approval_requests_org_status_created_idx').on(table.orgId, table.status, table.createdAt),
    index('approval_requests_workspace_status_idx').on(table.workspaceId, table.status),
    index('approval_requests_end_user_status_idx').on(table.endUserId, table.status),
    index('approval_requests_input_hash_idx').on(table.orgId, table.inputHash),
    index('approval_requests_mcp_server_idx').on(table.mcpServerId),
    index('approval_requests_expires_idx').on(table.status, table.expiresAt),
    index('approval_requests_token_idx').on(table.approvalTokenHash),
    check('approval_requests_default_timeout_chk', sql`${table.defaultOnTimeout} in ('reject', 'expire')`),
    check('approval_requests_access_mode_chk', sql`${table.approvalAccessMode} in ('dashboard_only', 'dashboard_and_hosted_link', 'hosted_link_only')`),
  ]
)

export const approvalDecisions = pgTable(
  'approval_decisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    approvalRequestId: text('approval_request_id')
      .notNull()
      .references(() => approvalRequests.id, { onDelete: 'cascade' }),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    decision: approvalDecisionEnum('decision').notNull(),
    decidedByType: text('decided_by_type').notNull(),
    decidedById: text('decided_by_id'),
    reason: text('reason'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('approval_decisions_request_idx').on(table.approvalRequestId),
    index('approval_decisions_org_created_idx').on(table.orgId, table.createdAt),
  ]
)

export const approvalReceipts = pgTable(
  'approval_receipts',
  {
    id: text('id').primaryKey().$defaultFn(() => `apr_rcpt_${crypto.randomUUID().replace(/-/g, '')}`),
    approvalRequestId: text('approval_request_id')
      .notNull()
      .references(() => approvalRequests.id, { onDelete: 'cascade' }),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'set null' }),
    source: approvalSourceEnum('source').notNull(),
    mcpServerId: uuid('mcp_server_id').references(() => mcpServers.id, { onDelete: 'set null' }),
    integrationName: text('integration_name').notNull(),
    integrationAlias: text('integration_alias'),
    actionName: text('action_name').notNull(),
    inputHash: text('input_hash').notNull(),
    idempotencyKey: text('idempotency_key'),
    actorType: text('actor_type'),
    actorId: text('actor_id'),
    expiresAt: timestamp('expires_at').notNull(),
    consumedAt: timestamp('consumed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('approval_receipts_request_idx').on(table.approvalRequestId),
    index('approval_receipts_lookup_idx').on(
      table.orgId,
      table.workspaceId,
      table.source,
      table.integrationName,
      table.actionName,
      table.inputHash,
    ),
    index('approval_receipts_expires_idx').on(table.expiresAt),
  ]
)

// ============================================================================
// KV ENTRIES — key-value store for Storage/KV pieces
// ============================================================================

export const kvEntries = pgTable(
  'kv_entries',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    contextId: text('context_id').notNull(),
    key: text('key').notNull(),
    value: jsonb('value'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('kv_entries_org_ctx_key').on(table.orgId, table.contextId, table.key),
  ]
)

// ============================================================================
// WEBHOOK EVENTS — idempotency tracking for Stripe webhooks
// ============================================================================

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    stripeEventId: text('stripe_event_id').notNull().unique(),
    eventType: text('event_type').notNull(),
    processedAt: timestamp('processed_at').defaultNow().notNull(),
    orgId: text('org_id'), // optional, for filtering
  },
  (table) => [
    index('webhook_events_stripe_id_idx').on(table.stripeEventId),
    index('webhook_events_org_idx').on(table.orgId),
  ]
)

// ============================================================================
// WEBHOOK DELIVERIES — customer webhook delivery tracking and retry
// ============================================================================

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    triggerSourceId: text('trigger_source_id').notNull(),
    resourceType: text('resource_type').notNull().default('trigger_source'),
    resourceId: text('resource_id'),
    callbackUrl: text('callback_url').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    headers: jsonb('headers').notNull().default({}),
    observability: jsonb('observability'),
    signingSecretName: text('signing_secret_name'),
    attempt: integer('attempt').default(1).notNull(),
    status: text('status').notNull(), // 'pending' | 'success' | 'failed' | 'retrying'
    httpStatus: integer('http_status'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    deliveredAt: timestamp('delivered_at'),
  },
  (table) => [
    index('webhook_deliveries_org_idx').on(table.orgId),
    index('webhook_deliveries_status_idx').on(table.status, table.createdAt),
    index('webhook_deliveries_resource_idx').on(table.orgId, table.resourceType, table.resourceId, table.createdAt),
  ]
)

// ============================================================================
// TYPE EXPORTS
// ============================================================================

export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert

export type Session = typeof sessions.$inferSelect
export type NewSession = typeof sessions.$inferInsert

export type Account = typeof accounts.$inferSelect
export type NewAccount = typeof accounts.$inferInsert

export type Verification = typeof verifications.$inferSelect
export type NewVerification = typeof verifications.$inferInsert

export type Organization = typeof organizations.$inferSelect
export type NewOrganization = typeof organizations.$inferInsert

// Backward compat alias
export type Org = Organization
export type NewOrg = NewOrganization

export type Workspace = typeof workspaces.$inferSelect
export type NewWorkspace = typeof workspaces.$inferInsert

export type Member = typeof members.$inferSelect
export type NewMember = typeof members.$inferInsert

export type Invitation = typeof invitations.$inferSelect
export type NewInvitation = typeof invitations.$inferInsert

export type WaitlistEntry = typeof waitlistEntries.$inferSelect
export type NewWaitlistEntry = typeof waitlistEntries.$inferInsert

export type WorkspaceMember = typeof workspaceMembers.$inferSelect
export type NewWorkspaceMember = typeof workspaceMembers.$inferInsert

export type OAuthApp = typeof oauthApps.$inferSelect
export type NewOAuthApp = typeof oauthApps.$inferInsert

export type AppWebhookSecret = typeof appWebhookSecrets.$inferSelect
export type NewAppWebhookSecret = typeof appWebhookSecrets.$inferInsert

export type EndUser = typeof endUsers.$inferSelect
export type NewEndUser = typeof endUsers.$inferInsert

export type Connection = typeof connections.$inferSelect
export type NewConnection = typeof connections.$inferInsert

export type WorkspaceIntegration = typeof workspaceIntegrations.$inferSelect
export type NewWorkspaceIntegration = typeof workspaceIntegrations.$inferInsert

export type TriggerSource = typeof triggerSources.$inferSelect
export type NewTriggerSource = typeof triggerSources.$inferInsert

export type AppEventRoute = typeof appEventRoutes.$inferSelect
export type NewAppEventRoute = typeof appEventRoutes.$inferInsert

export type TriggerEvent = typeof triggerEvents.$inferSelect
export type NewTriggerEvent = typeof triggerEvents.$inferInsert

export type StoreEntry = typeof storeEntries.$inferSelect
export type NewStoreEntry = typeof storeEntries.$inferInsert

export type McpServer = typeof mcpServers.$inferSelect
export type NewMcpServer = typeof mcpServers.$inferInsert

export type McpOAuthToken = typeof mcpOAuthTokens.$inferSelect
export type NewMcpOAuthToken = typeof mcpOAuthTokens.$inferInsert

export type McpOAuthAuthorizationCode = typeof mcpOAuthAuthorizationCodes.$inferSelect
export type NewMcpOAuthAuthorizationCode = typeof mcpOAuthAuthorizationCodes.$inferInsert

export type McpConnectorProfile = typeof mcpConnectorProfiles.$inferSelect
export type NewMcpConnectorProfile = typeof mcpConnectorProfiles.$inferInsert

export type McpServerTool = typeof mcpServerTools.$inferSelect
export type NewMcpServerTool = typeof mcpServerTools.$inferInsert

export type SandboxInstance = typeof sandboxInstances.$inferSelect
export type NewSandboxInstance = typeof sandboxInstances.$inferInsert

export type ActivityLogEntry = typeof activityLog.$inferSelect
export type NewActivityLogEntry = typeof activityLog.$inferInsert

export type ApiKey = typeof apiKeys.$inferSelect
export type NewApiKey = typeof apiKeys.$inferInsert

export type Subscription = typeof subscriptions.$inferSelect
export type NewSubscription = typeof subscriptions.$inferInsert

export type UsageRecord = typeof usageRecords.$inferSelect
export type NewUsageRecord = typeof usageRecords.$inferInsert

export type KvEntry = typeof kvEntries.$inferSelect
export type NewKvEntry = typeof kvEntries.$inferInsert

export type ConnectSession = typeof connectSessions.$inferSelect
export type NewConnectSession = typeof connectSessions.$inferInsert

export type InputPartial = typeof inputPartials.$inferSelect
export type NewInputPartial = typeof inputPartials.$inferInsert

export type AddonSubscription = typeof addonSubscriptions.$inferSelect
export type NewAddonSubscription = typeof addonSubscriptions.$inferInsert

export type AdminEntitlementGrant = typeof adminEntitlementGrants.$inferSelect
export type NewAdminEntitlementGrant = typeof adminEntitlementGrants.$inferInsert

export type WebhookEvent = typeof webhookEvents.$inferSelect
export type NewWebhookEvent = typeof webhookEvents.$inferInsert

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect
export type NewWebhookDelivery = typeof webhookDeliveries.$inferInsert

// ============================================================================
// BROWSER SESSIONS — durable record + audit for the Browser Sandbox subsystem.
// The per-session Durable Object owns the live container + handoff state; the @weavz/api control
// plane writes these rows so the dashboard/API can list sessions and read the audit trail without
// waking every DO. Mirrors the connect_sessions pattern.
// ============================================================================

export const browserSessionStatusEnum = pgEnum('browser_session_status', [
  'pending',
  'active',
  'paused',
  'released',
  'revoked',
  'error',
])

export const browserHandoffStateEnum = pgEnum('browser_handoff_state', [
  'agent',
  'user',
  'paused',
  'revoked',
])

export const browserBackendEnum = pgEnum('browser_backend', ['container', 'local_chrome', 'chrome_extension'])

export const browserAuditActorEnum = pgEnum('browser_audit_actor', ['agent', 'user', 'system', 'operator'])

export const computerSessionStatusEnum = pgEnum('computer_session_status', [
  'pending',
  'active',
  'paused',
  'revoked',
  'error',
])

export const computerHandoffStateEnum = pgEnum('computer_handoff_state', [
  'agent',
  'user',
  'paused',
  'revoked',
])

export const computerAuditActorEnum = pgEnum('computer_audit_actor', ['agent', 'user', 'system', 'operator'])

export const computerDevices = pgTable(
  'computer_devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id').notNull().references(() => endUsers.id, { onDelete: 'cascade' }),
    authUserId: text('auth_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull().default('macos'),
    name: text('name').notNull(),
    deviceKeyHash: text('device_key_hash'),
    accessTokenHash: text('access_token_hash'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenHash: text('refresh_token_hash'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    status: text('status').notNull().default('active'),
    deviceInfo: jsonb('device_info'),
    lastSeenAt: timestamp('last_seen_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    revokedAt: timestamp('revoked_at'),
  },
  (table) => [
    index('computer_devices_org_idx').on(table.orgId),
    index('computer_devices_workspace_user_idx').on(table.workspaceId, table.endUserId, table.status),
    index('computer_devices_auth_user_idx').on(table.authUserId),
    uniqueIndex('computer_devices_access_token_hash_idx').on(table.accessTokenHash),
    uniqueIndex('computer_devices_refresh_token_hash_idx').on(table.refreshTokenHash),
    index('computer_devices_last_seen_idx').on(table.lastSeenAt.desc()),
    check(
      'computer_devices_status_check',
      sql`${table.status} in ('active', 'revoked')`
    ),
  ]
)

export const computerDeviceCodes = pgTable(
  'computer_device_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceCodeHash: text('device_code_hash').notNull(),
    userCodeHash: text('user_code_hash').notNull(),
    platform: text('platform').notNull().default('macos'),
    deviceName: text('device_name').notNull(),
    deviceKeyHash: text('device_key_hash'),
    deviceInfo: jsonb('device_info'),
    intervalSeconds: integer('interval_seconds').notNull().default(5),
    lastPolledAt: timestamp('last_polled_at'),
    pollCount: integer('poll_count').notNull().default(0),
    status: text('status').notNull().default('pending'),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'cascade' }),
    authUserId: text('auth_user_id').references(() => users.id, { onDelete: 'cascade' }),
    approvedAt: timestamp('approved_at'),
    consumedAt: timestamp('consumed_at'),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('computer_device_codes_device_hash_idx').on(table.deviceCodeHash),
    uniqueIndex('computer_device_codes_user_hash_idx').on(table.userCodeHash),
    index('computer_device_codes_status_expires_idx').on(table.status, table.expiresAt),
    index('computer_device_codes_workspace_idx').on(table.workspaceId),
    check(
      'computer_device_codes_status_check',
      sql`${table.status} in ('pending', 'approved', 'denied')`
    ),
  ]
)

export const browserSessions = pgTable(
  'browser_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    workspaceIntegrationId: uuid('workspace_integration_id').references(() => workspaceIntegrations.id, { onDelete: 'set null' }),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'set null' }),
    persistenceScope: text('persistence_scope'),
    persistenceKey: text('persistence_key'),
    status: browserSessionStatusEnum('status').notNull().default('pending'),
    handoffState: browserHandoffStateEnum('handoff_state').notNull().default('agent'),
    backend: browserBackendEnum('backend').notNull().default('container'),
    // Deny-by-default egress allow-list applied to the container.
    allowedHosts: jsonb('allowed_hosts').notNull().default([]),
    // R2 object key of the latest profile snapshot.
    profileKey: text('profile_key'),
    // SHA-256 hashes of the per-session viewer (bvt_) and CDP/agent (bct_) tokens.
    viewerTokenHash: text('viewer_token_hash'),
    cdpTokenHash: text('cdp_token_hash'),
    // BetterAuth user id (text, not uuid) of the dashboard creator, if any.
    createdBy: text('created_by'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at'),
    releasedAt: timestamp('released_at'),
  },
  (table) => [
    index('browser_sessions_org_idx').on(table.orgId),
    index('browser_sessions_workspace_idx').on(table.workspaceId),
    index('browser_sessions_workspace_integration_idx').on(table.workspaceIntegrationId),
    index('browser_sessions_persistence_lookup_idx').on(table.orgId, table.workspaceId, table.workspaceIntegrationId, table.persistenceKey, table.status),
    index('browser_sessions_status_idx').on(table.status),
    index('browser_sessions_viewer_token_idx').on(table.viewerTokenHash),
    index('browser_sessions_cdp_token_idx').on(table.cdpTokenHash),
  ]
)

export const browserSessionAudit = pgTable(
  'browser_session_audit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sessionId: uuid('session_id').notNull().references(() => browserSessions.id, { onDelete: 'cascade' }),
    // Denormalized for org-scoped audit queries without a join.
    orgId: text('org_id').notNull(),
    ts: timestamp('ts').defaultNow().notNull(),
    actor: browserAuditActorEnum('actor').notNull(),
    event: text('event').notNull(),
    authority: text('authority'),
    detail: jsonb('detail'),
  },
  (table) => [
    index('browser_session_audit_session_idx').on(table.sessionId),
    index('browser_session_audit_org_idx').on(table.orgId),
    index('browser_session_audit_ts_idx').on(table.ts),
  ]
)

export type BrowserSession = typeof browserSessions.$inferSelect
export type NewBrowserSession = typeof browserSessions.$inferInsert
export type BrowserSessionAudit = typeof browserSessionAudit.$inferSelect
export type NewBrowserSessionAudit = typeof browserSessionAudit.$inferInsert

export const computerSessions = pgTable(
  'computer_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
    workspaceIntegrationId: uuid('workspace_integration_id').references(() => workspaceIntegrations.id, { onDelete: 'cascade' }),
    endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'set null' }),
    status: computerSessionStatusEnum('status').notNull().default('pending'),
    handoffState: computerHandoffStateEnum('handoff_state').notNull().default('agent'),
    platform: text('platform').notNull().default('macos'),
    targetScope: text('target_scope').notNull().default('app_window'),
    allowedApplications: jsonb('allowed_applications').notNull().default([]),
    autoPauseOnFocusLoss: boolean('auto_pause_on_focus_loss').notNull().default(true),
    localRunnerTokenHash: text('local_runner_token_hash'),
    localRunnerTokenExpiresAt: timestamp('local_runner_token_expires_at'),
    userReclaimLock: boolean('user_reclaim_lock').notNull().default(false),
    permissions: jsonb('permissions'),
    capabilities: jsonb('capabilities'),
    deviceInfo: jsonb('device_info'),
    createdBy: text('created_by'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at'),
    releasedAt: timestamp('released_at'),
  },
  (table) => [
    index('computer_sessions_org_idx').on(table.orgId),
    index('computer_sessions_workspace_idx').on(table.workspaceId),
    index('computer_sessions_workspace_integration_idx').on(table.workspaceIntegrationId),
    index('computer_sessions_scope_lookup_idx').on(table.orgId, table.workspaceId, table.workspaceIntegrationId, table.endUserId, table.status),
    uniqueIndex('computer_sessions_active_scope_unique_idx')
      .on(
        table.orgId,
        table.workspaceId,
        sql`coalesce(${table.workspaceIntegrationId}::text, '')`,
        sql`coalesce(${table.endUserId}::text, '')`,
      )
      .where(sql`${table.status} in ('pending', 'active', 'paused')`),
    index('computer_sessions_status_idx').on(table.status),
    index('computer_sessions_local_runner_token_idx').on(table.localRunnerTokenHash),
  ]
)

export const computerSessionAudit = pgTable(
  'computer_session_audit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sessionId: uuid('session_id').notNull().references(() => computerSessions.id, { onDelete: 'cascade' }),
    orgId: text('org_id').notNull(),
    ts: timestamp('ts').defaultNow().notNull(),
    actor: computerAuditActorEnum('actor').notNull(),
    event: text('event').notNull(),
    authority: text('authority'),
    detail: jsonb('detail'),
  },
  (table) => [
    index('computer_session_audit_session_idx').on(table.sessionId),
    index('computer_session_audit_org_idx').on(table.orgId),
    index('computer_session_audit_ts_idx').on(table.ts),
  ]
)

export type ComputerSession = typeof computerSessions.$inferSelect
export type NewComputerSession = typeof computerSessions.$inferInsert
export type ComputerSessionAudit = typeof computerSessionAudit.$inferSelect
export type NewComputerSessionAudit = typeof computerSessionAudit.$inferInsert
export type ComputerDevice = typeof computerDevices.$inferSelect
export type NewComputerDevice = typeof computerDevices.$inferInsert
export type ComputerDeviceCode = typeof computerDeviceCodes.$inferSelect
export type NewComputerDeviceCode = typeof computerDeviceCodes.$inferInsert

// Optional, explicitly read instructions. Skills never grant app permissions.
export const skills = pgTable('skills', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  scope: text('scope').$type<'end_user' | 'workspace'>().notNull().default('end_user'),
  endUserId: uuid('end_user_id').references(() => endUsers.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  markdown: text('markdown').notNull(),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  enabled: boolean('enabled').notNull().default(true),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, table => [
  check('skills_scope_owner_check', sql`(${table.scope} = 'end_user' AND ${table.endUserId} IS NOT NULL) OR (${table.scope} = 'workspace' AND ${table.endUserId} IS NULL)`),
  check('skills_markdown_size_check', sql`octet_length(${table.markdown}) BETWEEN 1 AND 65536`),
  check('skills_version_check', sql`${table.version} > 0`),
  check('skills_tags_array_check', sql`jsonb_typeof(${table.tags}) = 'array'`),
  index('skills_library_updated_idx').on(table.orgId, table.workspaceId, table.scope, table.endUserId, table.updatedAt),
  uniqueIndex('skills_personal_slug_idx').on(table.orgId, table.workspaceId, table.endUserId, table.slug).where(sql`${table.scope} = 'end_user'`),
  uniqueIndex('skills_workspace_slug_idx').on(table.orgId, table.workspaceId, table.slug).where(sql`${table.scope} = 'workspace'`),
])
export type Skill = typeof skills.$inferSelect
export type NewSkill = typeof skills.$inferInsert

// Product email preferences are user-scoped, independent of organizations.
export const emailPreferences = pgTable('email_preferences', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  publicId: uuid('public_id').notNull().defaultRandom().unique(),
  workspaceNotifications: boolean('workspace_notifications').notNull().default(true),
  workspaceNoticeId: uuid('workspace_notice_id'),
  workspaceNoticeAt: timestamp('workspace_notice_at'),
  setupReminders: boolean('setup_reminders').notNull().default(false),
  remindersConsentedAt: timestamp('reminders_consented_at'),
  lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const productEmailOutbox = pgTable('product_email_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  eventKey: text('event_key').notNull().unique(),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  scheduledAt: timestamp('scheduled_at').defaultNow().notNull(),
  claimToken: uuid('claim_token'),
  claimedAt: timestamp('claimed_at'),
  sendStartedAt: timestamp('send_started_at'),
  acceptedAt: timestamp('accepted_at'),
  provider: text('provider'),
  providerMessageId: text('provider_message_id'),
  errorCode: text('error_code'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, table => [
  index('product_email_outbox_due_idx').on(table.status, table.scheduledAt),
  index('product_email_outbox_user_idx').on(table.userId, table.createdAt),
  check('product_email_outbox_kind', sql`${table.kind} in ('welcome', 'workspace_ready', 'return_reminder')`),
  check('product_email_outbox_status', sql`${table.status} in ('pending', 'claimed', 'sending', 'accepted', 'failed', 'uncertain', 'skipped')`),
])
