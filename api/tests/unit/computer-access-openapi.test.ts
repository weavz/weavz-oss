import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
const spec = parse(readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8'))
const accessPath = '/api/v1/computer-sessions/{id}/access'

describe('human access public API contract', () => {
  it('publishes only the customer access operation and keeps data planes and callbacks private', () => {
    expect(Object.keys(spec.paths).filter(path => path.includes('computer-session'))).toEqual([accessPath])
    expect(Object.keys(spec.paths[accessPath])).toEqual(['post'])
    const customerPrefix = /^\/api\/v1\/(?:integrations|connections|actions|approval-policies|approvals|api-keys|triggers|mcp|workspaces|end-users|skills|partials|connect)(?:\/|$)/
    for (const path of Object.keys(spec.paths)) expect(path === accessPath || customerPrefix.test(path), path).toBe(true)
    expect(spec.security).toEqual([{ ApiKeyAuth: [] }])
    expect(spec.components.securitySchemes.ApiKeyAuth).toMatchObject({ type: 'http', scheme: 'bearer' })
  })
  it('requires customer workspace and external identity and accurately bounds the human link', () => {
    const input = spec.components.schemas.ComputerSessionAccessInput
    expect(input.required).toEqual(['workspaceId', 'endUserId', 'role'])
    expect(input.properties.workspaceId.format).toBe('uuid')
    expect(input.properties.endUserId.format).toBeUndefined()
    expect(input.properties.endUserId.description).toContain('external')
    expect(input.properties.role.enum).toEqual(['watch', 'control'])
    expect(input.properties.ttlSeconds).toMatchObject({ type: 'integer', minimum: 1, maximum: 300 })
    expect(input.properties.frameOrigin.description).toContain('Exact HTTPS origin')
    const response = spec.components.schemas.ComputerSessionAccess
    expect(response.required).toEqual(['sessionId', 'role', 'viewerUrl', 'expiresAt'])
    expect(response.properties.viewerUrl.description).toContain('sensitive access capability in its fragment')
    expect(response.properties.frameOrigin.description).toContain('Canonical')
    expect(Object.keys(spec.paths[accessPath].post.responses)).toEqual(['200', '400', '401', '403', '404', '409', '429', '503'])
  })
  it('describes the actual approval pagination, nullable scope and detail authority', () => {
    const list = spec.paths['/api/v1/approvals'].get
    expect(list.parameters.find((parameter: any) => parameter.name === 'status').schema.enum).toContain('history')
    expect(list.parameters.find((parameter: any) => parameter.name === 'cursor')).toBeDefined()
    const page = list.responses['200'].content['application/json'].schema
    expect(page.required).toContain('nextCursor')
    expect(page.properties.nextCursor.type).toEqual(['string', 'null'])
    const patch = spec.paths['/api/v1/approval-policies/{id}'].patch.requestBody.content['application/json'].schema
    expect(patch.properties.workspaceId.type).toEqual(['string', 'null'])
    expect(patch.properties.approvalAccessMode.enum).toContain('hosted_link_only')
    expect(spec.components.schemas.ApprovalRequest.properties.reviewAccess.$ref).toBe('#/components/schemas/ApprovalReviewAccess')
  })
  it('resolves every local schema reference after adding the access contract', () => {
    const visit = (value: unknown) => {
      if (!value || typeof value !== 'object') return
      for (const [key, item] of Object.entries(value)) {
        if (key === '$ref' && typeof item === 'string' && item.startsWith('#/')) {
          let target: any = spec
          for (const segment of item.slice(2).split('/')) target = target?.[segment.replace(/~1/g, '/').replace(/~0/g, '~')]
          expect(target, item).toBeDefined()
        } else visit(item)
      }
    }
    visit(spec)
  })
})
