import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const __dirname = dirname(fileURLToPath(import.meta.url))
const specPath = join(__dirname, '..', '..', 'openapi.yaml')

describe('public OpenAPI boundary', () => {
  it('does not expose dashboard-only organization, billing, auth, playground, or internal routes', () => {
    const spec = parse(readFileSync(specPath, 'utf8')) as {
      tags?: Array<{ name: string }>
      components?: { schemas?: Record<string, unknown> }
      paths?: Record<string, unknown>
    }

    const tags = spec.tags?.map(tag => tag.name) ?? []
    for (const tag of [
      'Members',
      'Workspace Members',
      'Billing',
      'Organizations',
      'Auth',
      'Playground',
      'Internal',
      'Activity',
      'OAuth Apps',
      'Webhook Secrets',
    ]) {
      expect(tags).not.toContain(tag)
    }

    for (const schemaName of ['Member', 'Invitation', 'WorkspaceMember', 'Subscription', 'BillingPlan']) {
      expect(spec.components?.schemas?.[schemaName]).toBeUndefined()
    }

    const exactDeniedPaths = [
      '/api/v1/members',
      '/api/v1/members/{id}',
      '/api/v1/members/invite',
      '/api/v1/members/invitations',
      '/api/v1/members/invitations/{invitationId}',
      '/api/v1/members/invitations/{invitationId}/accept',
      '/api/v1/workspace-members',
      '/api/v1/workspace-members/{id}',
      '/api/v1/orgs/{id}',
      '/api/v1/auth/session',
      '/api/v1/playground/transcribe',
      '/api/v1/activity',
      '/api/v1/oauth-apps',
      '/api/v1/oauth-apps/available/{integrationName}',
      '/api/v1/oauth-apps/{id}',
      '/api/v1/webhook-secrets',
      '/api/v1/webhook-secrets/{id}',
    ]

    for (const path of exactDeniedPaths) {
      expect(spec.paths?.[path]).toBeUndefined()
    }

    for (const path of Object.keys(spec.paths ?? {})) {
      expect(path.startsWith('/api/internal/')).toBe(false)
      expect(path.startsWith('/api/v1/internal/')).toBe(false)
      expect(path.startsWith('/api/v1/billing/')).toBe(false)
      expect(path.startsWith('/api/v1/auth/')).toBe(false)
      expect(path.startsWith('/api/v1/playground/')).toBe(false)
      expect(path.startsWith('/api/v1/oauth-apps')).toBe(false)
      expect(path.startsWith('/api/v1/webhook-secrets')).toBe(false)
      expect(path).not.toBe('/api/v1/activity')
    }
  })
})
