import { describe, expect, it } from 'vitest'
import { assertPublicEgressEndpoint, isBlockedIpAddress, isBlockedHostname } from '../../../workers/native-executor/egress-policy.mjs'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]
const privateLookup = async () => [{ address: '10.0.0.1', family: 4 }]

describe('native executor egress policy', () => {
  it.each([
    ['127.0.0.1'],
    ['10.0.0.1'],
    ['169.254.169.254'],
    ['::1'],
    ['fc00::1'],
  ])('blocks private or local IP address %s', (address) => {
    expect(isBlockedIpAddress(address)).toBe(true)
  })

  it.each([
    ['localhost'],
    ['service.local'],
    ['metadata.internal'],
    ['proxy'],
    ['http://127.0.0.1:8080/graphql'],
  ])('blocks local host %s', (hostname) => {
    expect(isBlockedHostname(hostname)).toBe(true)
  })

  it('rejects GraphQL target URLs and proxy hosts that resolve privately', async () => {
    await expect(assertPublicEgressEndpoint('https://safe.example.com/graphql', 'input.url', {
      lookup: privateLookup,
    })).rejects.toThrow('input.url must resolve only to public internet addresses')

    await expect(assertPublicEgressEndpoint('proxy.example.com', 'input.proxy_settings.proxy_host', {
      lookup: privateLookup,
    })).rejects.toThrow('input.proxy_settings.proxy_host must resolve only to public internet addresses')
  })

  it('allows a public DNS hostname that resolves to public addresses', async () => {
    await expect(assertPublicEgressEndpoint('https://api.example.org/graphql', 'input.url', {
      lookup: publicLookup,
    })).resolves.toBe('api.example.org')
    await expect(assertPublicEgressEndpoint('proxy.example.org', 'input.proxy_settings.proxy_host', {
      lookup: publicLookup,
    })).resolves.toBe('proxy.example.org')
  })
})
