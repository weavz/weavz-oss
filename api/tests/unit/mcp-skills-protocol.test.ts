import { describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@weavz/core/db'
import { handleMcpRequest } from '../../src/lib/mcp/protocol'
import { createMockRuntime } from '../helpers'

const ids = {
  orgId: 'skills-protocol-org',
  workspaceId: '11111111-1111-4111-8111-111111111111',
  endUserId: '22222222-2222-4222-8222-222222222222',
}
function fixture(mode = 'CODE', bound = true) {
  const runtime = createMockRuntime()
  const query = Object.assign(Promise.resolve([]), {
    from() { return this }, where() { return this }, orderBy() { return this },
  })
  const select = vi.fn(() => query)
  const db = { select } as any
  runtime.db = db
  const server = { id: '33333333-3333-4333-8333-333333333333', ...ids,
    endUserId: bound ? ids.endUserId : null, mode, settings: {} } as McpServer
  return { runtime, db, server, select }
}

describe('Skills at the MCP protocol boundary', () => {
  for (const mode of ['CODE', 'TOOLS']) {
    it(`${mode} advertises Skills only for an end-user-scoped server with tools permission`, async () => {
      const { db, runtime, server } = fixture(mode)
      const request = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
      const allowed: any = await handleMcpRequest(db, runtime, server, request, { mcpScopes: ['mcp:tools'] })
      const skills = allowed.result.tools.filter((tool: any) => tool.name.endsWith('_skill') || tool.name === 'weavz_search_skills')
      expect(skills.map((tool: any) => tool.name))
        .toEqual(['weavz_search_skills', 'weavz_read_skill', 'weavz_save_skill', 'weavz_delete_skill'])
      for (const tool of skills) {
        expect(tool.title).toEqual(expect.any(String))
        expect(tool.title.trim().length).toBeGreaterThan(0)
        expect(tool.annotations.title).toBe(tool.title)
        for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) {
          expect(typeof tool.annotations[hint]).toBe('boolean')
        }
      }
      const codeOnly: any = await handleMcpRequest(db, runtime, server, request, { mcpScopes: ['mcp:code'] })
      expect(codeOnly.result.tools.some((tool: any) => tool.name.includes('skill'))).toBe(false)
      const unbound: any = await handleMcpRequest(db, runtime, { ...server, endUserId: null }, request)
      expect(unbound.result.tools.some((tool: any) => tool.name.includes('skill'))).toBe(false)
    })
  }

  it('rejects a hidden tool call without tools permission before any database access', async () => {
    const { db, runtime, server, select } = fixture()
    const response: any = await handleMcpRequest(db, runtime, server,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'weavz_read_skill', arguments: { skillId: ids.endUserId } } },
      { mcpScopes: ['mcp:code'] })
    expect(response.result.isError).toBe(true)
    expect(response.result.content[0].text).toContain('mcp:tools')
    expect(select).not.toHaveBeenCalled()
  })

  it('rejects an identity override through the real adapter before any database access', async () => {
    const { db, runtime, server, select } = fixture()
    const response: any = await handleMcpRequest(db, runtime, server,
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'weavz_search_skills', arguments: { endUserId: 'another-user', workspaceId: 'another-workspace' } } },
      { mcpScopes: ['mcp:tools'] })
    expect(response.result.isError).toBe(true)
    expect(response.result.structuredContent.code).toBe('VALIDATION_ERROR')
    expect(select).not.toHaveBeenCalled()
  })
})
