import { describe, expect, it } from 'vitest'
import {
  approvalApproverSpecSchema,
  approvalActivityTypes,
  approvalPolicyCreateSchema,
  canonicalizeApprovalValue,
  evaluateApprovalPolicies,
  buildApprovalReceiptInsert,
  buildApprovalRequestInsert,
  createApprovalInputHash,
  createApprovalInputPreview,
  generateStableApprovalLinkToken,
  approvalSpecHasWebhookApprover,
  hashApprovalLinkToken,
  hostedApprovalUrlForRequest,
  isSensitiveApprovalKey,
  normalizeApprovalAccessMode,
  verifyStableApprovalLinkToken,
} from '@weavz/core/approvals'
import { buildApprovalWebhookPayload, extractWebhookApprovers } from '../../src/lib/approvals/webhook-delivery'
import { sweepExpiredApprovals } from '../../src/lib/approvals/expiry'
import { createMockRuntime } from '../helpers'

describe('approval primitives', () => {
  describe('policy evaluator', () => {
    const baseContext = {
      orgId: 'org-1',
      workspaceId: '550e8400-e29b-41d4-a716-446655440000',
      source: 'mcp_tools' as const,
      mcpServerId: '550e8400-e29b-41d4-a716-446655440111',
      workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440222',
      integrationName: 'slack',
      integrationAlias: 'team_chat',
      actionName: 'send_channel_message',
      connectionStrategy: 'per_user' as const,
      endUserId: '550e8400-e29b-41d4-a716-446655440333',
      actionCategories: ['external_message'],
      input: { channel: 'C123', text: 'hello', amount: 150 },
    }

    it('allows execution when no policy matches', () => {
      const result = evaluateApprovalPolicies([
        {
          id: 'pol-1',
          name: 'Gmail approval',
          enabled: true,
          priority: 100,
          sources: ['mcp_tools'],
          integrationNames: ['gmail'],
          decision: 'require_approval',
        },
      ], baseContext)

      expect(result.decision).toBe('allow')
      expect(result.matches).toEqual([])
    })

    it('matches policy filters for source, alias, action, strategy, and end user mode', () => {
      const result = evaluateApprovalPolicies([
        {
          id: 'pol-1',
          name: 'External chat approval',
          enabled: true,
          priority: 100,
          sources: ['mcp_tools', 'mcp_code'],
          integrationAliases: ['team_chat'],
          actionNames: ['send_channel_message'],
          connectionStrategies: ['per_user'],
          endUserMode: 'end_user_present',
          decision: 'require_approval',
          rules: { actionCategories: ['external_message'] },
        },
      ], baseContext)

      expect(result.decision).toBe('require_approval')
      expect(result.matchedPolicy?.id).toBe('pol-1')
      expect(result.reasons).toContain('integration alias matched team_chat')
      expect(result.reasons).toContain('action category matched external_message')
    })

    it('uses priority first and strictness as a tie breaker', () => {
      const result = evaluateApprovalPolicies([
        {
          id: 'pol-notify',
          name: 'Notify',
          enabled: true,
          priority: 100,
          sources: ['mcp_tools'],
          decision: 'notify_only',
        },
        {
          id: 'pol-block',
          name: 'Block',
          enabled: true,
          priority: 100,
          sources: ['mcp_tools'],
          decision: 'block',
        },
        {
          id: 'pol-later',
          name: 'Later require',
          enabled: true,
          priority: 200,
          sources: ['mcp_tools'],
          decision: 'require_approval',
        },
      ], baseContext)

      expect(result.decision).toBe('block')
      expect(result.matchedPolicy?.id).toBe('pol-block')
    })

    it('supports numeric threshold rules', () => {
      const result = evaluateApprovalPolicies([
        {
          id: 'pol-small',
          name: 'Small amount',
          enabled: true,
          priority: 100,
          sources: ['mcp_tools'],
          decision: 'require_approval',
          rules: { amountThresholds: [{ path: 'amount', gt: 500 }] },
        },
        {
          id: 'pol-large-enough',
          name: 'Large enough',
          enabled: true,
          priority: 101,
          sources: ['mcp_tools'],
          decision: 'require_approval',
          rules: { amountThresholds: [{ path: 'amount', gte: 150 }] },
        },
      ], baseContext)

      expect(result.decision).toBe('require_approval')
      expect(result.matchedPolicy?.id).toBe('pol-large-enough')
      expect(result.reasons).toContain('amount threshold matched amount')
    })

    it('supports recipient, domain, and storage path rules', () => {
      const recipientResult = evaluateApprovalPolicies([{
        id: 'pol-recipient',
        name: 'External recipients',
        enabled: true,
        priority: 100,
        sources: ['mcp_tools'],
        decision: 'require_approval',
        rules: { recipientAllowlist: ['teammate@company.com'] },
      }], {
        ...baseContext,
        input: { to: ['teammate@company.com', 'vendor@example.com'] },
      })
      expect(recipientResult.decision).toBe('require_approval')
      expect(recipientResult.reasons).toContain('recipient outside allowlist matched')

      const domainResult = evaluateApprovalPolicies([{
        id: 'pol-domain',
        name: 'Blocked domains',
        enabled: true,
        priority: 100,
        sources: ['mcp_tools'],
        decision: 'block',
        rules: { domainDenylist: ['example.com'] },
      }], {
        ...baseContext,
        input: { callbackUrl: 'https://api.example.com/hook' },
      })
      expect(domainResult.decision).toBe('block')
      expect(domainResult.reasons).toContain('domain denylist matched')

      const storageResult = evaluateApprovalPolicies([{
        id: 'pol-storage',
        name: 'Exports',
        enabled: true,
        priority: 100,
        sources: ['mcp_tools'],
        decision: 'require_approval',
        rules: { storagePathPrefixes: ['/exports/'] },
      }], {
        ...baseContext,
        input: { path: '/exports/customers.csv' },
      })
      expect(storageResult.decision).toBe('require_approval')
      expect(storageResult.reasons).toContain('storage path prefix matched')
    })
  })

  describe('canonical approval hashing', () => {
    it('canonicalizes object keys before hashing', async () => {
      const first = await createApprovalInputHash({
        orgId: 'org-1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440000',
        source: 'rest',
        integrationName: 'slack',
        integrationAlias: 'team_chat',
        actionName: 'send_channel_message',
        partialIds: ['p2', 'p1'],
        enforcedKeys: ['teamId'],
        input: { text: 'hello', nested: { b: 2, a: 1 } },
      })
      const second = await createApprovalInputHash({
        orgId: 'org-1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440000',
        source: 'rest',
        integrationName: 'slack',
        integrationAlias: 'team_chat',
        actionName: 'send_channel_message',
        partialIds: ['p1', 'p2'],
        enforcedKeys: ['teamId'],
        input: { nested: { a: 1, b: 2 }, text: 'hello' },
      })

      expect(first).toBe(second)
      expect(first).toMatch(/^[a-f0-9]{64}$/)
    })

    it('separates approvals by action and idempotency key', async () => {
      const base = {
        orgId: 'org-1',
        source: 'mcp_tools' as const,
        integrationName: 'gmail',
        actionName: 'send_email',
        input: { to: 'person@example.com', subject: 'Hi' },
      }

      const first = await createApprovalInputHash({ ...base, idempotencyKey: 'one' })
      const second = await createApprovalInputHash({ ...base, idempotencyKey: 'two' })
      const third = await createApprovalInputHash({ ...base, actionName: 'create_draft', idempotencyKey: 'one' })

      expect(first).not.toBe(second)
      expect(first).not.toBe(third)
    })

    it('separates receipts by requester identity', async () => {
      const base = {
        orgId: 'org-1',
        source: 'rest' as const,
        integrationName: 'gmail',
        actionName: 'send_email',
        input: { to: 'person@example.com', subject: 'Hi' },
        idempotencyKey: 'same',
        requestedByType: 'api_key',
      }

      const first = await createApprovalInputHash({ ...base, requestedById: 'key-1' })
      const second = await createApprovalInputHash({ ...base, requestedById: 'key-2' })

      expect(first).not.toBe(second)
    })

    it('produces stable canonical JSON for nested values', () => {
      expect(canonicalizeApprovalValue({ z: 1, a: { d: 4, c: 3 } })).toBe('{"a":{"c":3,"d":4},"z":1}')
    })
  })

  describe('approval preview redaction', () => {
    it('redacts sensitive keys and enforced fields', () => {
      const preview = createApprovalInputPreview({
        channel: 'C123',
        text: 'Launch update',
        apiKey: 'secret-key',
        nested: {
          access_token: 'oauth-token',
          safe: 'visible',
          enforcedValue: 'hidden-by-partial',
        },
      }, {
        enforcedKeys: ['nested.enforcedValue'],
      })

      expect(preview.value).toEqual({
        channel: 'C123',
        text: 'Launch update',
        apiKey: '[REDACTED]',
        nested: {
          access_token: '[REDACTED]',
          safe: 'visible',
          enforcedValue: '[REDACTED]',
        },
      })
      expect(preview.redactedPaths).toEqual(['apiKey', 'nested.access_token', 'nested.enforcedValue'])
    })

    it('truncates large previews without failing', () => {
      const preview = createApprovalInputPreview({
        text: 'a'.repeat(20),
        items: [1, 2, 3, 4],
      }, {
        maxStringLength: 5,
        maxArrayItems: 2,
      })

      expect(preview.value).toEqual({ text: 'aaaaa...', items: [1, 2] })
      expect(preview.truncated).toBe(true)
    })

    it('redacts secret-looking values embedded in strings and URLs', () => {
      const preview = createApprovalInputPreview({
        callbackUrl: 'https://api.example.com/run?api_key=secret-token&safe=1',
        body: 'Authorization: Bearer sk-live-secret',
      })

      expect(preview.value).toEqual({
        callbackUrl: 'https://api.example.com/run?api_key=[REDACTED]&safe=1',
        body: 'Authorization: Bearer [REDACTED]',
      })
      expect(preview.redactedPaths).toEqual(['body', 'callbackUrl'])
    })

    it('detects common secret key names', () => {
      expect(isSensitiveApprovalKey('refresh_token')).toBe(true)
      expect(isSensitiveApprovalKey('clientSecret')).toBe(true)
      expect(isSensitiveApprovalKey('secretText')).toBe(true)
      expect(isSensitiveApprovalKey('tokenValue')).toBe(true)
      expect(isSensitiveApprovalKey('authToken')).toBe(true)
      expect(isSensitiveApprovalKey('monkey')).toBe(false)
    })

    it('redacts camelCase secret fields before the dashboard can render them', () => {
      const preview = createApprovalInputPreview({
        secretText: 'do-not-render',
        tokenValue: 'tok_123',
        authToken: 'bearer-ish',
        nested: {
          privateKeyPem: '-----BEGIN PRIVATE KEY-----',
          messageCount: 5,
        },
      })

      expect(preview.value).toEqual({
        secretText: '[REDACTED]',
        tokenValue: '[REDACTED]',
        authToken: '[REDACTED]',
        nested: {
          privateKeyPem: '[REDACTED]',
          messageCount: 5,
        },
      })
      expect(preview.redactedPaths).toEqual([
        'authToken',
        'nested.privateKeyPem',
        'secretText',
        'tokenValue',
      ])
    })
  })

  describe('approval schemas', () => {
    it('defines activity event names for the approval lifecycle', () => {
      expect(approvalActivityTypes).toEqual([
        'approval.requested',
        'approval.approved',
        'approval.rejected',
        'approval.canceled',
        'approval.expired',
        'approval.consumed',
        'approval.policy.created',
        'approval.policy.updated',
        'approval.policy.deleted',
      ])
    })

    it('accepts a template-style policy', () => {
      const parsed = approvalPolicyCreateSchema.parse({
        name: 'Review external sends',
        workspaceId: '550e8400-e29b-41d4-a716-446655440000',
        sources: ['rest', 'mcp_tools', 'mcp_code'],
        integrationAliases: ['team_chat'],
        actionNames: ['send_channel_message'],
        approvers: [{ type: 'org_role', roles: ['admin', 'owner'] }],
        rules: { actionCategories: ['external_message'] },
      })

      expect(parsed.decision).toBe('require_approval')
      expect(parsed.defaultOnTimeout).toBe('reject')
      expect(parsed.timeoutSeconds).toBe(3600)
      expect(parsed.approvalAccessMode).toBe('dashboard_and_hosted_link')
    })

    it('rejects invalid approver specs', () => {
      expect(() => approvalApproverSpecSchema.parse({ type: 'org_role' })).toThrow()
      expect(() => approvalApproverSpecSchema.parse({ type: 'webhook' })).toThrow()
      expect(() => approvalApproverSpecSchema.parse({ type: 'webhook', webhookUrl: 'http://localhost:3000/hook' })).toThrow()
    })
  })

  describe('approval receipts', () => {
    it('builds a pending approval request with redacted preview', async () => {
      const request = await buildApprovalRequestInsert({
        orgId: 'org-1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440000',
        source: 'rest',
        integrationName: 'slack',
        integrationAlias: 'team_chat',
        actionName: 'send_channel_message',
        connectionStrategy: 'fixed',
        partialIds: ['partial-1'],
        enforcedKeys: ['teamId'],
        input: {
          channel: 'C123',
          text: 'hello',
          teamId: 'TSECRET',
          token: 'xoxb-secret',
        },
        idempotencyKey: 'idem-1',
      }, {
        id: 'pol-1',
        name: 'Review Slack sends',
        enabled: true,
        priority: 100,
        decision: 'require_approval',
        approvers: [{ type: 'org_role', roles: ['admin'] }],
        timeoutSeconds: 600,
      }, {
        now: new Date('2026-05-14T10:00:00.000Z'),
        approvalBaseUrl: 'https://dashboard.weavz.io',
        riskReasons: ['action matched send_channel_message'],
      })

      expect(request.id).toMatch(/^apr_/)
      expect(request.policyId).toBe('pol-1')
      expect(request.inputPreview).toEqual({
        channel: 'C123',
        text: 'hello',
        teamId: '[REDACTED]',
        token: '[REDACTED]',
      })
      expect(request.redactedPaths).toEqual(['teamId', 'token'])
      expect(request.riskReasons).toEqual(['action matched send_channel_message'])
      expect(request.approvalUrl).toMatch(/^https:\/\/dashboard\.weavz\.io\/approvals\/apr_/)
      expect(request.approvalTokenHash).toBeNull()
      expect(request.approvalTokenExpiresAt).toBeNull()
      expect(request.approvalAccessMode).toBe('dashboard_and_hosted_link')
      expect(request.defaultOnTimeout).toBe('reject')
      expect(request.expiresAt).toEqual(new Date('2026-05-14T10:10:00.000Z'))
    })

    it('keeps approval link tokens hashed and separate from dashboard approval URLs', async () => {
      const token = 'apr_link_test-token'
      const request = await buildApprovalRequestInsert({
        orgId: 'org-1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440000',
        source: 'sdk',
        integrationName: 'gmail',
        actionName: 'send_email',
        input: { to: 'customer@example.com', body: 'hello' },
      }, {
        id: 'pol-1',
        name: 'Review sends',
        enabled: true,
        priority: 100,
        decision: 'require_approval',
        approvers: [{ type: 'webhook', webhookUrl: 'https://example.com/approvals' }],
        timeoutSeconds: 600,
      }, {
        now: new Date('2026-05-14T10:00:00.000Z'),
        approvalBaseUrl: 'https://dashboard.weavz.io',
        approvalLinkToken: token,
      })

      expect(request.approvalUrl).toMatch(/^https:\/\/dashboard\.weavz\.io\/approvals\/apr_/)
      expect(request.approvalUrl).not.toContain(token)
      expect(request.approvalTokenHash).toBe(await hashApprovalLinkToken(token))
      expect(request.approvalTokenExpiresAt).toEqual(request.expiresAt)
      expect(hostedApprovalUrlForRequest('https://platform.weavz.io', request.id!, token)).toBe(`https://platform.weavz.io/approve/${request.id}?token=${token}`)
      expect(approvalSpecHasWebhookApprover([{ type: 'webhook', webhookUrl: 'https://example.com/approvals' }])).toBe(true)
    })

    it('persists approval access mode on requests', async () => {
      const hostedOnly = await buildApprovalRequestInsert({
        orgId: 'org-1',
        source: 'mcp_tools',
        integrationName: 'gmail',
        actionName: 'send_email',
        input: { to: 'customer@example.com' },
      }, {
        id: 'pol-hosted',
        name: 'Hosted only',
        enabled: true,
        priority: 100,
        decision: 'require_approval',
        approvalAccessMode: 'hosted_link_only',
      }, {
        approvalBaseUrl: 'https://dashboard.weavz.io',
        hostedApprovalEnabled: true,
      })

      expect(hostedOnly.approvalAccessMode).toBe('hosted_link_only')
      expect(hostedOnly.approvalUrl).toBeNull()
      expect(hostedOnly.approvalTokenExpiresAt).toEqual(hostedOnly.expiresAt)

      const dashboardOnly = await buildApprovalRequestInsert({
        orgId: 'org-1',
        source: 'mcp_tools',
        integrationName: 'gmail',
        actionName: 'send_email',
        input: { to: 'customer@example.com' },
      }, {
        id: 'pol-dashboard',
        name: 'Dashboard only',
        enabled: true,
        priority: 100,
        decision: 'require_approval',
        approvalAccessMode: 'dashboard_only',
      }, {
        approvalBaseUrl: 'https://dashboard.weavz.io',
        hostedApprovalEnabled: true,
      })

      expect(dashboardOnly.approvalAccessMode).toBe('dashboard_only')
      expect(dashboardOnly.approvalUrl).toMatch(/^https:\/\/dashboard\.weavz\.io\/approvals\/apr_/)
      expect(dashboardOnly.approvalTokenExpiresAt).toBeNull()
    })

    it('generates stable hosted approval link tokens', async () => {
      const expiresAt = new Date('2026-05-14T10:10:00.000Z')
      const token = await generateStableApprovalLinkToken('test-secret', 'apr_stable', expiresAt)
      const again = await generateStableApprovalLinkToken('test-secret', 'apr_stable', expiresAt)

      expect(token).toBe(again)
      expect(token).toMatch(/^apr_link_v1_apr_stable\./)
      expect(await verifyStableApprovalLinkToken('test-secret', token, 'apr_stable', expiresAt, new Date('2026-05-14T10:00:00.000Z'))).toBe(true)
      expect(await verifyStableApprovalLinkToken('test-secret', token, 'apr_other', expiresAt, new Date('2026-05-14T10:00:00.000Z'))).toBe(false)
      expect(await verifyStableApprovalLinkToken('test-secret', token, 'apr_stable', expiresAt, new Date('2026-05-14T10:11:00.000Z'))).toBe(false)
      expect(normalizeApprovalAccessMode('bad-value')).toBe('dashboard_and_hosted_link')
    })

    it('builds approval webhook payloads with redacted previews only', () => {
      const request = {
        id: 'apr_123',
        policyId: '550e8400-e29b-41d4-a716-446655440444',
        orgId: 'org-1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440000',
        endUserId: null,
        source: 'rest' as const,
        status: 'pending' as const,
        mcpServerId: null,
        mcpMode: null,
        mcpAuthMode: null,
        workspaceIntegrationId: null,
        integrationName: 'slack',
        integrationAlias: 'team_chat',
        actionName: 'send_channel_message',
        connectionStrategy: 'fixed' as const,
        connectionScopeSummary: 'fixed',
        partialIds: [],
        enforcedKeys: ['token'],
        inputHash: 'a'.repeat(64),
        inputPreview: { channel: 'C123', token: '[REDACTED]' },
        redactedPaths: ['token'],
        riskScore: null,
        riskCategory: null,
        riskReasons: ['action matched send_channel_message'],
        approverSpec: [
          { type: 'webhook', webhookUrl: 'https://example.com/approvals' },
          { type: 'webhook', webhookUrl: 'https://example.com/approvals' },
        ],
        defaultOnTimeout: 'reject',
        approvalAccessMode: 'dashboard_and_hosted_link',
        approvalUrl: 'https://dashboard.weavz.io/approvals/apr_123',
        approvalTokenHash: 'hash',
        approvalTokenExpiresAt: new Date('2026-05-14T10:10:00.000Z'),
        externalCorrelationId: null,
        idempotencyKey: 'idem-1',
        requestedByType: 'api_key',
        requestedById: 'key-1',
        decidedAt: null,
        consumedAt: null,
        expiresAt: new Date('2026-05-14T10:10:00.000Z'),
        createdAt: new Date('2026-05-14T10:00:00.000Z'),
        updatedAt: new Date('2026-05-14T10:00:00.000Z'),
      }

      expect(extractWebhookApprovers(request.approverSpec)).toEqual([
        { type: 'webhook', webhookUrl: 'https://example.com/approvals' },
      ])

      const payload = buildApprovalWebhookPayload('approval.requested', request, {
        hostedApprovalUrl: 'https://platform.weavz.io/approve/apr_123?token=apr_link_token',
        apiBaseUrl: 'https://api.weavz.io',
      })

      expect(payload.approval.inputPreview).toEqual({ channel: 'C123', token: '[REDACTED]' })
      expect(payload.approval.redactedPaths).toEqual(['token'])
      expect(payload.approval.hostedApprovalUrl).toContain('apr_link_token')
      expect(payload.approval.api?.approveUrl).toBe('https://api.weavz.io/api/v1/approvals/apr_123/approve')
      expect(JSON.stringify(payload)).not.toContain('xoxb-secret')
    })

    it('extracts Code Mode batch context for approval webhooks', () => {
      const request = {
        id: 'apr_code_batch',
        policyId: '550e8400-e29b-41d4-a716-446655440444',
        orgId: 'org-1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440000',
        endUserId: null,
        source: 'mcp_code' as const,
        status: 'pending' as const,
        mcpServerId: '550e8400-e29b-41d4-a716-446655440111',
        mcpMode: 'CODE' as const,
        mcpAuthMode: 'OAUTH' as const,
        workspaceIntegrationId: null,
        integrationName: 'kv-store',
        integrationAlias: 'kv-store',
        actionName: 'put',
        connectionStrategy: 'per_user' as const,
        connectionScopeSummary: 'per_user',
        partialIds: [],
        enforcedKeys: [],
        inputHash: 'a'.repeat(64),
        inputPreview: {
          type: 'mcp_code_batch_run',
          codeRunId: 'crun_test_1',
          serverId: 'srv-1',
          serverName: 'Customer agent',
          workspaceId: '550e8400-e29b-41d4-a716-446655440000',
          codeHash: 'code-hash',
          toolSurfaceHash: 'tool-surface-hash',
          intentSummary: 'Review Code Mode run.',
          impactSummary: ['Calls kv-store.'],
          predictedTools: [{ integrationName: 'kv-store', integrationAlias: 'kv-store', actionName: 'put', namespace: 'weavz.kv_store.put', matched: true }],
          approvalRequiredTools: [{ integrationName: 'kv-store', integrationAlias: 'kv-store', actionName: 'put', namespace: 'weavz.kv_store.put', matched: true, approvalPolicyId: 'pol-1' }],
          approvalGroups: [{ approvalPolicyId: 'pol-1', approvalPolicyName: 'Review writes', approvalAccessMode: 'dashboard_and_hosted_link', tools: [] }],
          analysisConfidence: 'exact',
          dynamicSignals: [],
          externalDomains: [],
          storageIndicators: ['kv-store'],
        },
        redactedPaths: [],
        riskScore: null,
        riskCategory: null,
        riskReasons: [],
        approverSpec: [{ type: 'webhook', webhookUrl: 'https://example.com/approvals' }],
        defaultOnTimeout: 'reject' as const,
        approvalAccessMode: 'dashboard_and_hosted_link',
        approvalUrl: 'https://dashboard.weavz.io/approvals/apr_code_batch',
        approvalTokenHash: null,
        approvalTokenExpiresAt: null,
        externalCorrelationId: null,
        idempotencyKey: null,
        requestedByType: 'mcp_oauth',
        requestedById: 'srv-1',
        decidedAt: null,
        consumedAt: null,
        expiresAt: new Date('2026-05-14T10:10:00.000Z'),
        createdAt: new Date('2026-05-14T10:00:00.000Z'),
        updatedAt: new Date('2026-05-14T10:00:00.000Z'),
      }

      const payload = buildApprovalWebhookPayload('approval.requested', request, {
        apiBaseUrl: 'https://api.weavz.io',
      })

      expect(payload.approval.codeRun?.codeRunId).toBe('crun_test_1')
      expect(payload.approval.codeRun?.codeHash).toBe('code-hash')
      expect(payload.approval.codeRun?.approvalGroups).toHaveLength(1)
      expect(payload.approval.codeRun?.continuation.arguments.approvalId).toBe('apr_code_batch')
      expect(payload.approval.api?.rejectUrl).toBe('https://api.weavz.io/api/v1/approvals/apr_code_batch/reject')
    })

    it('sweeps expired pending requests and stale receipts', async () => {
      const expiredRequest = {
        id: 'apr_expired',
        policyId: null,
        orgId: 'org-1',
        workspaceId: null,
        endUserId: null,
        source: 'rest' as const,
        status: 'expired' as const,
        mcpServerId: null,
        mcpMode: null,
        mcpAuthMode: null,
        workspaceIntegrationId: null,
        integrationName: 'slack',
        integrationAlias: null,
        actionName: 'send_channel_message',
        connectionStrategy: null,
        connectionScopeSummary: null,
        partialIds: [],
        enforcedKeys: [],
        inputHash: 'a'.repeat(64),
        inputPreview: {},
        redactedPaths: [],
        riskScore: null,
        riskCategory: null,
        riskReasons: [],
        approverSpec: [],
        defaultOnTimeout: 'expire',
        approvalUrl: null,
        approvalTokenHash: null,
        approvalTokenExpiresAt: null,
        externalCorrelationId: null,
        idempotencyKey: null,
        requestedByType: 'api_key',
        requestedById: 'key-1',
        decidedAt: new Date('2026-05-14T10:00:00.000Z'),
        consumedAt: null,
        expiresAt: new Date('2026-05-14T09:59:00.000Z'),
        createdAt: new Date('2026-05-14T09:00:00.000Z'),
        updatedAt: new Date('2026-05-14T10:00:00.000Z'),
      }
      const runtime = createMockRuntime({
        selectResult: [{ ...expiredRequest, status: 'pending' }],
        updateResult: [expiredRequest],
        deleteResult: [{ id: 'apr_rcpt_1' }],
        insertValues: [],
      })

      const result = await sweepExpiredApprovals(runtime, {
        now: new Date('2026-05-14T10:00:00.000Z'),
      })

      expect(result).toEqual({ checked: 1, expired: 1, receiptsDeleted: 1 })
    })

    it('rejects timed-out requests when defaultOnTimeout is reject', async () => {
      const insertValues: unknown[] = []
      const rejectedRequest = {
        id: 'apr_timeout_reject',
        policyId: null,
        orgId: 'org-1',
        workspaceId: null,
        endUserId: null,
        source: 'rest' as const,
        status: 'rejected' as const,
        mcpServerId: null,
        mcpMode: null,
        mcpAuthMode: null,
        workspaceIntegrationId: null,
        integrationName: 'slack',
        integrationAlias: null,
        actionName: 'send_channel_message',
        connectionStrategy: null,
        connectionScopeSummary: null,
        partialIds: [],
        enforcedKeys: [],
        inputHash: 'a'.repeat(64),
        inputPreview: {},
        redactedPaths: [],
        riskScore: null,
        riskCategory: null,
        riskReasons: [],
        approverSpec: [],
        defaultOnTimeout: 'reject',
        approvalUrl: null,
        approvalTokenHash: null,
        approvalTokenExpiresAt: null,
        externalCorrelationId: null,
        idempotencyKey: null,
        requestedByType: 'api_key',
        requestedById: 'key-1',
        decidedAt: new Date('2026-05-14T10:00:00.000Z'),
        consumedAt: null,
        expiresAt: new Date('2026-05-14T09:59:00.000Z'),
        createdAt: new Date('2026-05-14T09:00:00.000Z'),
        updatedAt: new Date('2026-05-14T10:00:00.000Z'),
      }
      const runtime = createMockRuntime({
        selectResult: [{ ...rejectedRequest, status: 'pending' }],
        updateResult: [rejectedRequest],
        deleteResult: [],
        insertValues,
      })

      await sweepExpiredApprovals(runtime, {
        now: new Date('2026-05-14T10:00:00.000Z'),
      })

      expect(insertValues).toContainEqual(expect.objectContaining({
        approvalRequestId: 'apr_timeout_reject',
        decision: 'rejected',
        reason: 'Approval request timed out and was rejected automatically.',
      }))
    })

    it('builds a single-use receipt insert from an approved request', async () => {
      const request = {
        id: 'apr_123',
        policyId: '550e8400-e29b-41d4-a716-446655440444',
        orgId: 'org-1',
        workspaceId: '550e8400-e29b-41d4-a716-446655440000',
        endUserId: '550e8400-e29b-41d4-a716-446655440333',
        source: 'mcp_code' as const,
        status: 'approved' as const,
        mcpServerId: '550e8400-e29b-41d4-a716-446655440111',
        mcpMode: 'CODE' as const,
        mcpAuthMode: 'oauth' as const,
        workspaceIntegrationId: '550e8400-e29b-41d4-a716-446655440222',
        integrationName: 'gmail',
        integrationAlias: 'inbox',
        actionName: 'send_email',
        connectionStrategy: 'per_user' as const,
        connectionScopeSummary: 'end_user',
        partialIds: [],
        enforcedKeys: [],
        inputHash: 'a'.repeat(64),
        inputPreview: {},
        redactedPaths: [],
        riskScore: null,
        riskCategory: null,
        riskReasons: [],
        approverSpec: [],
        defaultOnTimeout: 'reject',
        approvalUrl: 'https://example.com/approve',
        approvalTokenHash: null,
        approvalTokenExpiresAt: null,
        externalCorrelationId: 'ticket-1',
        idempotencyKey: 'idem-1',
        requestedByType: 'mcp_oauth',
        requestedById: '550e8400-e29b-41d4-a716-446655440333',
        decidedAt: new Date('2026-05-14T10:00:00.000Z'),
        consumedAt: null,
        expiresAt: new Date('2026-05-14T11:00:00.000Z'),
        createdAt: new Date('2026-05-14T09:00:00.000Z'),
        updatedAt: new Date('2026-05-14T10:00:00.000Z'),
      }

      const receipt = await buildApprovalReceiptInsert(request, {
        actorType: 'dashboard_user',
        actorId: 'user-1',
      })

      expect(receipt).toMatchObject({
        approvalRequestId: 'apr_123',
        orgId: 'org-1',
        source: 'mcp_code',
        integrationName: 'gmail',
        integrationAlias: 'inbox',
        actionName: 'send_email',
        inputHash: 'a'.repeat(64),
        idempotencyKey: 'idem-1',
        actorType: 'dashboard_user',
        actorId: 'user-1',
      })
    })
  })
})
