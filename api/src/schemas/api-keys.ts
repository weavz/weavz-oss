import { z } from 'zod'

export const apiKeyPermissionsSchema = z.discriminatedUnion('scope', [
  z.object({
    scope: z.literal('org'),
    approvals: z.object({ decide: z.boolean().optional() }).optional(),
  }),
  z.object({
    scope: z.literal('workspace'),
    workspaceIds: z.array(z.string().uuid()).min(1),
    approvals: z.object({ decide: z.boolean().optional() }).optional(),
  }),
])

export const createApiKeySchema = z.object({
  name: z.string().min(1),
  expiresAt: z.string().datetime().optional(),
  permissions: apiKeyPermissionsSchema.nullable().optional(),
})
