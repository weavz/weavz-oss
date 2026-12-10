import { describe, expect, it } from 'vitest'
import { createAuth } from '@weavz/core/auth'
import { createMockDb } from '../helpers'

const baseUrl = 'https://api.example.test'
function request(body: unknown) {
  const auth = createAuth(createMockDb(), {
    secret: 'synthetic-organization-metadata-secret-only',
    baseUrl, trustedOrigins: [baseUrl],
  })
  return auth.handler(new Request(`${baseUrl}/api/auth/organization/update`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: baseUrl }, body: JSON.stringify(body),
  }))
}

describe('Organization metadata mutation boundary', () => {
  it.each([{}, { spendCapCents: 0 }, { weavzDashboard: { defaultWorkspaceId: 'attacker-chosen' } }])('blocks wholesale metadata replacement through BetterAuth: %j', async metadata => {
    const response = await request({ organizationId: 'fixture-org', data: { metadata } })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'ORGANIZATION_METADATA_MANAGED' })
  })
  it('keeps ordinary organization updates on the existing authentication path', async () => {
    const response = await request({ organizationId: 'fixture-org', data: { name: 'Renamed project' } })
    expect(response.status).toBe(401)
    expect(await response.json()).not.toMatchObject({ code: 'ORGANIZATION_METADATA_MANAGED' })
  })
})
