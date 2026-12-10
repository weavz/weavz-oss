import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  getIntegrationAction,
  getIntegrationMetadata,
  getIntegrationTrigger,
  registerEmbeddedIntegrations,
} from '@weavz/core/integrations'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'
import metadataCacheJson from '../../../packages/core/src/integrations/integration-metadata-cache.json'
import shardManifestJson from '../../../scripts/shard-manifest.json'
import { zohoMail } from '../../../packages/core/src/integrations/zoho-mail'
import { odoo } from '../../../packages/core/src/integrations/odoo'
import { elevenlabs } from '../../../packages/core/src/integrations/elevenlabs'
import { graphql } from '../../../packages/core/src/integrations/graphql'
import { docusign } from '../../../packages/core/src/integrations/docusign'
import { mailchimp } from '../../../packages/core/src/integrations/mailchimp'
import {
  getNodeNativeUnavailableMessage,
  getShardBinding,
  getShardRoute,
  isNodeNativeShardIntegration,
  NODE_NATIVE_SHARD_ROUTING,
  SHARD_ROUTING,
} from '../../src/lib/shards/shard-router'

type RegistryEntry = {
  packageName: string
  tier: 'embedded' | 'preloaded' | 'lazy'
  runtime?: string
  actionCount: number
  triggerCount: number
}

type MetadataEntry = {
  actions: Record<string, unknown>
  triggers: Record<string, unknown>
}

const registry = registryJson as Record<string, RegistryEntry>
const metadataCache = metadataCacheJson as Record<string, MetadataEntry>
const shardManifest = shardManifestJson as Record<string, string[]>

describe('runtime integration matrix', () => {
  it('keeps representative integrations in their expected runtime lanes', () => {
    const cases = [
      {
        name: 'http',
        tier: 'preloaded',
        runtime: undefined,
        route: null,
        action: 'send_request',
        trigger: null,
      },
      {
        name: 'monday',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'monday_create_item',
        trigger: 'monday_new_item_in_board',
      },
      {
        name: 'google-cloud-storage',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'search_objects',
        trigger: 'new_object_created',
      },
      {
        name: 'mongodb',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'find_documents',
        trigger: null,
      },
      {
        name: 'snowflake',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'execute_query',
        trigger: null,
      },
      {
        name: 'microsoft-sharepoint',
        tier: 'lazy',
        runtime: undefined,
        route: { runtime: 'cloudflare', binding: 'SHARD_4' },
        action: 'microsoft_sharepoint_find_site',
        trigger: 'new_list_item',
      },
      {
        name: 'smtp',
        tier: 'lazy',
        runtime: 'node-only',
        route: { runtime: 'node-native', binding: 'NODE_NATIVE_1' },
        action: 'send-email',
        trigger: null,
      },
      {
        name: 'imap',
        tier: 'lazy',
        runtime: 'node-only',
        route: { runtime: 'node-native', binding: 'NODE_NATIVE_1' },
        action: 'mark_email_read',
        trigger: 'new_email',
      },
      {
        name: 'sftp',
        tier: 'lazy',
        runtime: 'node-only',
        route: { runtime: 'node-native', binding: 'NODE_NATIVE_1' },
        action: 'listFolderContents',
        trigger: 'new_file',
      },
      {
        name: 'postgres',
        tier: 'lazy',
        runtime: 'node-only',
        route: { runtime: 'node-native', binding: 'NODE_NATIVE_1' },
        action: 'run-query',
        trigger: 'new-row',
      },
      {
        name: 'mysql',
        tier: 'lazy',
        runtime: 'node-only',
        route: { runtime: 'node-native', binding: 'NODE_NATIVE_1' },
        action: 'execute_query',
        trigger: null,
      },
      {
        name: 'rabbitmq',
        tier: 'lazy',
        runtime: 'node-only',
        route: { runtime: 'node-native', binding: 'NODE_NATIVE_1' },
        action: 'sendMessageToQueue',
        trigger: 'messageReceived',
      },
      {
        name: 'zoho-mail',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'send_email',
        trigger: 'new_email_received',
      },
      {
        name: 'odoo',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'get_records',
        trigger: null,
      },
      {
        name: 'elevenlabs',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'elevenlabs-text-to-speech',
        trigger: null,
      },
      {
        name: 'graphql',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'send_request',
        trigger: null,
      },
      {
        name: 'docusign',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'listEnvelopes',
        trigger: null,
      },
      {
        name: 'mailchimp',
        tier: 'embedded',
        runtime: undefined,
        route: null,
        action: 'add_member_to_list',
        trigger: 'subscribe',
      },
    ] as const

    for (const item of cases) {
      const entry = registry[item.name]
      const metadata = metadataCache[item.name]

      expect(entry?.tier).toBe(item.tier)
      expect(entry?.runtime).toBe(item.runtime)
      expect(getShardRoute(item.name)).toEqual(item.route)
      expect(metadata).toBeDefined()
      expect(metadata.actions).toHaveProperty(item.action)
      if (item.trigger) {
        expect(metadata.triggers).toHaveProperty(item.trigger)
      }
    }
  })

  it('keeps generated shard routing aligned with the shard manifest', () => {
    const manifestCloudflareIntegrations = new Set(
      ['shard-1', 'shard-2', 'shard-3', 'shard-4'].flatMap((name) => shardManifest[name] || []),
    )
    const manifestNodeNativeIntegrations = new Set(shardManifest['node-native-1'] || [])

    expect(Object.keys(SHARD_ROUTING).sort()).toEqual([...manifestCloudflareIntegrations].sort())
    expect(Object.keys(NODE_NATIVE_SHARD_ROUTING).sort()).toEqual([...manifestNodeNativeIntegrations].sort())

    for (const integrationName of Object.keys(SHARD_ROUTING)) {
      expect(registry[integrationName]).toBeDefined()
      expect(registry[integrationName].runtime).not.toBe('node-only')
      expect(isNodeNativeShardIntegration(integrationName)).toBe(false)
    }

    for (const integrationName of Object.keys(NODE_NATIVE_SHARD_ROUTING)) {
      expect(registry[integrationName]?.runtime).toBe('node-only')
      expect(getShardBinding(integrationName)).toBeNull()
      expect(isNodeNativeShardIntegration(integrationName)).toBe(true)
      expect(getNodeNativeUnavailableMessage(integrationName)).toContain('enterprise Docker/native lane')
    }
  })

  it('keeps node-native packages out of Cloudflare shard worker manifests', () => {
    const nodeNativeIntegrations = shardManifest['node-native-1'] || []
    const cloudflareShardPackages = ['shard-1', 'shard-2', 'shard-3', 'shard-4'].map((shardName) => {
      const pkg = JSON.parse(readFileSync(new URL(`../../../workers/${shardName}/package.json`, import.meta.url), 'utf8')) as {
        dependencies?: Record<string, string>
      }
      return { shardName, dependencies: pkg.dependencies || {} }
    })

    for (const integrationName of nodeNativeIntegrations) {
      const packageName = registry[integrationName]?.packageName
      expect(packageName, `${integrationName} package`).toBeDefined()

      for (const { shardName, dependencies } of cloudflareShardPackages) {
        expect(dependencies, `${packageName} must stay out of ${shardName}`).not.toHaveProperty(packageName)
      }
    }
  })

  it('keeps registry action and trigger counts aligned with the metadata cache', () => {
    for (const [integrationName, entry] of Object.entries(registry)) {
      const metadata = metadataCache[integrationName]
      expect(metadata, `${integrationName} missing from metadata cache`).toBeDefined()
      expect(Object.keys(metadata.actions).length, `${integrationName} action count`).toBe(entry.actionCount)
      expect(Object.keys(metadata.triggers).length, `${integrationName} trigger count`).toBe(entry.triggerCount)
    }
  })

  it('loads representative Node/Docker runtime implementations without execution', async () => {
    const httpAction = await getIntegrationAction('http', 'send_request')
    expect(httpAction?.run).toBeInstanceOf(Function)

    const sharePointAction = await getIntegrationAction('microsoft-sharepoint', 'microsoft_sharepoint_find_site')
    expect(sharePointAction?.run).toBeInstanceOf(Function)

    const smtpAction = await getIntegrationAction('smtp', 'send-email')
    expect(smtpAction?.run).toBeInstanceOf(Function)

    const imapTrigger = await getIntegrationTrigger('imap', 'new_email')
    expect(imapTrigger?.run).toBeInstanceOf(Function)

    const sftpAction = await getIntegrationAction('sftp', 'listFolderContents')
    expect(sftpAction?.run).toBeInstanceOf(Function)

    const postgresAction = await getIntegrationAction('postgres', 'run-query')
    expect(postgresAction?.run).toBeInstanceOf(Function)

    const mysqlAction = await getIntegrationAction('mysql', 'execute_query')
    expect(mysqlAction?.run).toBeInstanceOf(Function)

    const rabbitMqTrigger = await getIntegrationTrigger('rabbitmq', 'messageReceived')
    expect(rabbitMqTrigger?.run).toBeInstanceOf(Function)

    registerEmbeddedIntegrations({ 'zoho-mail': zohoMail })
    const zohoMailAction = await getIntegrationAction('zoho-mail', 'send_email')
    expect(zohoMailAction?.run).toBeInstanceOf(Function)

    registerEmbeddedIntegrations({ odoo })
    const odooAction = await getIntegrationAction('odoo', 'get_records')
    expect(odooAction?.run).toBeInstanceOf(Function)

    registerEmbeddedIntegrations({ elevenlabs })
    const elevenLabsAction = await getIntegrationAction('elevenlabs', 'elevenlabs-text-to-speech')
    expect(elevenLabsAction?.run).toBeInstanceOf(Function)

    registerEmbeddedIntegrations({ graphql })
    const graphQlAction = await getIntegrationAction('graphql', 'send_request')
    expect(graphQlAction?.run).toBeInstanceOf(Function)

    registerEmbeddedIntegrations({ docusign })
    const docusignAction = await getIntegrationAction('docusign', 'listEnvelopes')
    expect(docusignAction?.run).toBeInstanceOf(Function)

    registerEmbeddedIntegrations({ mailchimp })
    const mailchimpAction = await getIntegrationAction('mailchimp', 'add_member_to_list')
    expect(mailchimpAction?.run).toBeInstanceOf(Function)

    const sharePointMetadata = await getIntegrationMetadata('microsoft-sharepoint')
    expect(Object.keys(sharePointMetadata!.actions)).toHaveLength(16)
    expect(Object.keys(sharePointMetadata!.triggers)).toHaveLength(8)
  })

  it('registers custom embedded integrations eagerly in Node and lazily in Cloudflare', () => {
    const nodeEntry = readFileSync(new URL('../../src/entry/node.ts', import.meta.url), 'utf8')
    const executionEntryUrl = new URL('../../../workers/execution/src/index.ts', import.meta.url)
    const executionEntry = readFileSync(executionEntryUrl, 'utf8')
    const handlerImport = executionEntry.match(/import\(['"](\.\/handler)['"]\)/)
    const executionHandler = handlerImport
      ? readFileSync(new URL(`${handlerImport[1]}.ts`, executionEntryUrl), 'utf8')
      : executionEntry
    const customEmbedded = readFileSync(new URL('../../../packages/core/src/integrations/custom-embedded.ts', import.meta.url), 'utf8')
    const customLoaders = readFileSync(new URL('../../../packages/core/src/integrations/custom-loaders.ts', import.meta.url), 'utf8')

    expect(nodeEntry).toContain('registerEmbeddedIntegrations(CUSTOM_EMBEDDED_INTEGRATIONS)')
    expect(executionHandler).toContain('registerEmbeddedIntegrationLoaders(CUSTOM_EMBEDDED_INTEGRATION_LOADERS)')
    expect(executionHandler).not.toContain('CUSTOM_EMBEDDED_INTEGRATIONS')
    expect(customEmbedded).toContain('mongodb')
    expect(customEmbedded).toContain('snowflake')
    expect(customEmbedded).toContain('odoo')
    expect(customEmbedded).toContain('mailchimp')
    expect(customEmbedded).toContain('deepseek')
    expect(customLoaders).toContain("'mongodb'")
    expect(customLoaders).toContain("'snowflake'")
    expect(customLoaders).toContain("'odoo'")
    expect(customLoaders).toContain("'mailchimp'")
    expect(customLoaders).toContain("'deepseek'")
  })
})
