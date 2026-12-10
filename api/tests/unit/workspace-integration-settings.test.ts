import { describe, expect, it } from 'vitest'
import {
  localBrowserSettingsFromWorkspaceSettings,
  normalizeWorkspaceIntegrationSettings,
} from '@weavz/core/workspace-integration-settings'

describe('workspace integration local browser settings', () => {
  it('defaults new Local Browser for Agents integrations to Chrome extension runtime', () => {
    expect(normalizeWorkspaceIntegrationSettings('agent-local-browser-control', undefined)).toEqual({
      persistence: { scope: 'end_user' },
      localBrowser: { runtime: 'chrome_extension' },
    })
  })

  it('preserves managed profile runtime for migrated integrations', () => {
    expect(normalizeWorkspaceIntegrationSettings('agent-local-browser-control', {
      persistence: { scope: 'workspace' },
      localBrowser: { runtime: 'managed_profile' },
    })).toEqual({
      persistence: { scope: 'workspace' },
      localBrowser: { runtime: 'managed_profile' },
    })
  })

  it('normalizes unknown local browser runtime values back to Chrome extension', () => {
    expect(localBrowserSettingsFromWorkspaceSettings({
      localBrowser: { runtime: 'local_chrome' },
    })).toEqual({ runtime: 'chrome_extension' })
  })

  it('rejects local browser settings on other integrations', () => {
    expect(() => normalizeWorkspaceIntegrationSettings('agent-browser', {
      localBrowser: { runtime: 'chrome_extension' },
    })).toThrow('settings.localBrowser is only supported for the Local Browser for Agents integration')
  })

  it('supports persistence for Agent Browser Stealth without local browser runtime settings', () => {
    expect(normalizeWorkspaceIntegrationSettings('agent-browser-stealth', undefined)).toEqual({
      persistence: { scope: 'end_user' },
    })
    expect(normalizeWorkspaceIntegrationSettings('agent-browser-stealth', {
      persistence: { scope: 'workspace' },
    })).toEqual({
      persistence: { scope: 'workspace' },
    })
    expect(() => normalizeWorkspaceIntegrationSettings('agent-browser-stealth', {
      localBrowser: { runtime: 'chrome_extension' },
    })).toThrow('settings.localBrowser is only supported for the Local Browser for Agents integration')
  })

  it('supports persistence for Agent Browser Stealth AI without local browser runtime settings', () => {
    expect(normalizeWorkspaceIntegrationSettings('agent-browser-stealth-ai', undefined)).toEqual({
      persistence: { scope: 'end_user' },
    })
    expect(normalizeWorkspaceIntegrationSettings('agent-browser-stealth-ai', {
      persistence: { scope: 'external', externalId: 'shared stealth profile' },
    })).toEqual({
      persistence: { scope: 'external', externalId: 'shared stealth profile' },
    })
    expect(() => normalizeWorkspaceIntegrationSettings('agent-browser-stealth-ai', {
      localBrowser: { runtime: 'chrome_extension' },
    })).toThrow('settings.localBrowser is only supported for the Local Browser for Agents integration')
  })
})
