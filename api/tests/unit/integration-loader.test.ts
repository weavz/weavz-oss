import { describe, it, expect } from 'vitest'
import {
  clearIntegrationCache,
  getIntegrationMetadata,
  listIntegrations,
  getIntegrationAction,
  getIntegrationTrigger,
  getIntegrationAuthConfig,
  getIntegrationAuthOptions,
  isIntegrationRegistered,
  getRegisteredIntegrations,
  registerEmbeddedIntegrationLoaders,
} from '@weavz/core/integrations'
import { CUSTOM_EMBEDDED_INTEGRATION_LOADERS } from '@weavz/core/integrations/custom-loaders'

describe('Integration Loader', () => {
  describe('getRegisteredIntegrations', () => {
    it('should return all registered integration names', () => {
      const integrations = getRegisteredIntegrations()
      expect(integrations).toContain('http')
      expect(integrations).toContain('slack')
      expect(integrations).toContain('gmail')
      expect(integrations).toContain('google-sheets')
      expect(integrations).toContain('discord')
      expect(integrations.length).toBeGreaterThanOrEqual(6)
    })
  })

  describe('isIntegrationRegistered', () => {
    it('should return true for registered integrations', () => {
      expect(isIntegrationRegistered('http')).toBe(true)
      expect(isIntegrationRegistered('gmail')).toBe(true)
    })

    it('should return false for unregistered integrations', () => {
      expect(isIntegrationRegistered('nonexistent')).toBe(false)
    })
  })

  describe('getIntegrationMetadata', () => {
    it('should load HTTP integration metadata', async () => {
      const metadata = await getIntegrationMetadata('http')
      expect(metadata).not.toBeNull()
      expect(metadata!.name).toBe('http')
      expect(metadata!.displayName).toBeTruthy()
      expect(metadata!.actions).toBeDefined()
      expect(Object.keys(metadata!.actions).length).toBeGreaterThan(0)
    })

    it('should load Gmail integration with OAuth2 auth config', async () => {
      const metadata = await getIntegrationMetadata('gmail')
      expect(metadata).not.toBeNull()
      expect(metadata!.auth).toBeDefined()
      expect(metadata!.auth!.type).toContain('OAUTH2')
      expect(metadata!.auth!.oauth2).toBeDefined()
      expect(metadata!.auth!.oauth2!.authUrl).toContain('google')
      expect(metadata!.auth!.oauth2!.tokenUrl).toContain('google')
    })

    it('should return null for unknown integrations', async () => {
      const metadata = await getIntegrationMetadata('nonexistent-integration')
      expect(metadata).toBeNull()
    })

    it('should cache integration metadata', async () => {
      const start = Date.now()
      await getIntegrationMetadata('http')
      const firstCall = Date.now() - start

      const start2 = Date.now()
      await getIntegrationMetadata('http')
      const secondCall = Date.now() - start2

      expect(secondCall).toBeLessThanOrEqual(firstCall + 5)
    })
  })

  describe('listIntegrations', () => {
    it('should return all integrations with metadata', { timeout: 60_000 }, async () => {
      const integrations = await listIntegrations()
      expect(integrations.length).toBeGreaterThanOrEqual(6)

      for (const integration of integrations) {
        expect(integration.name).toBeTruthy()
        expect(integration.displayName).toBeTruthy()
        expect(integration.actions).toBeDefined()
      }
    })

    it('should return integrations sorted by display name', async () => {
      const integrations = await listIntegrations()
      const displayNames = integrations.map((p) => p.displayName)
      const sorted = [...displayNames].sort((a, b) => a.localeCompare(b))
      expect(displayNames).toEqual(sorted)
    })
  })

  describe('getIntegrationAction', () => {
    it('should return HTTP send_request action', async () => {
      const action = await getIntegrationAction('http', 'send_request')
      expect(action).not.toBeNull()
      expect(action!.run).toBeInstanceOf(Function)
      expect(action!.props).toBeDefined()
    })

    it('should return null for unknown action', async () => {
      const action = await getIntegrationAction('http', 'nonexistent_action')
      expect(action).toBeNull()
    })

    it('should return null for unknown integration', async () => {
      const action = await getIntegrationAction('nonexistent', 'any_action')
      expect(action).toBeNull()
    })

    it('loads registered embedded integration loaders on first action use', async () => {
      clearIntegrationCache()
      let loadCount = 0
      const flagsmithLoader = CUSTOM_EMBEDDED_INTEGRATION_LOADERS.flagsmith
      expect(flagsmithLoader).toBeInstanceOf(Function)

      registerEmbeddedIntegrationLoaders({
        flagsmith: async () => {
          loadCount += 1
          return flagsmithLoader()
        },
      })

      expect(loadCount).toBe(0)
      const action = await getIntegrationAction('flagsmith', 'list_projects')
      expect(action).not.toBeNull()
      expect(action!.run).toBeInstanceOf(Function)
      expect(loadCount).toBe(1)

      await getIntegrationAction('flagsmith', 'list_projects')
      expect(loadCount).toBe(1)
    })
  })

  describe('getIntegrationTrigger', () => {
    it('should return null for unknown trigger', async () => {
      const trigger = await getIntegrationTrigger('slack', 'nonexistent')
      expect(trigger).toBeNull()
    })
  })

  describe('getIntegrationAuthConfig', () => {
    it('should return OAuth2 config for Gmail', async () => {
      const auth = await getIntegrationAuthConfig('gmail')
      expect(auth).not.toBeNull()
      expect(auth!.type).toContain('OAUTH2')
      expect(auth!.oauth2).toBeDefined()
    })

    it('should return null auth for HTTP integration', async () => {
      const auth = await getIntegrationAuthConfig('http')
      expect(auth?.type === 'NONE' || auth === null).toBe(true)
    })

    it('returns keyed auth options for ActivePieces auth arrays', async () => {
      const metadata = await getIntegrationMetadata('digital-ocean')
      const options = await getIntegrationAuthOptions('digital-ocean')
      const apiAuth = await getIntegrationAuthConfig('digital-ocean', 'api_key')
      const oauthAuth = await getIntegrationAuthConfig('digital-ocean', 'oauth2')

      expect(metadata?.authOptions.map(option => option.key)).toEqual(['oauth2', 'api_key'])
      expect(options.map(option => option.key)).toEqual(['oauth2', 'api_key'])
      expect(apiAuth?.type).toBe('SECRET_TEXT')
      expect(oauthAuth?.type).toBe('OAUTH2')
      expect(oauthAuth?.oauth2?.authUrl).toBe('https://cloud.digitalocean.com/v1/oauth/authorize')
    })
  })

  describe('A-Tier Integrations (Batch 1)', () => {
    const aTierBatch1 = [
      // Payment & Billing (6)
      'stripe', 'square', 'razorpay', 'mollie', 'lemon-squeezy', 'paywhirl',
      // CRM & Sales (7)
      'pipedrive', 'zoho-crm', 'copper', 'close', 'attio', 'freshsales', 'apollo',
      // Marketing & Email (3)
      'mailchimp', 'sendgrid', 'resend',
      // E-commerce (2)
      'woocommerce', 'bigcommerce',
      // Finance (2)
      'quickbooks', 'xero',
      // Forms (5)
      'jotform', 'tally', 'surveymonkey', 'fillout-forms', 'formstack',
      // Analytics (5)
      'posthog', 'mixpanel', 'segment', 'plausible', 'google-search-console',
    ]

    it.each(aTierBatch1)('integration %s is registered', (name) => {
      expect(isIntegrationRegistered(name)).toBe(true)
    })

    it.each(aTierBatch1)('integration %s has valid metadata', async (name) => {
      const metadata = await getIntegrationMetadata(name)
      expect(metadata).toBeDefined()
      expect(metadata).not.toBeNull()
      expect(metadata!.displayName).toBeTruthy()
      expect(metadata!.name).toBe(name)
    })
  })

  describe('A-Tier Integrations (Batch 2)', () => {
    const aTierBatch2 = [
      // Communication (5)
      'whatsapp', 'microsoft-outlook', 'microsoft-outlook-calendar', 'smtp', 'imap',
      // Productivity (10)
      'microsoft-excel-365', 'microsoft-onedrive', 'microsoft-sharepoint', 'microsoft-todo', 'microsoft-onenote',
      'confluence', 'coda', 'baserow', 'smartsheet', 'wrike',
      // Social Media (9)
      'twitter', 'linkedin', 'instagram-business', 'facebook-pages', 'facebook-leads',
      'reddit', 'youtube', 'pinterest', 'bluesky',
      // Support (5)
      'zendesk', 'freshdesk', 'help-scout', 'front', 'crisp',
    ]

    it.each(aTierBatch2)('integration %s is registered', (name) => {
      expect(isIntegrationRegistered(name)).toBe(true)
    })

    it.each(aTierBatch2)('integration %s has valid metadata', async (name) => {
      const metadata = await getIntegrationMetadata(name)
      expect(metadata).toBeDefined()
      expect(metadata).not.toBeNull()
      expect(metadata!.displayName).toBeTruthy()
      expect(metadata!.name).toBe(name)
    })

    it('should have correct active integration count', () => {
      const integrations = getRegisteredIntegrations()
      // Existing retired integrations remain resolvable but are no longer discoverable.
      expect(integrations.length).toBe(1276)
    })
  })

  describe('Wave 2 Integrations (npm)', () => {
    const wave2Npm = [
      'activecampaign', 'assemblyai', 'beehiiv', 'box', 'clockify',
      'constant-contact', 'contentful', 'convertkit', 'deepgram', 'discourse',
      'drip', 'harvest', 'mastodon', 'netlify', 'netsuite',
      'perplexity-ai', 'twitch', 'vimeo', 'webflow', 'zoho-books',
    ]

    it.each(wave2Npm)('integration %s is registered', (name) => {
      expect(isIntegrationRegistered(name)).toBe(true)
    })

    it.each(wave2Npm)('integration %s has valid metadata', async (name) => {
      const metadata = await getIntegrationMetadata(name)
      expect(metadata).toBeDefined()
      expect(metadata).not.toBeNull()
      expect(metadata!.displayName).toBeTruthy()
      expect(metadata!.name).toBe(name)
    })
  })

  describe('Wave 2 Integrations (custom)', () => {
    const wave2Custom = [
      'brevo', 'chargebee', 'cloudinary', 'freshbooks', 'ghost',
      'gong', 'hibob', 'miro', 'mistral', 'mux',
      'okta', 'outreach', 'paddle', 'pinecone', 'plaid',
      'replicate', 'rippling', 'salesloft', 'strapi', 'together-ai',
    ]

    it.each(wave2Custom)('integration %s is registered', (name) => {
      expect(isIntegrationRegistered(name)).toBe(true)
    })

    it.each(wave2Custom)('integration %s has valid metadata', async (name) => {
      const metadata = await getIntegrationMetadata(name)
      expect(metadata).toBeDefined()
      expect(metadata).not.toBeNull()
      expect(metadata!.displayName).toBeTruthy()
      expect(metadata!.name).toBe(name)
    })

    it.each(wave2Custom)('integration %s has at least one action', async (name) => {
      const metadata = await getIntegrationMetadata(name)
      expect(metadata).not.toBeNull()
      expect(Object.keys(metadata!.actions).length).toBeGreaterThan(0)
    })
  })

  describe('Integration Wave 2 Lane Batch', () => {
    const wave2LaneBatch = [
      'sanity', 'strapi', 'ghost', 'storyblok', 'webflow',
      'freshdesk', 'help-scout', 'zendesk', 'gorgias',
      'apollo', 'attio', 'close',
      'posthog', 'mixpanel', 'plausible', 'amplitude', 'customer-io',
      'datadog', 'new-relic', 'pagerduty', 'opsgenie',
      'paddle', 'chargebee', 'recurly', 'lemon-squeezy', 'adyen',
      'greenhouse', 'lever', 'ashby', 'bamboohr', 'workable',
      'postmark', 'mailgun', 'sendgrid', 'mailer-lite',
      'algolia', 'typesense', 'meilisearch', 'neon-db',
      'fillout-forms', 'acuity-scheduling', 'cal-com', 'tally', 'jotform',
    ]

    const triggerBackedWave2Integrations = [
      'freshdesk', 'help-scout', 'zendesk',
      'opsgenie', 'greenhouse', 'lever', 'bamboohr', 'fillout-forms', 'tally', 'jotform',
    ]

    it.each(wave2LaneBatch)('integration %s is registered with actions', async (name) => {
      expect(isIntegrationRegistered(name)).toBe(true)

      const metadata = await getIntegrationMetadata(name)
      expect(metadata).not.toBeNull()
      expect(metadata!.displayName).toBeTruthy()
      expect(metadata!.name).toBe(name)
      expect(Object.keys(metadata!.actions).length).toBeGreaterThan(0)
    })

    it.each(triggerBackedWave2Integrations)('integration %s exposes trigger metadata', async (name) => {
      const metadata = await getIntegrationMetadata(name)
      expect(metadata).not.toBeNull()
      expect(Object.keys(metadata!.triggers).length).toBeGreaterThan(0)
    })
  })
})
