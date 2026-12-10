import { z } from 'zod'
import { mcpEndUserAccessSchema } from './mcp'
import { SLUG_REGEX } from './workspaces'

export const applySetupTemplateSchema = z.object({
  workspaceName: z.string().trim().min(1, 'Workspace name is required').max(100).optional(),
  workspaceSlug: z.string()
    .min(1)
    .max(50)
    .regex(SLUG_REGEX, 'Slug must be lowercase alphanumeric characters and hyphens, starting with a letter or number')
    .optional(),
  createMcpServer: z.boolean().default(true),
  createApprovalPolicies: z.boolean().default(false),
  mcpServerName: z.string().min(1).max(100).optional(),
  endUserAccess: mcpEndUserAccessSchema.optional(),
  mcpAppEnabled: z.boolean().optional(),
  attachCreatorEndUser: z.boolean().optional(),
}).strict()
