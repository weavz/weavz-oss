import type { Runtime } from '@weavz/core/providers'
import type { DecryptedConnection } from '@weavz/core/connections'

/**
 * Shard Callback Registry
 *
 * Stores short-lived tokens for shard workers to call back to the execution
 * worker for operations that require platform access (file writes, token refresh).
 * Same pattern as sandbox/callback-registry.ts but with simpler context.
 */

interface ShardCallbackContext {
  runtime: Runtime
  auth: DecryptedConnection | null
  orgId: string
  workspaceId?: string | null
  endUserId?: string | null
  integrationName: string
  createdAt: number
}

const callbacks = new Map<string, ShardCallbackContext>()
const TTL_MS = 5 * 60 * 1000 // 5 minutes

function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function registerShardCallback(ctx: ShardCallbackContext): string {
  // Clean up expired tokens
  const now = Date.now()
  for (const [token, entry] of callbacks) {
    if (now - entry.createdAt > TTL_MS) {
      callbacks.delete(token)
    }
  }

  const token = generateToken()
  callbacks.set(token, ctx)
  return token
}

export function getShardCallback(token: string | undefined): ShardCallbackContext | null {
  if (!token) return null
  const ctx = callbacks.get(token)
  if (!ctx) return null

  // Check TTL
  if (Date.now() - ctx.createdAt > TTL_MS) {
    callbacks.delete(token)
    return null
  }

  return ctx
}

export function removeShardCallback(token: string): void {
  callbacks.delete(token)
}
