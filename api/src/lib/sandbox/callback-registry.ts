/**
 * Callback Registry — in-memory store for sandbox execution contexts.
 *
 * When a code-mode sandbox executes user code in a CF Sandbox container,
 * the container needs to call back to the Worker to execute integration actions.
 * This registry stores request-safe execution context (server, tools, auth)
 * keyed by a one-time token so the callback endpoint can look it up.
 *
 * Module-level Map persists across requests in the same Worker isolate.
 */

import type { McpServer, McpServerTool } from '@weavz/core/db'
import type { CodeRunActionGrant, CodeRunApprovalInput } from '../mcp/code-approval-plan'

export interface ExecutionContext {
  mcpServer: McpServer
  serverTools: McpServerTool[]
  authCache: Map<string, unknown>
  source?: string
  mcpAuthMethod?: 'bearer' | 'oauth' | 'dashboard' | 'api'
  approvedPolicyIds?: string[]
  approvedCodeRunActionGrants?: CodeRunActionGrant[]
  approvedCodeRunApprovalId?: string
  codeRunCode?: string
  codeRunApprovalInput?: CodeRunApprovalInput
  createdAt: number
}

const registry = new Map<string, ExecutionContext>()

const TTL_MS = 5 * 60 * 1000 // 5 minutes

/**
 * Register an execution context and return a callback token.
 */
export function registerExecution(ctx: ExecutionContext): string {
  cleanup()
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const token = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
  registry.set(token, ctx)
  return token
}

/**
 * Look up an execution context by token.
 */
export function getExecution(token: string): ExecutionContext | undefined {
  cleanup()
  const ctx = registry.get(token)
  if (!ctx) return undefined
  if (Date.now() - ctx.createdAt > TTL_MS) {
    registry.delete(token)
    return undefined
  }
  return ctx
}

/**
 * Remove an execution context.
 */
export function removeExecution(token: string): void {
  registry.delete(token)
}

/**
 * Remove expired entries.
 */
function cleanup(): void {
  const now = Date.now()
  for (const [token, ctx] of registry) {
    if (now - ctx.createdAt > TTL_MS) {
      registry.delete(token)
    }
  }
}
