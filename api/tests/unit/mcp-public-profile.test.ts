import { generateMcpOAuthAccessToken, hashMcpOAuthAuthorizationCode, hashToken } from '../../src/lib/mcp/protocol'
import { redactSensitiveTokens } from '../../src/lib/security/redact'
import { redact } from '@weavz/core/observability'
import { describe, expect, it } from 'vitest'
import metadata from '../../../packages/core/src/integrations/integration-metadata-cache.json'
import { OPENAI_PUBLIC_ACCESS_ISSUER, OPENAI_PUBLIC_REFRESH_ISSUER, OPENAI_PUBLIC_PROFILE, OPENAI_PUBLIC_OPERATIONS, acceptsMcpAccessIssuer, acceptsMcpRefreshPrefix, isOpenaiPublicResource, publicOperation, publicOperationAnnotations, publicToolName } from '../../src/lib/mcp/public-profile'
import { publicSkillTarget, publicSkillTools } from '../../src/lib/mcp/public-skills'
import { createApprovalInputHash } from '@weavz/core/approvals'

describe('public connector immutable policy inventory', () => {
  it('contains only real operations, with explicit side-effect hints', () => {
    const catalog = metadata as Record<string, { actions: Record<string, unknown> }>
    for (const [integration, actions] of Object.entries(OPENAI_PUBLIC_OPERATIONS)) {
      for (const [action, operation] of Object.entries(actions)) {
        expect(action.length).toBeLessThanOrEqual(26)
        expect(catalog[integration]?.actions[action], `${integration}.${action}`).toBeDefined()
        const hints = publicOperationAnnotations(integration, action, action)
        expect(hints.readOnlyHint).toBe(operation.readOnly)
        expect(hints.destructiveHint).toBe(!operation.readOnly)
        for (const key of ['readOnlyHint', 'openWorldHint', 'destructiveHint'] as const) expect(typeof hints[key]).toBe('boolean')
      }
    }
  })
  it('denies unknown integrations, generic executors, transfers, trades and prototype properties', () => {
    for (const [integration, action] of [['stripe', 'create_transfer'], ['http', 'send_request'], ['advanced-code', 'run_code'], ['google-calendar', 'custom_api_call'], ['github', 'custom_api_call'], ['toString', 'get'], ['storage', 'constructor'], ['new-app', 'new-action']]) {
      expect(publicOperation(integration, action)).toBeUndefined()
    }
  })
  it('separates access/refresh authority and uses an exact resource URL', () => {
    expect(acceptsMcpAccessIssuer(OPENAI_PUBLIC_ACCESS_ISSUER)).toBe(false)
    expect(acceptsMcpAccessIssuer(OPENAI_PUBLIC_REFRESH_ISSUER, OPENAI_PUBLIC_PROFILE)).toBe(false)
    expect(acceptsMcpAccessIssuer('mcp_oauth', OPENAI_PUBLIC_PROFILE)).toBe(false)
    expect(acceptsMcpAccessIssuer(OPENAI_PUBLIC_ACCESS_ISSUER, OPENAI_PUBLIC_PROFILE)).toBe(true)
    expect(acceptsMcpAccessIssuer('mcp_oauth')).toBe(true)
    for (const suffix of ['?mode=code', '/', '#full']) expect(isOpenaiPublicResource(`https://platform.weavz.io/mcp/weavz/openai${suffix}`, 'https://platform.weavz.io')).toBe(false)
    expect(isOpenaiPublicResource('https://evil.example/mcp/weavz/openai', 'https://platform.weavz.io')).toBe(false)
  })
  it('uses opaque access/refresh prefixes rejected by legacy runtimes during rollout and rollback', () => {
    const access = generateMcpOAuthAccessToken(OPENAI_PUBLIC_PROFILE)
    expect(access).toMatch(/^mcpa_[a-f0-9]{64}$/)
    const refresh = 'mcpar_' + 'b'.repeat(64)
    for (const prefix of ['mcp_', 'mcpo_', 'mcpr_', 'wvz_']) {
      expect(access.startsWith(prefix), prefix).toBe(false)
      expect(refresh.startsWith(prefix), prefix).toBe(false)
    }
    expect(generateMcpOAuthAccessToken()).toMatch(/^mcpo_[a-f0-9]{64}$/)
    expect(acceptsMcpRefreshPrefix(OPENAI_PUBLIC_REFRESH_ISSUER, refresh)).toBe(true)
    expect(acceptsMcpRefreshPrefix(OPENAI_PUBLIC_REFRESH_ISSUER, 'mcpr_' + 'b'.repeat(64))).toBe(false)
    expect(acceptsMcpRefreshPrefix('mcp_oauth_refresh_token', refresh)).toBe(false)
    expect(acceptsMcpRefreshPrefix('mcp_openai_public_refresh_v2', refresh)).toBe(false)
    expect(acceptsMcpRefreshPrefix('mcp_oauth_refresh_token', 'mcpr_' + 'b'.repeat(64))).toBe(true)
  })
  it('keeps public authorization codes invisible to legacy raw-hash token exchanges', async () => {
    const publicCode = 'mcpac_' + 'a'.repeat(64)
    const privateCode = 'mcpc_' + 'a'.repeat(64)
    const publicHash = await hashMcpOAuthAuthorizationCode(publicCode)
    expect(publicHash).toBe(`${OPENAI_PUBLIC_PROFILE}:${await hashToken(publicCode)}`)
    expect(publicHash).not.toMatch(/^[a-f0-9]{64}$/)
    expect(publicHash).not.toBe(await hashToken(`weavz:mcp:${OPENAI_PUBLIC_PROFILE}:authorization-code:${publicCode}`))
    expect(await hashMcpOAuthAuthorizationCode(privateCode)).toBe(await hashToken(privateCode))
  })
  it('redacts both public opaque credentials in tool text and structured logs', () => {
    for (const prefix of ['mcpa_', 'mcpar_', 'mcpr_', 'mcpac_', 'mcpc_']) {
      const token = prefix + 'a'.repeat(64)
      expect(redactSensitiveTokens('Error with ' + token)).toBe('Error with [redacted]')
      expect(redact({ message: token })).toEqual({ message: '[REDACTED]' })
    }
  })
  it('separates additive Skill creation from versioned replacement', () => {
    const tools = publicSkillTools()
    expect(tools.map(tool => tool.name)).not.toContain('weavz_save_skill')
    expect(tools.find(tool => tool.name === 'weavz_create_skill')!.annotations.destructiveHint).toBe(false)
    expect(tools.find(tool => tool.name === 'weavz_update_skill')!.inputSchema.required).toContain('expectedVersion')
    expect(() => publicSkillTarget('weavz_create_skill', { skillId: 'some-skill' })).toThrow()
    expect(() => publicSkillTarget('weavz_update_skill', {})).toThrow()
  })
  it('keeps long and ambiguous aliases callable with stable unique names under 64 characters', () => {
    const tool = { sourceWorkspaceIntegrationId: '12345678-1234-4234-8234-123456789abc', integrationAlias: 'a'.repeat(64), actionName: 'get_channel_history' }
    expect(publicToolName(tool).length).toBeLessThanOrEqual(64)
    expect(publicToolName(tool)).toMatch(/^[a-zA-Z0-9_-]+$/)
    expect(publicToolName({ ...tool, sourceWorkspaceIntegrationId: '12345678-1234-4234-8234-123456789abd' })).not.toBe(publicToolName(tool))
    expect(publicToolName({ ...tool, integrationAlias: 'my__files' })).not.toBe('my__files__get_channel_history')
  })
  it('domain-separates public confirmation receipts from full MCP approval receipts', async () => {
    const context = { orgId: 'org', workspaceId: 'workspace', endUserId: 'user', source: 'mcp_tools' as const, integrationName: 'storage', actionName: 'write_file', input: { path: 'a', content: 'b' }, requestedByType: 'mcp_oauth' }
    const original = await createApprovalInputHash(context)
    expect(await createApprovalInputHash({ ...context, requestedByType: 'mcp_openai_public_v1' })).not.toBe(original)
  })
})
