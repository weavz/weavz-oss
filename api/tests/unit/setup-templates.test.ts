import { describe, expect, it, vi } from 'vitest'
import { endUsers, mcpServers, mcpServerTools, users, workspaceIntegrations, workspaces, approvalPolicies, inputPartials } from '@weavz/core/db'
import metadataCache from '../../../packages/core/src/integrations/integration-metadata-cache.json'
import { getSetupTemplate, listSetupTemplates } from '../../src/lib/templates/definitions'
import { applySetupTemplate } from '../../src/lib/templates/apply'
import { createMockDb, createMockRuntime, createTestApp, VALID_ORG } from '../helpers'
import { SETUP_TEMPLATE_EXAMPLES } from '../../src/lib/templates/examples'
import { applySetupTemplateSchema } from '../../src/schemas/templates'

const approvalSources = new Set(['rest', 'sdk', 'mcp_tools', 'mcp_code', 'playground', 'trigger'])

describe('setup templates', () => {
  it('rejects blank workspace names and trims surrounding whitespace', () => {
    expect(applySetupTemplateSchema.safeParse({ workspaceName: '   ' }).success).toBe(false)
    expect(applySetupTemplateSchema.parse({ workspaceName: '  My workspace  ' }).workspaceName).toBe('My workspace')
  })
  it.each([undefined, false, true])('only creates optional approval rules on explicit template opt-in: %s', async createApprovalPolicies => {
    const insertedValues: unknown[] = []
    const runtime = createMockRuntime({ insertValues: insertedValues, insertResult: [{ id: 'workspace-1', name: 'Workspace', slug: 'workspace', orgId: VALID_ORG }] })
    const insert = vi.spyOn(runtime.db, 'insert')
    expect(applySetupTemplateSchema.parse({}).createApprovalPolicies).toBe(false)
    await applySetupTemplate({ orgId: VALID_ORG, runtime, template: getSetupTemplate('human-gates-demo-desk')!, createMcpServer: false, createApprovalPolicies })
    expect(insert.mock.calls.some(([table]) => table === approvalPolicies)).toBe(createApprovalPolicies === true)
    expect(insert.mock.calls.some(([table]) => table === inputPartials)).toBe(false)
  })
  it('keeps retired pure helpers out of new setup templates', () => {
    const retired = new Set(['data-transformer', 'datetime', 'hash-encode', 'code', 'sequential-thinking'])
    for (const template of listSetupTemplates()) for (const integration of template.integrations) expect(retired.has(integration.integrationName), `${template.id}:${integration.integrationName}`).toBe(false)
  })
  it('offers a concrete sample task using only apps included in every template', () => {
    const templates = listSetupTemplates()
    expect(Object.keys(SETUP_TEMPLATE_EXAMPLES).sort()).toEqual(templates.map(template => template.id).sort())
    for (const template of templates) {
      expect(template.examples?.length, template.id).toBeGreaterThan(0)
      expect(getSetupTemplate(template.id)?.examples).toEqual(template.examples)
      const aliases = new Set(template.integrations.map(integration => integration.alias))
      for (const example of template.examples ?? []) {
        expect(example.title.length).toBeGreaterThan(5)
        expect(example.prompt.length).toBeGreaterThan(30)
        expect(example.outcome.length).toBeGreaterThan(10)
        expect(example.integrationAliases.length).toBeGreaterThan(0)
        for (const alias of example.integrationAliases) expect(aliases.has(alias), `${template.id}:${alias}`).toBe(true)
      }
    }
  })

  it.each([workspaceIntegrations, mcpServers])('rolls back a partially created template when a later creation step fails', async failingTable => {
    const committed: unknown[] = []
    const runtime = createMockRuntime()
    const workspace = { id: 'template-workspace', orgId: VALID_ORG, name: 'Test workspace', slug: 'test-workspace' }
    const insert = (writes: unknown[]) => (table: unknown) => ({
      values: (value: unknown) => {
        const result = table === failingTable
          ? Promise.reject(new Error('Creation step failed'))
          : Promise.resolve(table === workspaces ? [workspace] : Array.isArray(value) ? value : [{ id: 'created-row', ...value as object }])
        if (table !== failingTable) writes.push({ table, value })
        return { returning: () => result, then: result.then.bind(result) }
      },
    })
    runtime.db.insert = vi.fn(insert(committed)) as any
    runtime.db.transaction = vi.fn(async callback => {
      const staged: unknown[] = []
      const tx = createMockDb()
      tx.insert = vi.fn(insert(staged)) as any
      const result = await callback(tx as any)
      committed.push(...staged)
      return result
    }) as any
    await expect(applySetupTemplate({
      orgId: VALID_ORG,
      userId: 'user-1',
      runtime,
      template: getSetupTemplate('human-gates-demo-desk')!,
      createMcpServer: true,
    })).rejects.toThrow('Creation step failed')
    expect(runtime.db.transaction).toHaveBeenCalledOnce()
    expect(committed).toEqual([])
    expect(runtime.db.insert).not.toHaveBeenCalled()
  })

  it('only references registered integrations and valid aliases', () => {
    const metadata = metadataCache as Record<string, unknown>
    const templates = listSetupTemplates()

    expect(templates.some(template => template.id === 'weavz-agent-starter')).toBe(true)
    expect(templates.length).toBeGreaterThanOrEqual(17)

    for (const template of templates) {
      const aliases = new Set<string>()
      expect(template.integrations.length).toBeGreaterThan(0)
      expect(template.mcp.mode).toBe('CODE')
      expect(template.mcp.authMode).toBe('oauth')

      for (const integration of template.integrations) {
        expect(metadata[integration.integrationName], `${template.id}:${integration.integrationName}`).toBeTruthy()
        expect(integration.alias).toMatch(/^[a-z][a-z0-9_-]*$/)
        expect(aliases.has(integration.alias), `${template.id}:${integration.alias}`).toBe(false)
        aliases.add(integration.alias)
      }
    }

    const connectorStarter = getSetupTemplate('weavz-agent-starter')
    expect(connectorStarter?.integrations.map(integration => integration.integrationName)).toEqual(expect.arrayContaining([
      'gmail',
      'google-calendar',
      'google-drive',
      'google-docs',
      'google-sheets',
      'slack',
      'notion',
    ]))
    expect(connectorStarter?.approvalPolicies).toBeUndefined()
  })

  it('keeps experimental browser and computer integrations out of setup templates', () => {
    const blockedIntegrations = new Set([
      'agent-browser',
      'agent-browser-ai',
      'agent-browser-stealth',
      'agent-browser-stealth-ai',
      'local-computer-control',
      'local-computer-control-agent',
      'weavz-dynamic-dashboard',
    ])

    for (const template of listSetupTemplates()) {
      for (const integration of template.integrations) {
        expect(blockedIntegrations.has(integration.integrationName), `${template.id}:${integration.integrationName}`).toBe(false)
      }
    }
  })

  it('shows useful no-gate everyday templates before approval-heavy templates', () => {
    const templates = listSetupTemplates()
    expect(templates.slice(0, 7).map(template => template.id)).toEqual([
      'weavz-agent-starter',
      'student-study-desk',
      'teacher-class-prep',
      'professor-office-desk',
      'research-workspace',
      'doctor-admin-desk',
      'employee-daily-desk',
    ])
    expect(templates.slice(0, 7).every(template => (template.approvalPolicies?.length ?? 0) === 0)).toBe(true)
    expect(templates.findIndex(template => template.id === 'human-gates-demo-desk')).toBeGreaterThan(templates.findIndex(template => template.id === 'product-ops-hub'))
  })

  it('keeps template approval policies scoped to valid integration aliases and sources', () => {
    const templates = listSetupTemplates()
    const gatedTemplates = templates.filter(template => (template.approvalPolicies?.length ?? 0) > 0)

    expect(gatedTemplates.length).toBeGreaterThanOrEqual(3)

    for (const template of gatedTemplates) {
      const aliases = new Set(template.integrations.map(integration => integration.alias))
      for (const policy of template.approvalPolicies ?? []) {
        expect(policy.name).toBeTruthy()
        expect(policy.description).toBeTruthy()
        expect(policy.sources.length).toBeGreaterThan(0)
        for (const source of policy.sources) {
          expect(approvalSources.has(source), `${template.id}:${policy.name}:${source}`).toBe(true)
        }
        for (const alias of policy.integrationAliases ?? []) {
          expect(aliases.has(alias), `${template.id}:${policy.name}:${alias}`).toBe(true)
        }
      }
    }
  })

  it('can apply the connector starter without creating Human Gates policies', async () => {
    const insertValues: unknown[] = []
    const runtime = createMockRuntime({
      insertValues,
      insertResult: [{
        id: 'workspace-1',
        orgId: VALID_ORG,
        name: 'Agent Workspace',
        slug: 'agent-workspace',
        createdAt: new Date(),
        updatedAt: new Date(),
      }],
    })
    const template = getSetupTemplate('weavz-agent-starter')

    expect(template?.approvalPolicies).toBeUndefined()
    await applySetupTemplate({
      orgId: VALID_ORG,
      userId: 'user-1',
      runtime,
      template: template!,
      createMcpServer: false,
      createApprovalPolicies: false,
    })

    const insertedIntegrations = insertValues.find((value) =>
      Array.isArray(value)
      && value.every((row) => row && typeof row === 'object' && 'integrationName' in row),
    ) as Array<{ integrationName: string; alias: string }> | undefined
    expect(insertedIntegrations?.[0]).toMatchObject({
      integrationName: 'storage',
      alias: 'files',
    })
    expect(insertedIntegrations?.[1]).toMatchObject({
      integrationName: 'kv-store',
      alias: 'state',
    })

    const insertedApprovalPolicies = insertValues.filter((value) =>
      Array.isArray(value)
      && value.some((row) =>
        row
        && typeof row === 'object'
        && 'approvalAccessMode' in row
        && 'decision' in row,
      ),
    )
    expect(insertedApprovalPolicies).toHaveLength(0)
  })

  it('can attach the dashboard creator and enable the MCP app for template-created servers', async () => {
    const insertValues: Array<{ table: unknown; value: unknown }> = []
    const workspace = {
      id: '550e8400-e29b-41d4-a716-446655442101',
      orgId: VALID_ORG,
      name: 'Agent Workspace',
      slug: 'agent-workspace',
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const creatorEndUser = {
      id: '550e8400-e29b-41d4-a716-446655442102',
      orgId: VALID_ORG,
      workspaceId: workspace.id,
      externalId: 'dashboard:user-1',
      authUserId: 'user-1',
      displayName: 'Template Owner',
      email: 'owner@example.com',
      metadata: { source: 'setup_template', templateId: 'weavz-agent-starter' },
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const server = {
      id: '550e8400-e29b-41d4-a716-446655442103',
      orgId: VALID_ORG,
      workspaceId: workspace.id,
      name: 'Weavz Agent MCP',
      description: 'Starter app, filesystem, state, and code tools for agent clients.',
      mode: 'CODE' as const,
      authMode: 'oauth' as const,
      endUserAccess: 'restricted' as const,
      bearerTokenHash: null,
      createdBy: 'user-1',
      endUserId: null,
      settings: { codeMode: { approvalWaitSeconds: 0 }, mcpApp: { enabled: true } },
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    const selectChain = () => {
      let table: unknown
      const obj: Record<string, any> = {}
      obj.from = (selectedTable: unknown) => {
        table = selectedTable
        return obj
      }
      obj.where = () => obj
      obj.limit = () => obj
      obj.orderBy = () => obj
      obj.then = (resolve: any, reject: any) => {
        const result = table === users
          ? [{ name: 'Template Owner', email: 'owner@example.com' }]
          : table === mcpServerTools
            ? [{ total: 0 }]
            : []
        return Promise.resolve(result).then(resolve, reject)
      }
      return obj
    }
    const insertChain = (table: unknown) => {
      let value: unknown
      const obj: Record<string, any> = {}
      obj.values = (nextValue: unknown) => {
        value = nextValue
        insertValues.push({ table, value })
        return obj
      }
      obj.returning = () => {
        if (table === workspaces) return Promise.resolve([workspace])
        if (table === workspaceIntegrations) return Promise.resolve(Array.isArray(value) ? value : [])
        if (table === endUsers) return Promise.resolve([creatorEndUser])
        if (table === mcpServers) return Promise.resolve([server])
        return Promise.resolve([])
      }
      obj.then = (resolve: any, reject: any) => Promise.resolve([]).then(resolve, reject)
      return obj
    }
    const runtime = {
      ...createMockRuntime(),
      db: {
        select: () => selectChain(),
        insert: (table: unknown) => insertChain(table),
        update: () => insertChain(null),
        delete: () => insertChain(null),
        execute: () => Promise.resolve([]),
        transaction: async (callback: (tx: any) => Promise<any>) => callback(runtime.db),
      } as any,
    }
    const template = getSetupTemplate('weavz-agent-starter')

    const result = await applySetupTemplate({
      orgId: VALID_ORG,
      userId: 'user-1',
      runtime,
      template: template!,
      createMcpServer: true,
      endUserAccess: 'restricted',
      mcpAppEnabled: true,
      attachCreatorEndUser: true,
      createApprovalPolicies: false,
    })

    expect(result.creatorEndUser).toMatchObject({
      id: creatorEndUser.id,
      email: 'owner@example.com',
      externalId: 'dashboard:user-1',
      type: 'member',
    })
    expect(result.mcpServer).toMatchObject({
      id: server.id,
      endUserAccess: 'restricted',
      endUserId: null,
      settings: { mcpApp: { enabled: true } },
    })
    expect(insertValues.find(entry => entry.table === endUsers)?.value).toMatchObject({
      externalId: 'dashboard:user-1',
      authUserId: 'user-1',
      email: 'owner@example.com',
    })
    expect(insertValues.find(entry => entry.table === mcpServers)?.value).toMatchObject({
      endUserAccess: 'restricted',
      endUserId: null,
      settings: { mcpApp: { enabled: true } },
    })
  })

  it('is dashboard-session only', async () => {
    const app = createTestApp(createMockRuntime())
    const res = await app.request('/api/v1/setup/templates', {
      headers: {
        'X-Service-Key': 'test-service-key-12345',
        'X-Org-ID': VALID_ORG,
      },
    })
    const json = await res.json() as any
    expect(res.status).toBe(403)
    expect(json.code).toBe('SESSION_REQUIRED')
  })
})
