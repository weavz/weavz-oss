import { describe, expect, it } from 'vitest'
import { ConnectionType } from '@weavz/core/types'
import { scopeResolvedAuthForAction } from '../../src/lib/actions/scope-auth'

describe('scopeResolvedAuthForAction', () => {
  it('strips OAuth refresh/client secrets from resolved connection objects', () => {
    const scoped = scopeResolvedAuthForAction({
      id: 'conn_1',
      value: {
        type: ConnectionType.OAUTH2,
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        client_secret: 'client-secret',
        client_id: 'client-id',
        data: {
          accountId: 'acct_1',
          client_secret: 'nested-secret',
          nested: { client_id: 'nested-client-id', region: 'us' },
        },
        props: {
          tenant: 'tenant_1',
          client_id: 'props-client-id',
          nested: { client_secret: 'props-client-secret', baseUrl: 'https://api.example.com' },
        },
      },
    })

    expect(scoped).toEqual({
      type: ConnectionType.OAUTH2,
      access_token: 'access-token',
      token_type: undefined,
      data: { accountId: 'acct_1', nested: { region: 'us' } },
      props: { tenant: 'tenant_1', nested: { baseUrl: 'https://api.example.com' } },
    })
  })
})
