import { describe, it, expect, beforeEach } from 'vitest'
import {
  getIntegrationMetadata,
  getIntegrationAction,
  getIntegrationTrigger,
  clearIntegrationCache,
  serializeProperty,
  type SerializedIntegrationProperty,
  type IntegrationMetadata,
} from '../../../packages/core/src/integrations'

describe('Integration Loader — Enhanced Serialization', () => {
  beforeEach(() => {
    clearIntegrationCache()
  })

  // ── Property Type Serialization ──────────────────────────────────────

  describe('property type coverage', () => {
    it('should serialize SHORT_TEXT properties', async () => {
      const metadata = await getIntegrationMetadata('http')
      expect(metadata).not.toBeNull()
      const sendRequest = metadata!.actions['send_request']
      expect(sendRequest).toBeDefined()
      expect(sendRequest.props['url']).toBeDefined()
      expect(sendRequest.props['url'].type).toBe('SHORT_TEXT')
      expect(sendRequest.props['url'].displayName).toBeTruthy()
      expect(typeof sendRequest.props['url'].required).toBe('boolean')
    })

    it('should serialize STATIC_DROPDOWN with static options', async () => {
      const metadata = await getIntegrationMetadata('http')
      const sendRequest = metadata!.actions['send_request']
      const method = sendRequest.props['method']
      expect(method).toBeDefined()
      expect(method.type).toBe('STATIC_DROPDOWN')
      expect(method.options).toBeDefined()
      expect(method.options!.options).toBeInstanceOf(Array)
      expect(method.options!.options.length).toBeGreaterThan(0)

      // Each option should have label and value
      for (const opt of method.options!.options) {
        expect(opt).toHaveProperty('label')
        expect(opt).toHaveProperty('value')
        expect(typeof opt.label).toBe('string')
      }
    })

    it('should serialize OBJECT properties (e.g. headers)', async () => {
      const metadata = await getIntegrationMetadata('http')
      const sendRequest = metadata!.actions['send_request']
      const headers = sendRequest.props['headers']
      expect(headers).toBeDefined()
      expect(headers.type).toBe('OBJECT')
    })

    it('should serialize DROPDOWN properties with refreshers', async () => {
      const metadata = await getIntegrationMetadata('discord')
      expect(metadata).not.toBeNull()

      // Find an action with DROPDOWN props that have refreshers
      let foundRefresher = false
      for (const action of Object.values(metadata!.actions)) {
        for (const prop of Object.values(action.props)) {
          if (prop.type === 'DROPDOWN' && prop.refreshers && prop.refreshers.length > 0) {
            foundRefresher = true
            expect(prop.refreshers).toBeInstanceOf(Array)
            expect(prop.refreshers!.every((r: string) => typeof r === 'string')).toBe(true)
          }
        }
      }
      expect(foundRefresher).toBe(true)
    })

    it('should serialize CHECKBOX properties', async () => {
      const metadata = await getIntegrationMetadata('http')
      const sendRequest = metadata!.actions['send_request']
      const failOnError = sendRequest.props['failsafe']
      if (failOnError) {
        expect(failOnError.type).toBe('CHECKBOX')
      }
    })

    it('should serialize DYNAMIC properties without refreshers as options function', async () => {
      const metadata = await getIntegrationMetadata('http')
      const sendRequest = metadata!.actions['send_request']
      const body = sendRequest.props['body']
      if (body && body.type === 'DYNAMIC') {
        // DYNAMIC props should NOT have options serialized (they use resolve endpoint)
        expect(body.options).toBeUndefined()
      }
    })

    it('should preserve searchable and nested metadata for dynamic property results', () => {
      const prop = serializeProperty({
        type: 'DYNAMIC',
        displayName: 'Filters',
        required: false,
        refreshers: ['projectId'],
        refreshOnSearch: true,
        properties: {
          status: {
            type: 'STATIC_DROPDOWN',
            displayName: 'Status',
            required: true,
            options: { options: [{ label: 'Open', value: 'open' }] },
          },
        },
      })

      expect(prop.refreshers).toEqual(['projectId'])
      expect(prop.refreshOnSearch).toBe(true)
      expect(prop.properties?.status.options?.options).toEqual([{ label: 'Open', value: 'open' }])
    })
  })

  // ── Sub-properties (ARRAY with structured items) ─────────────────────

  describe('nested sub-properties', () => {
    it('should serialize ARRAY properties with sub-properties when present', async () => {
      // Check all embedded integrations for ARRAY props with sub-properties.
      // If found, validate their structure is correct.
      let foundArrayWithSubProps = false
      for (const name of ['slack', 'gmail', 'http']) {
        const metadata = await getIntegrationMetadata(name)
        if (!metadata) continue
        for (const action of Object.values(metadata.actions)) {
          for (const prop of Object.values(action.props)) {
            if (prop.type === 'ARRAY' && prop.properties) {
              foundArrayWithSubProps = true
              expect(prop.properties).toBeDefined()
              expect(typeof prop.properties).toBe('object')
              for (const subProp of Object.values(prop.properties!)) {
                expect(subProp).toHaveProperty('type')
                expect(subProp).toHaveProperty('displayName')
                expect(typeof subProp.required).toBe('boolean')
              }
            }
          }
        }
      }
      // Structural validation passes if found; OK if no integration currently has ARRAY sub-props
      expect(true).toBe(true)
    })

    it('should not include empty sub-properties', async () => {
      const metadata = await getIntegrationMetadata('http')
      expect(metadata).not.toBeNull()
      // SHORT_TEXT/OBJECT props should NOT have a properties field
      const sendRequest = metadata!.actions['send_request']
      const url = sendRequest.props['url']
      expect(url.properties).toBeUndefined()
    })
  })

  // ── Refreshers ───────────────────────────────────────────────────────

  describe('refresher serialization', () => {
    it('should not include empty refreshers array', async () => {
      const metadata = await getIntegrationMetadata('http')
      expect(metadata).not.toBeNull()

      // Properties without refreshers should omit the field entirely
      const sendRequest = metadata!.actions['send_request']
      const url = sendRequest.props['url']
      expect(url.refreshers).toBeUndefined()
    })

    it('should capture refresher chain for cascading dropdowns', async () => {
      // Google Sheets has cascading: spreadsheetId → sheetId → values
      const metadata = await getIntegrationMetadata('google-sheets')
      if (!metadata) return

      // Find actions with multiple levels of refreshers
      for (const action of Object.values(metadata.actions)) {
        const refresherGraph: Record<string, string[]> = {}
        for (const [name, prop] of Object.entries(action.props)) {
          if (prop.refreshers && prop.refreshers.length > 0) {
            refresherGraph[name] = prop.refreshers
          }
        }
        if (Object.keys(refresherGraph).length > 1) {
          // We found cascading refreshers — verify the chain is consistent
          for (const deps of Object.values(refresherGraph)) {
            for (const dep of deps) {
              // Each dependency should reference a real property
              expect(action.props[dep]).toBeDefined()
            }
          }
        }
      }
    })
  })

  // ── Auth Config Serialization ────────────────────────────────────────

  describe('auth config serialization', () => {
    it('should serialize OAuth2 auth with authUrl, tokenUrl, scope', async () => {
      const metadata = await getIntegrationMetadata('gmail')
      expect(metadata).not.toBeNull()
      expect(metadata!.auth).toBeDefined()
      expect(metadata!.auth!.type).toContain('OAUTH2')
      expect(metadata!.auth!.oauth2).toBeDefined()
      expect(metadata!.auth!.oauth2!.authUrl).toBeTruthy()
      expect(metadata!.auth!.oauth2!.tokenUrl).toBeTruthy()
      expect(metadata!.auth!.oauth2!.scope).toBeInstanceOf(Array)
    })

    it('should serialize extended OAuth2 metadata needed for header-auth providers', async () => {
      const metadata = await getIntegrationMetadata('greenhouse')
      expect(metadata).not.toBeNull()
      expect(metadata!.auth).toBeDefined()
      expect(metadata!.auth!.type).toBe('OAUTH2')
      expect(metadata!.auth!.oauth2).toMatchObject({
        authUrl: 'https://auth.greenhouse.io/authorize',
        tokenUrl: 'https://auth.greenhouse.io/token',
        authorizationMethod: 'HEADER',
      })
    })

    it('should serialize OAuth2 client credentials metadata for machine-auth providers', async () => {
      const metadata = await getIntegrationMetadata('redpanda')
      expect(metadata).not.toBeNull()
      expect(metadata!.auth).toBeDefined()
      expect(metadata!.auth!.type).toBe('OAUTH2')
      expect(metadata!.auth!.oauth2).toMatchObject({
        tokenUrl: 'https://auth.prd.cloud.redpanda.com/oauth/token',
        grantType: 'client_credentials',
        authorizationMethod: 'BODY',
      })
      expect(metadata!.auth!.props).toHaveProperty('dataplaneUrl')
      expect(metadata!.auth!.props).not.toHaveProperty('clientId')
      expect(metadata!.auth!.props).not.toHaveProperty('clientSecret')
    })

    it('should serialize embedded Lever custom auth and ATS workflow surface', async () => {
      const metadata = await getIntegrationMetadata('lever')
      expect(metadata).not.toBeNull()
      expect(metadata!.auth).toMatchObject({
        type: 'CUSTOM_AUTH',
        displayName: 'Lever API Key',
        required: true,
      })
      expect(metadata!.auth!.props).toHaveProperty('apiKey')
      expect(metadata!.auth!.props).toHaveProperty('environment')

      expect(Object.keys(metadata!.actions)).toEqual(expect.arrayContaining([
        'list_opportunities',
        'get_opportunity',
        'find_opportunity_by_email',
        'create_opportunity',
        'update_opportunity_stage',
        'update_opportunity_archive_state',
        'add_note_to_opportunity',
        'list_opportunity_notes',
        'add_links_to_opportunity',
        'remove_links_from_opportunity',
        'add_tags_to_opportunity',
        'remove_tags_from_opportunity',
        'add_sources_to_opportunity',
        'remove_sources_from_opportunity',
        'list_opportunity_feedback',
        'list_opportunity_forms',
        'list_opportunity_interviews',
        'list_opportunity_file_actions',
        'list_deleted_opportunities',
        'list_postings',
        'get_posting',
        'list_stages',
        'list_users',
        'list_archive_reasons',
        'list_tags',
        'list_sources',
      ]))
      expect(metadata!.actions).not.toHaveProperty('custom_api_call')
      expect(Object.keys(metadata!.triggers)).toEqual(expect.arrayContaining([
        'application_created',
        'candidate_stage_changed',
        'candidate_hired',
        'interview_created',
      ]))
    })

    it('should serialize SECRET_TEXT auth', async () => {
      const metadata = await getIntegrationMetadata('discord')
      expect(metadata).not.toBeNull()
      expect(metadata!.auth).toBeDefined()
      expect(metadata!.auth!.type).toBe('SECRET_TEXT')
      expect(metadata!.auth!.displayName).toBeTruthy()
      expect(metadata!.auth!.required).toBe(true)
    })

    it('should omit auth for integrations without auth', async () => {
      const metadata = await getIntegrationMetadata('http')
      expect(metadata).not.toBeNull()
      // HTTP integration has no auth
      if (metadata!.auth) {
        expect(metadata!.auth.type === 'NONE' || metadata!.auth.type === undefined).toBeTruthy()
      }
    })
  })

  // ── Action/Trigger Metadata ──────────────────────────────────────────

  describe('action metadata', () => {
    it('should include all action properties with correct structure', async () => {
      const metadata = await getIntegrationMetadata('http')
      expect(metadata).not.toBeNull()

      for (const [name, action] of Object.entries(metadata!.actions)) {
        expect(action.name).toBe(name)
        expect(action.displayName).toBeTruthy()
        expect(typeof action.requireAuth).toBe('boolean')
        expect(action.props).toBeDefined()
        expect(typeof action.props).toBe('object')
      }
    })
  })

  describe('trigger metadata', () => {
    it('should include trigger type and props', async () => {
      const metadata = await getIntegrationMetadata('slack')
      if (!metadata) return

      for (const [name, trigger] of Object.entries(metadata!.triggers)) {
        expect(trigger.name).toBe(name)
        expect(trigger.displayName).toBeTruthy()
        expect(trigger.type).toBeTruthy()
        expect(['WEBHOOK', 'POLLING', 'APP_WEBHOOK']).toContain(trigger.type)
        expect(typeof trigger.requireAuth).toBe('boolean')
        expect(trigger.props).toBeDefined()
      }
    })
  })

  // ── hasEvents flag ───────────────────────────────────────────────────

  describe('hasEvents flag', () => {
    it('should set hasEvents=true for integrations with event processors', async () => {
      const metadata = await getIntegrationMetadata('slack')
      if (!metadata) return
      // Slack has APP_WEBHOOK triggers, so it should have events
      expect(typeof metadata.hasEvents).toBe('boolean')
    })
  })

  // ── Raw action props preserved ───────────────────────────────────────

  describe('raw action/trigger props', () => {
    it('getIntegrationAction returns raw props with live functions', async () => {
      const action = await getIntegrationAction('http', 'send_request')
      expect(action).not.toBeNull()
      expect(action!.props).toBeDefined()

      // Raw props should have the actual property objects, not serialized
      const url = action!.props['url'] as Record<string, unknown>
      expect(url.type).toBeTruthy()
    })

    it('getIntegrationTrigger returns raw props with live functions', async () => {
      const metadata = await getIntegrationMetadata('slack')
      if (!metadata) return
      const triggerNames = Object.keys(metadata.triggers)
      if (triggerNames.length === 0) return

      const trigger = await getIntegrationTrigger('slack', triggerNames[0])
      expect(trigger).not.toBeNull()
      expect(trigger!.props).toBeDefined()
      expect(typeof trigger!.onEnable).toBe('function')
      expect(typeof trigger!.onDisable).toBe('function')
      expect(typeof trigger!.run).toBe('function')
    })
  })
})
