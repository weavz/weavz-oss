import { z } from 'zod'
import { CODE_MODE_APPROVAL_WAIT_SECONDS_MAX } from '../lib/mcp/settings'

export const INTEGRATION_ALIAS_REGEX = /^[a-z][a-z0-9_-]*$/
export const mcpAuthModeSchema = z.enum(['oauth', 'bearer', 'oauth_and_bearer'])
export const mcpEndUserAccessSchema = z.enum(['restricted', 'open'])
export const mcpServerSettingsSchema = z.object({
  codeMode: z.object({
    approvalWaitSeconds: z.number().int().min(0).max(CODE_MODE_APPROVAL_WAIT_SECONDS_MAX).optional(),
  }).strict().optional(),
  mcpApp: z.object({
    enabled: z.boolean().optional(),
  }).strict().optional(),
}).strict()

export const createMcpServerSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  workspaceId: z.string().uuid(),
  mode: z.enum(['TOOLS', 'CODE']).optional(),
  authMode: mcpAuthModeSchema.optional(),
  endUserAccess: mcpEndUserAccessSchema.optional(),
  createdBy: z.string().optional(),
  endUserId: z.string().optional(),
  settings: mcpServerSettingsSchema.optional(),
})

export const addToolSchema = z.object({
  integrationName: z.string().min(1),
  actionName: z.string().min(1),
  integrationAlias: z.string().max(64).regex(INTEGRATION_ALIAS_REGEX, 'Must be lowercase slug starting with a letter').optional(),
  toolType: z.literal('ACTION').optional(),
  connectionId: z.string().uuid().optional(),
  displayName: z.string().optional(),
  description: z.string().nullable().optional(),
  inputDefaults: z.record(z.string(), z.unknown()).optional(),
  partialIds: z.array(z.string()).optional(),
  sortOrder: z.number().optional(),
})

export const updateMcpServerSchema = z.object({
  allowWorkspaceMembers: z.boolean().optional(),
  name: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  mode: z.enum(['TOOLS', 'CODE']).optional(),
  authMode: mcpAuthModeSchema.optional(),
  endUserAccess: mcpEndUserAccessSchema.optional(),
  endUserId: z.string().nullable().optional(),
  settings: mcpServerSettingsSchema.optional(),
})

export const createMcpAccessTokenSchema = z.object({
  endUserId: z.string().min(1),
  scopes: z.array(z.string().min(1)).optional(),
  expiresIn: z.number().int().min(300).max(60 * 60 * 24 * 90).optional(),
})

export const createMcpOAuthTokenSchema = createMcpAccessTokenSchema
