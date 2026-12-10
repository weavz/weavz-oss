import { describe, expect, it } from 'vitest'
import type { IntegrationSummary, WorkspaceIntegration } from '../../../dashboard/src/lib/api'
import { customerConnectConfigs } from '../../../dashboard/src/lib/customer-connect-configs'

const config = (id: string, integrationName: string, connectionStrategy = 'per_user') => ({ id, integrationName, connectionStrategy } as WorkspaceIntegration)
const app = (name: string, type: string) => ({ name, auth: { type }, authOptions: [{ key: type, type }] } as IntegrationSummary)

describe('customer connection options', () => {
  it('offers only per-user configurations with confirmed account requirements', () => {
    const oauth = config('oauth', 'mail'), noAuth = config('noauth', 'files'), unknown = config('unknown', 'missing'), shared = config('shared', 'mail', 'fixed')
    const result = customerConnectConfigs([oauth, noAuth, unknown, shared], [app('mail', 'OAUTH2'), app('files', 'NONE')])
    expect(result.connectable).toEqual([oauth])
    expect(result.unknown).toEqual([unknown])
    expect(result.accountFree).toEqual([noAuth])
  })
  it('treats a loaded empty auth list as account-free', () => {
    const noAuth = { name: 'files', auth: null, authOptions: [] } as IntegrationSummary
    const files = config('files', 'files')
    const sharedFiles = config('shared-files', 'files', 'fixed')
    expect(customerConnectConfigs([files, sharedFiles], [noAuth])).toEqual({ connectable: [], unknown: [], accountFree: [files, sharedFiles] })
  })
})
