import { afterEach, describe, expect, it, vi } from 'vitest'
import { apacheSuperset } from '../../../packages/core/src/integrations/apache-superset'
import { atBay } from '../../../packages/core/src/integrations/at-bay'
import { bitwarden } from '../../../packages/core/src/integrations/bitwarden'
import { bluesky } from '../../../packages/core/src/integrations/bluesky'
import { bindable } from '../../../packages/core/src/integrations/bindable'
import { coingate } from '../../../packages/core/src/integrations/coingate'
import { discourse } from '../../../packages/core/src/integrations/discourse'
import { employmentHeroPayroll } from '../../../packages/core/src/integrations/employment-hero-payroll'
import { etherscan } from '../../../packages/core/src/integrations/etherscan'
import { graphy } from '../../../packages/core/src/integrations/graphy'
import { guidewire } from '../../../packages/core/src/integrations/guidewire'
import { helius } from '../../../packages/core/src/integrations/helius'
import { insurely } from '../../../packages/core/src/integrations/insurely'
import { jamf } from '../../../packages/core/src/integrations/jamf'
import { jiraServiceManagement } from '../../../packages/core/src/integrations/jira-service-management'
import { jumia } from '../../../packages/core/src/integrations/jumia'
import { looker } from '../../../packages/core/src/integrations/looker'
import { mastodon } from '../../../packages/core/src/integrations/mastodon'
import { matrixSynapse } from '../../../packages/core/src/integrations/matrix-synapse'
import { medplum } from '../../../packages/core/src/integrations/medplum'
import { moralis } from '../../../packages/core/src/integrations/moralis'
import { moonpay } from '../../../packages/core/src/integrations/moonpay'
import { octopiaCdiscount } from '../../../packages/core/src/integrations/octopia-cdiscount'
import { onePassword } from '../../../packages/core/src/integrations/1password'
import { procurify } from '../../../packages/core/src/integrations/procurify'
import { provetCloud } from '../../../packages/core/src/integrations/provet-cloud'
import { rampNetwork } from '../../../packages/core/src/integrations/ramp-network'
import { realGeeks } from '../../../packages/core/src/integrations/real-geeks'
import { simplybookMe } from '../../../packages/core/src/integrations/simplybook-me'
import { socotra } from '../../../packages/core/src/integrations/socotra'
import { tableau } from '../../../packages/core/src/integrations/tableau'
import { transak } from '../../../packages/core/src/integrations/transak'
import { truemed } from '../../../packages/core/src/integrations/truemed'
import { normalizePublicHttpsServiceOrigin, normalizePublicHttpsServiceUrl } from '../../../packages/core/src/integrations/url-safety'
import { veriff } from '../../../packages/core/src/integrations/veriff'
import { yellowCard } from '../../../packages/core/src/integrations/yellow-card'

const originalFetch = globalThis.fetch

describe('federated integration URL safety', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    globalThis.fetch = originalFetch
  })

  it.each([
    ['bluesky', () => bluesky.getAction('get_profile')!.run({
      auth: { identifier: 'user.test', password: 'app-password', serviceUrl: 'http://127.0.0.1:8080' },
      propsValue: { actor: 'user.test' },
    })],
    ['bluesky IPv4-mapped loopback', () => bluesky.getAction('get_profile')!.run({
      auth: { identifier: 'user.test', password: 'app-password', serviceUrl: 'https://[::ffff:127.0.0.1]' },
      propsValue: { actor: 'user.test' },
    })],
    ['discourse', () => discourse.getAction('list_categories')!.run({
      auth: { siteUrl: 'https://192.168.1.10', apiKey: 'key', apiUsername: 'system' },
      propsValue: {},
    })],
    ['discourse IPv4-mapped private range', () => discourse.getAction('list_categories')!.run({
      auth: { siteUrl: 'https://[::ffff:10.0.0.1]', apiKey: 'key', apiUsername: 'system' },
      propsValue: {},
    })],
    ['mastodon', () => mastodon.getAction('list_home_timeline')!.run({
      auth: { instanceUrl: 'https://[::1]', accessToken: 'token' },
      propsValue: {},
    })],
    ['mastodon IPv4-mapped private range', () => mastodon.getAction('list_home_timeline')!.run({
      auth: { instanceUrl: 'https://[::ffff:192.168.1.1]', accessToken: 'token' },
      propsValue: {},
    })],
    ['mastodon unspecified IPv6', () => mastodon.getAction('list_home_timeline')!.run({
      auth: { instanceUrl: 'https://[::]', accessToken: 'token' },
      propsValue: {},
    })],
    ['jira-service-management local host', () => jiraServiceManagement.getAction('validate_connection')!.run({
      auth: { siteUrl: 'http://127.0.0.1:8080', email: 'user@example.com', apiToken: 'token' },
      propsValue: {},
    })],
    ['jira-service-management IPv4-mapped private range', () => jiraServiceManagement.getAction('validate_connection')!.run({
      auth: { siteUrl: 'https://[::ffff:10.0.0.1]', email: 'user@example.com', apiToken: 'token' },
      propsValue: {},
    })],
    ['jira-service-management non-Atlassian host', () => jiraServiceManagement.getAction('validate_connection')!.run({
      auth: { siteUrl: 'https://example.com', email: 'user@example.com', apiToken: 'token' },
      propsValue: {},
    })],
    ['jira-service-management path-bearing site URL', () => jiraServiceManagement.getAction('validate_connection')!.run({
      auth: { siteUrl: 'https://example.atlassian.net/wiki', email: 'user@example.com', apiToken: 'token' },
      propsValue: {},
    })],
  ])('rejects local or private %s auth URLs before fetch', async (_name, runAction) => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch

    await expect(runAction()).rejects.toThrow(/public host|https|Atlassian Cloud|must not include a path/i)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['service URL loopback IPv6', () => normalizePublicHttpsServiceUrl('https://[::1]', 'Service URL')],
    ['service URL IPv4-mapped loopback', () => normalizePublicHttpsServiceUrl('https://[::ffff:127.0.0.1]', 'Service URL')],
    ['service URL IPv4-mapped private range', () => normalizePublicHttpsServiceUrl('https://[::ffff:192.168.1.1]', 'Service URL')],
    ['service URL trailing-dot localhost', () => normalizePublicHttpsServiceUrl('https://localhost.', 'Service URL')],
    ['service URL trailing-dot local domain', () => normalizePublicHttpsServiceUrl('https://printer.local.', 'Service URL')],
    ['service origin path', () => normalizePublicHttpsServiceOrigin('https://service.example.com/api/v1', 'Service origin')],
  ])('rejects unsafe shared public HTTPS %s', (_name, normalize) => {
    expect(normalize).toThrow(/public host|private|local|only the host/)
  })

  it.each([
    ['1password IPv4-mapped loopback', () => onePassword.getAction('list_vaults')!.run({
      auth: { props: { connectServerUrl: 'https://[::ffff:127.0.0.1]', connectApiToken: 'token' } },
      propsValue: {},
    })],
    ['jamf IPv4-mapped loopback', () => jamf.getAction('list_computers')!.run({
      auth: { props: { baseUrl: 'https://[::ffff:127.0.0.1]', username: 'user', password: 'pass' } },
      propsValue: {},
    })],
    ['bitwarden IPv4-mapped private range', () => bitwarden.getAction('list_members')!.run({
      auth: { access_token: 'token', props: { apiBaseUrl: 'https://[::ffff:10.0.0.1]' } },
      propsValue: {},
    })],
    ['superset IPv6 loopback', () => apacheSuperset.getAction('validate_connection')!.run({
      auth: { props: { baseUrl: 'https://[::1]', accessToken: 'token' } },
      propsValue: {},
    })],
    ['looker IPv4-mapped private range', () => looker.getAction('validate_connection')!.run({
      auth: { props: { baseUrl: 'https://[::ffff:10.0.0.1]', keyId: 'id', keySecret: 'secret' } },
      propsValue: {},
    })],
    ['tableau unspecified IPv6', () => tableau.getAction('validate_connection')!.run({
      auth: { props: { serverUrl: 'https://[::]', personalAccessTokenName: 'name', personalAccessTokenSecret: 'secret' } },
      propsValue: {},
    })],
    ['real-geeks local override', () => realGeeks.getAction('list_users')!.run({
      auth: { props: { username: 'user', password: 'pass', baseUrl: 'http://127.0.0.1:8080' } },
      propsValue: { siteUuid: 'site-1' },
    })],
    ['etherscan local override', () => etherscan.getAction('get_gas_oracle')!.run({
      auth: { props: { apiKey: 'key', apiBaseUrl: 'http://127.0.0.1:8080' } },
      propsValue: { chainid: '1' },
    })],
    ['helius IPv4-mapped loopback', () => helius.getAction('call_read_rpc')!.run({
      auth: { props: { apiKey: 'key', rpcBaseUrl: 'https://[::ffff:127.0.0.1]' } },
      propsValue: { method: 'getSlot', params: [] },
    })],
    ['moralis IPv4-mapped private range', () => moralis.getAction('list_streams')!.run({
      auth: { props: { apiKey: 'key', streamsApiBaseUrl: 'https://[::ffff:10.0.0.1]' } },
      propsValue: {},
    })],
    ['coingate local custom base URL', () => coingate.getAction('list_orders')!.run({
      auth: { props: { apiToken: 'token', environment: 'custom', baseUrl: 'http://127.0.0.1:8080' } },
      propsValue: {},
    })],
    ['moonpay local custom base URL', () => moonpay.getAction('list_currencies')!.run({
      auth: { props: { apiKey: 'key', baseUrl: 'http://127.0.0.1:8080' } },
      propsValue: {},
    })],
    ['moonpay trailing-dot localhost custom base URL', () => moonpay.getAction('list_currencies')!.run({
      auth: { props: { apiKey: 'key', baseUrl: 'https://localhost.' } },
      propsValue: {},
    })],
    ['ramp-network IPv4-mapped custom API base URL', () => rampNetwork.getAction('list_onramp_assets')!.run({
      auth: { props: { hostApiKey: 'key', apiBaseUrl: 'https://[::ffff:127.0.0.1]' } },
      propsValue: {},
    })],
    ['ramp-network trailing-dot hosted app base URL', () => rampNetwork.getAction('build_widget_url')!.run({
      auth: { props: { hostApiKey: 'key', appBaseUrl: 'https://localhost.' } },
      propsValue: {},
    })],
    ['transak private custom API base URL', () => transak.getAction('refresh_access_token')!.run({
      auth: { props: { partnerApiKey: 'key', apiSecret: 'secret', environment: 'custom', apiBaseUrl: 'https://10.0.0.5' } },
      propsValue: {},
    })],
    ['yellow-card local custom business base URL', () => yellowCard.getAction('get_rates')!.run({
      auth: { props: { apiKey: 'key', secretKey: 'secret', environment: 'custom', businessBaseUrl: 'http://127.0.0.1:8080' } },
      propsValue: {},
    })],
    ['at-bay local API base URL', () => atBay.getAction('get_quote')!.run({
      auth: { props: { token: 'token', baseUrl: 'https://localhost.' } },
      propsValue: { quoteId: 'quote-1' },
    })],
    ['bindable local API base URL', () => bindable.getAction('create_lead')!.run({
      auth: { access_token: 'token', props: { apiBaseUrl: 'https://[::ffff:127.0.0.1]' } },
      propsValue: { body: {} },
    })],
    ['employment-hero-payroll private API base URL', () => employmentHeroPayroll.getAction('list_employees')!.run({
      auth: { props: { apiKey: 'key', baseUrl: 'https://10.0.0.5' } },
      propsValue: {},
    })],
    ['graphy local API base URL', () => graphy.getAction('list_products')!.run({
      auth: { mid: 'merchant', key: 'secret', baseUrl: 'https://localhost.' },
      propsValue: {},
    })],
    ['guidewire private API base URL', () => guidewire.getAction('get_openapi_definition')!.run({
      auth: { props: { accessToken: 'token', baseUrl: 'https://[::ffff:10.0.0.1]' } },
      propsValue: {},
    })],
    ['insurely local API base URL', () => insurely.getAction('get_companies_status')!.run({
      auth: { props: { authorizationToken: 'token', baseUrl: 'https://localhost.' } },
      propsValue: { market: 'se' },
    })],
    ['jumia private API base URL', () => jumia.getAction('list_products')!.run({
      auth: { props: { userId: 'seller@example.com', apiKey: 'secret', baseUrl: 'https://10.0.0.5' } },
      propsValue: {},
    })],
    ['matrix-synapse private homeserver URL', () => matrixSynapse.getAction('list_users')!.run({
      auth: { homeserverUrl: 'https://[::ffff:127.0.0.1]', accessToken: 'token' },
      propsValue: {},
    })],
    ['medplum local FHIR base URL', () => medplum.getAction('search_resource')!.run({
      auth: { props: { accessToken: 'token', baseUrl: 'https://localhost./fhir/R4' } },
      propsValue: { resourceType: 'Patient', status: 'active' },
    })],
    ['octopia-cdiscount private API base URL', () => octopiaCdiscount.getAction('list_orders')!.run({
      auth: { props: { accessToken: 'token', sellerId: 'seller-1', baseUrl: 'https://10.0.0.5/seller/v2' } },
      propsValue: {},
    })],
    ['procurify local API base URL', () => procurify.getAction('list_records')!.run({
      auth: { props: { accessToken: 'token', apiBaseUrl: 'https://localhost./api/v3' } },
      propsValue: { resource: 'vendors' },
    })],
    ['provet-cloud non-Provet host', () => provetCloud.getAction('list_clients')!.run({
      auth: { access_token: 'token', props: { instanceUrl: 'https://evilprovetcloud.com/54321' } },
      propsValue: {},
    })],
    ['simplybook-me private API URL', () => simplybookMe.getAction('get_event_list')!.run({
      auth: { props: { companyLogin: 'company', apiKey: 'secret', apiUrl: 'https://10.0.0.5' } },
      propsValue: {},
    })],
    ['socotra local API base URL', () => socotra.getAction('list_claims')!.run({
      auth: { props: { authorizationToken: 'token', baseUrl: 'https://localhost.' } },
      propsValue: {},
    })],
    ['truemed private API base URL', () => truemed.getAction('list_payment_sessions')!.run({
      auth: { props: { apiKey: 'key', baseUrl: 'https://[::ffff:10.0.0.1]' } },
      propsValue: {},
    })],
    ['veriff local API URL', () => veriff.getAction('create_session')!.run({
      auth: { props: { apiKey: 'key', sharedSecret: 'secret', apiUrl: 'https://localhost./v1' } },
      propsValue: { verification: { vendorData: 'order-1' } },
    })],
  ])('rejects unsafe credentialed provider URL for %s before fetch', async (_name, runAction) => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch

    await expect(runAction()).rejects.toThrow(/public host|https|private|local|Provet Cloud/i)
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
