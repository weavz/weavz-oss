import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import metadataCache from '../../../packages/core/src/integrations/integration-metadata-cache.json'

const migrationSql = readFileSync(new URL('../../drizzle/0030_neat_mephisto.sql', import.meta.url), 'utf8')
const localComputerSlugMigrationSql = readFileSync(new URL('../../drizzle/0031_local_computer_control_slugs.sql', import.meta.url), 'utf8')
const wave2AuthMigrationSql = readFileSync(new URL('../../drizzle/0032_integration_wave2_auth_methods.sql', import.meta.url), 'utf8')
const wave3AuthMigrationSql = readFileSync(new URL('../../drizzle/0033_integration_wave3_auth_methods.sql', import.meta.url), 'utf8')
const wave4AuthMigrationSql = readFileSync(new URL('../../drizzle/0034_integration_wave4_auth_methods.sql', import.meta.url), 'utf8')
const wave5AuthMigrationSql = readFileSync(new URL('../../drizzle/0035_integration_wave5_auth_methods.sql', import.meta.url), 'utf8')
const wave6AuthMigrationSql = readFileSync(new URL('../../drizzle/0036_integration_wave6_auth_methods.sql', import.meta.url), 'utf8')
const wave7AuthMigrationSql = readFileSync(new URL('../../drizzle/0037_integration_wave7_auth_methods.sql', import.meta.url), 'utf8')
const wave8AuthMigrationSql = readFileSync(new URL('../../drizzle/0038_integration_wave8_auth_methods.sql', import.meta.url), 'utf8')
const wave9AuthMigrationSql = readFileSync(new URL('../../drizzle/0039_integration_wave9_auth_methods.sql', import.meta.url), 'utf8')
const wave10AuthMigrationSql = readFileSync(new URL('../../drizzle/0040_integration_wave10_auth_methods.sql', import.meta.url), 'utf8')
const wave11AuthMigrationSql = readFileSync(new URL('../../drizzle/0041_integration_wave11_auth_methods.sql', import.meta.url), 'utf8')
const clockifyCustomAuthMigrationSql = readFileSync(new URL('../../drizzle/0042_clockify_custom_auth_method.sql', import.meta.url), 'utf8')
const sharedWaveAuthMigrationSql = readFileSync(new URL('../../drizzle/0048_shared_wave_auth_methods.sql', import.meta.url), 'utf8')
const developSyncAuthMigrationSql = readFileSync(new URL('../../drizzle/0049_develop_sync_auth_methods.sql', import.meta.url), 'utf8')
const migrationJournal = readFileSync(new URL('../../drizzle/meta/_journal.json', import.meta.url), 'utf8')

type MetadataEntry = {
  name: string
  authOptions?: Array<{ key: string; type: string }>
}

function defaultAuthKey(entry: MetadataEntry): string | null {
  const authOptions = entry.authOptions || []
  const defaultOption = authOptions.find(option => option.type !== 'NONE') || authOptions[0]
  return defaultOption && defaultOption.type !== 'NONE' ? defaultOption.key : null
}

function migrationAuthMap(): Map<string, string> {
  const authMap = new Map(
    [...migrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)]
      .map(([, integrationName, authMethodKey]) => [integrationName, authMethodKey] as const),
  )
  for (const [, oldName, newName] of localComputerSlugMigrationSql.matchAll(/WHEN '([^']+)' THEN '([^']+)'/g)) {
    const authMethodKey = authMap.get(oldName)
    if (authMethodKey) authMap.set(newName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave2AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave3AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave4AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave5AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave6AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave7AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave8AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave9AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave10AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of wave11AuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of sharedWaveAuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  for (const [, integrationName, authMethodKey] of developSyncAuthMigrationSql.matchAll(/\('([^']+)', '([^']+)'\)/g)) {
    authMap.set(integrationName, authMethodKey)
  }
  if (
    clockifyCustomAuthMigrationSql.includes('"integration_name" = \'clockify\'')
    && clockifyCustomAuthMigrationSql.includes('"auth_method_key" = \'custom_auth\'')
  ) {
    authMap.set('clockify', 'custom_auth')
  }
  return authMap
}

describe('multi-auth migration', () => {
  it('backfills existing credentials and configured integrations into the new auth model', () => {
    expect(migrationSql).toContain('ALTER TABLE "connections" ADD COLUMN "auth_method_key" text')
    expect(migrationSql).toContain('ALTER TABLE "workspace_integrations" ADD COLUMN "auth_method_key" text')
    expect(migrationSql).toContain('ALTER TABLE "connect_sessions" ADD COLUMN "workspace_integration_id" uuid')
    expect(migrationSql).toContain('SET "auth_method_key" = CASE')
    expect(migrationSql).toContain("WHEN \"type\" IN ('OAUTH2', 'PLATFORM_OAUTH2', 'CLOUD_OAUTH2') THEN 'oauth2'")
    expect(migrationSql).toContain('"oauth_app_mode" = CASE')
    expect(migrationSql).toContain("('digital-ocean', 'oauth2')")
    expect(migrationSql).toContain("WHEN ia.\"auth_method_key\" = 'oauth2' THEN 'weavz_managed'")
    expect(migrationSql).toContain('"auth_method_key" = \'oauth2\'')
    expect(migrationSql).toContain('"oauth_app_mode" = \'weavz_managed\'')
    expect(migrationSql).toContain('SET "connection_strategy" = \'per_user\'')
    expect(migrationSql).toContain('AND wi."auth_method_key" IS DISTINCT FROM c."auth_method_key"')

    const connectionBackfillIndex = migrationSql.indexOf('FROM "connections" c\nWHERE wi."connection_id" = c."id"')
    const metadataDefaultIndex = migrationSql.indexOf('FROM integration_auth ia\nWHERE wi."integration_name" = ia."integration_name"\n  AND wi."auth_method_key" IS NULL')
    expect(connectionBackfillIndex).toBeGreaterThan(-1)
    expect(metadataDefaultIndex).toBeGreaterThan(-1)
    expect(connectionBackfillIndex).toBeLessThan(metadataDefaultIndex)
  })

  it('covers every current auth-backed integration with its default auth method key', () => {
    const authMap = migrationAuthMap()
    const missingOrMismatched = Object.values(metadataCache as Record<string, MetadataEntry>)
      .map(entry => ({ name: entry.name, expected: defaultAuthKey(entry), actual: authMap.get(entry.name) }))
      .filter(entry => entry.expected !== null && entry.actual !== entry.expected)

    expect(missingOrMismatched).toEqual([])
  })

  it('migrates local computer slugs and retargets duplicate connection references', () => {
    expect(localComputerSlugMigrationSql).toContain("'agent-local-computer-control', 'local-computer-control'")
    expect(localComputerSlugMigrationSql).toContain("'agent-local-computer-ai', 'local-computer-control-agent'")
    expect(localComputerSlugMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(localComputerSlugMigrationSql).toContain('UPDATE "mcp_server_tools" mst')
    expect(localComputerSlugMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(localComputerSlugMigrationSql).toContain('SET "connection_id" = replacement."id"')
    expect(localComputerSlugMigrationSql).toContain('JOIN "connections" replacement')
    expect(localComputerSlugMigrationSql).toContain('UPDATE "end_users"')
    expect(localComputerSlugMigrationSql).toContain('"connect_token_config" = jsonb_set')
    expect(localComputerSlugMigrationSql).toContain('"connect_token_config"->>\'integrationName\'')

    const retargetIndex = localComputerSlugMigrationSql.indexOf('UPDATE "workspace_integrations" wi')
    const renameIndex = localComputerSlugMigrationSql.indexOf('UPDATE "workspace_integrations"\nSET "integration_name"')
    expect(retargetIndex).toBeGreaterThan(-1)
    expect(renameIndex).toBeGreaterThan(-1)
    expect(retargetIndex).toBeLessThan(renameIndex)
  })

  it('allows separate credentials per integration external ID and auth method', () => {
    expect(migrationSql).toContain('DROP INDEX "connections_org_integration_external_idx"')
    expect(migrationSql).toContain('CREATE UNIQUE INDEX "connections_org_integration_external_auth_idx"')
    expect(migrationSql).toContain('coalesce("auth_method_key", \'\')')
  })

  it('remaps wave 2 same-slug auth method changes in a new migration', () => {
    expect(wave2AuthMigrationSql).not.toContain("('acuity-scheduling', 'basic_auth')")
    expect(wave2AuthMigrationSql).toContain("('posthog', 'custom_auth')")
    expect(wave2AuthMigrationSql).toContain("('sendgrid', 'custom_auth')")
    expect(wave2AuthMigrationSql).toContain('UPDATE "connections" c')
    expect(wave2AuthMigrationSql).not.toContain('c."value"')
    expect(wave2AuthMigrationSql).not.toContain('"type" = \'CUSTOM_AUTH\'')
  })

  it('backfills wave 3 integration auth methods and OAuth app defaults', () => {
    expect(wave3AuthMigrationSql).toContain("('gocardless', 'oauth2')")
    expect(wave3AuthMigrationSql).toContain("('remote', 'oauth2')")
    expect(wave3AuthMigrationSql).toContain("('deputy', 'oauth2')")
    expect(wave3AuthMigrationSql).toContain("('microsoft-entra-id', 'oauth2')")
    expect(wave3AuthMigrationSql).toContain("('ramp', 'oauth2')")
    expect(wave3AuthMigrationSql).toContain("THEN 'weavz_managed'")
    expect(wave3AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave3AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave3AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('backfills wave 4 integration auth methods', () => {
    expect(wave4AuthMigrationSql).toContain("('aha', 'custom_auth')")
    expect(wave4AuthMigrationSql).not.toContain("('open-router', 'api_key')")
    expect(wave4AuthMigrationSql).not.toContain("('segment', 'api_key')")
    expect(wave4AuthMigrationSql).toContain("('hightouch', 'custom_auth')")
    expect(wave4AuthMigrationSql).toContain("('semgrep', 'api_key')")
    expect(wave4AuthMigrationSql).toContain('"oauth_app_mode" = NULL')
    expect(wave4AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave4AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave4AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('backfills wave 5 integration auth methods', () => {
    expect(wave5AuthMigrationSql).toContain("('aws-identity-center', 'custom_auth')")
    expect(wave5AuthMigrationSql).toContain("('brandfetch', 'custom_auth')")
    expect(wave5AuthMigrationSql).toContain("('quartr', 'api_key')")
    expect(wave5AuthMigrationSql).not.toContain("('adobe-experience-manager',")
    expect(wave5AuthMigrationSql).toContain('"oauth_app_mode" = NULL')
    expect(wave5AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave5AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave5AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('backfills wave 6 integration auth methods', () => {
    expect(wave6AuthMigrationSql).toContain("('aws-appconfig', 'custom_auth')")
    expect(wave6AuthMigrationSql).toContain("('aws-codepipeline', 'custom_auth')")
    expect(wave6AuthMigrationSql).toContain("('bright-data', 'api_key')")
    expect(wave6AuthMigrationSql).toContain("('firehydrant', 'api_key')")
    expect(wave6AuthMigrationSql).toContain("('homebase', 'api_key')")
    expect(wave6AuthMigrationSql).toContain("('jira-service-management', 'custom_auth')")
    expect(wave6AuthMigrationSql).toContain("('mandrill', 'api_key')")
    expect(wave6AuthMigrationSql).toContain("('netlify', 'api_key')")
    expect(wave6AuthMigrationSql).toContain("('pandadoc', 'api_key')")
    expect(wave6AuthMigrationSql).toContain("('rootly', 'api_key')")
    expect(wave6AuthMigrationSql).toContain("('statuspage', 'api_key')")
    expect(wave6AuthMigrationSql).toContain("('tenable', 'custom_auth')")
    expect(wave6AuthMigrationSql).toContain('"oauth_app_mode" = NULL')
    expect(wave6AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave6AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave6AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('backfills wave 7 integration auth methods and OAuth app defaults', () => {
    expect(migrationJournal).toContain('"tag": "0037_integration_wave7_auth_methods"')
    expect(wave7AuthMigrationSql).toContain("('adobe-express', 'oauth2')")
    expect(wave7AuthMigrationSql).toContain("('clover', 'oauth2')")
    expect(wave7AuthMigrationSql).toContain("('lightspeed-retail', 'oauth2')")
    expect(wave7AuthMigrationSql).toContain("('redpanda', 'oauth2')")
    expect(wave7AuthMigrationSql).toContain("('sage-accounting', 'oauth2')")
    expect(wave7AuthMigrationSql).toContain("('onelogin', 'oauth2')")
    expect(wave7AuthMigrationSql).toContain("('drip', 'custom_auth')")
    expect(wave7AuthMigrationSql).toContain("('tidio', 'custom_auth')")
    expect(wave7AuthMigrationSql).toContain("('trello', 'custom_auth')")
    expect(wave7AuthMigrationSql).toContain("THEN 'weavz_managed'")
    expect(wave7AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave7AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave7AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('backfills wave 8 integration auth methods and OAuth app defaults', () => {
    expect(migrationJournal).toContain('"tag": "0038_integration_wave8_auth_methods"')
    expect(wave8AuthMigrationSql).toContain("('practice-panther', 'oauth2')")
    expect(wave8AuthMigrationSql).toContain("('servicem8', 'oauth2')")
    expect(wave8AuthMigrationSql).toContain("('flutterwave', 'oauth2')")
    expect(wave8AuthMigrationSql).toContain("('ownerrez', 'oauth2')")
    expect(wave8AuthMigrationSql).toContain("('picpay', 'oauth2')")
    expect(wave8AuthMigrationSql).toContain("('procare-online', 'oauth2')")
    expect(wave8AuthMigrationSql).toContain("('zenoti', 'custom_auth')")
    expect(wave8AuthMigrationSql).toContain("('wodify', 'api_key')")
    expect(wave8AuthMigrationSql).toContain("THEN 'weavz_managed'")
    expect(wave8AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave8AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave8AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('backfills wave 9 integration auth methods and OAuth app defaults', () => {
    expect(migrationJournal).toContain('"tag": "0039_integration_wave9_auth_methods"')
    expect(wave9AuthMigrationSql).toContain("('autodesk-construction-cloud', 'oauth2')")
    expect(wave9AuthMigrationSql).toContain("('lawpay', 'oauth2')")
    expect(wave9AuthMigrationSql).toContain("('payu-europe', 'oauth2')")
    expect(wave9AuthMigrationSql).toContain("('pike13', 'oauth2')")
    expect(wave9AuthMigrationSql).toContain("('neoncrm', 'basic_auth')")
    expect(wave9AuthMigrationSql).toContain("('vagaro', 'custom_auth')")
    expect(wave9AuthMigrationSql).toContain("('givebutter', 'api_key')")
    expect(wave9AuthMigrationSql).toContain("('nowpayments', 'api_key')")
    expect(wave9AuthMigrationSql).toContain("THEN 'weavz_managed'")
    expect(wave9AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave9AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave9AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('backfills wave 10 integration auth methods and OAuth app defaults', () => {
    expect(migrationJournal).toContain('"tag": "0040_integration_wave10_auth_methods"')
    expect(wave10AuthMigrationSql).toContain("('blackboard', 'oauth2')")
    expect(wave10AuthMigrationSql).toContain("('digitail', 'oauth2')")
    expect(wave10AuthMigrationSql).toContain("('easyship', 'oauth2')")
    expect(wave10AuthMigrationSql).toContain("('fergus', 'oauth2')")
    expect(wave10AuthMigrationSql).toContain("('mercado-libre', 'oauth2')")
    expect(wave10AuthMigrationSql).toContain("('service-titan', 'oauth2')")
    expect(wave10AuthMigrationSql).toContain("('moonpay', 'custom_auth')")
    expect(wave10AuthMigrationSql).toContain("('vetspire', 'api_key')")
    expect(wave10AuthMigrationSql).toContain("THEN 'weavz_managed'")
    expect(wave10AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave10AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave10AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('backfills wave 11 integration auth methods and OAuth app defaults', () => {
    expect(migrationJournal).toContain('"tag": "0041_integration_wave11_auth_methods"')
    expect(wave11AuthMigrationSql).toContain("('360dialog', 'api_key')")
    expect(wave11AuthMigrationSql).toContain("('apideck', 'custom_auth')")
    expect(wave11AuthMigrationSql).toContain("('dentally', 'oauth2')")
    expect(wave11AuthMigrationSql).toContain("('instapaper', 'basic_auth')")
    expect(wave11AuthMigrationSql).toContain("('nationbuilder', 'oauth2')")
    expect(wave11AuthMigrationSql).toContain("('provet-cloud', 'oauth2')")
    expect(wave11AuthMigrationSql).toContain("('wild-apricot', 'custom_auth')")
    expect(wave11AuthMigrationSql).toContain("THEN 'weavz_managed'")
    expect(wave11AuthMigrationSql).toContain('UPDATE "workspace_integrations" wi')
    expect(wave11AuthMigrationSql).toContain('UPDATE "connect_sessions" cs')
    expect(wave11AuthMigrationSql).toContain('UPDATE "connections" c')
  })

  it('remaps Clockify to custom auth after replacing the npm API-key piece', () => {
    expect(migrationJournal).toContain('"tag": "0042_clockify_custom_auth_method"')
    expect(clockifyCustomAuthMigrationSql).toContain('"integration_name" = \'clockify\'')
    expect(clockifyCustomAuthMigrationSql).toContain('"auth_method_key" = \'custom_auth\'')
    expect(clockifyCustomAuthMigrationSql).toContain('"oauth_app_mode" = NULL')
    expect(clockifyCustomAuthMigrationSql).toContain('UPDATE "workspace_integrations"')
    expect(clockifyCustomAuthMigrationSql).toContain('UPDATE "connect_sessions"')
    expect(clockifyCustomAuthMigrationSql).toContain('UPDATE "connections"')
  })
})
