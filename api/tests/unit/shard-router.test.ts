import { describe, expect, it } from 'vitest'
import {
  getNodeNativeUnavailableMessage,
  getShardBinding,
  isNodeNativeShardIntegration,
} from '../../src/lib/shards/shard-router'
import registryJson from '../../../packages/core/src/integrations/integration-registry.json'

type RegistryEntry = {
  packageName: string
  tier: string
}

const registry = registryJson as Record<string, RegistryEntry>

describe('shard router', () => {
  it('keeps node-native integrations out of Cloudflare shard bindings', () => {
    for (const integrationName of ['imap', 'mysql', 'postgres', 'rabbitmq', 'sftp', 'smtp']) {
      expect(isNodeNativeShardIntegration(integrationName)).toBe(true)
      expect(getShardBinding(integrationName)).toBeNull()
    }
  })

  it('keeps HTTP-backed MongoDB and Snowflake out of the native-only lane', () => {
    expect(isNodeNativeShardIntegration('mongodb')).toBe(false)
    expect(isNodeNativeShardIntegration('snowflake')).toBe(false)
    expect(getShardBinding('mongodb')).toBeNull()
    expect(getShardBinding('snowflake')).toBeNull()
  })

  it('keeps custom embedded integrations out of Cloudflare shard bindings', () => {
    for (const [integrationName, entry] of Object.entries(registry)) {
      if (entry.tier === 'embedded' && entry.packageName.startsWith('./')) {
        expect(getShardBinding(integrationName), `${integrationName} should execute from embedded registration`).toBeNull()
      }
    }
  })

  it('keeps embedded Zoho Mail out of Cloudflare shard bindings', () => {
    expect(isNodeNativeShardIntegration('zoho-mail')).toBe(false)
    expect(getShardBinding('zoho-mail')).toBeNull()
  })

  it('keeps embedded Odoo out of Cloudflare shard bindings', () => {
    expect(isNodeNativeShardIntegration('odoo')).toBe(false)
    expect(getShardBinding('odoo')).toBeNull()
  })

  it('keeps embedded ElevenLabs out of Cloudflare shard bindings', () => {
    expect(isNodeNativeShardIntegration('elevenlabs')).toBe(false)
    expect(getShardBinding('elevenlabs')).toBeNull()
  })

  it('keeps embedded GraphQL out of Cloudflare shard bindings', () => {
    expect(isNodeNativeShardIntegration('graphql')).toBe(false)
    expect(getShardBinding('graphql')).toBeNull()
  })

  it('keeps embedded Docusign out of Cloudflare shard bindings', () => {
    expect(isNodeNativeShardIntegration('docusign')).toBe(false)
    expect(getShardBinding('docusign')).toBeNull()
  })

  it('keeps embedded Mailchimp out of Cloudflare shard bindings', () => {
    expect(isNodeNativeShardIntegration('mailchimp')).toBe(false)
    expect(getShardBinding('mailchimp')).toBeNull()
  })

  it('keeps embedded DeepSeek out of Cloudflare shard bindings', () => {
    expect(registry.deepseek).toMatchObject({
      packageName: './deepseek/index',
      tier: 'embedded',
    })
    expect(isNodeNativeShardIntegration('deepseek')).toBe(false)
    expect(getShardBinding('deepseek')).toBeNull()
  })

  it('keeps Discord and Telegram Bot as local embedded integrations', () => {
    expect(registry.discord).toMatchObject({
      packageName: './discord/index',
      tier: 'embedded',
    })
    expect(registry['telegram-bot']).toMatchObject({
      packageName: './telegram-bot/index',
      tier: 'embedded',
    })
    expect(getShardBinding('discord')).toBeNull()
    expect(getShardBinding('telegram-bot')).toBeNull()
  })

  it('returns a product-visible native runtime message', () => {
    expect(getNodeNativeUnavailableMessage('imap')).toContain('native runtime')
    expect(getNodeNativeUnavailableMessage('imap')).toContain('enterprise Docker/native lane')
  })
})
