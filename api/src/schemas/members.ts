import { z } from 'zod'
import { isSafeOAuthEndpointUrl } from '@weavz/core/connections'

const oauthEndpointUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(isSafeOAuthEndpointUrl, 'OAuth endpoint URLs must be public HTTPS URLs')

export const createMemberSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(['owner', 'admin', 'member']).optional(),
})

export const updateMemberSchema = z.object({
  role: z.enum(['owner', 'admin', 'member']),
})

export const createInvitationSchema = z.object({
  email: z.string().email(),
  role: z.enum(['owner', 'admin', 'member']).optional(),
  organizationId: z.string().optional(),
})

export const createWorkspaceMemberSchema = z.object({
  workspaceId: z.string().uuid(),
  memberId: z.string().min(1),
  role: z.enum(['admin', 'member']).optional(),
})

export const webhookSecretSchema = z.object({
  integrationName: z.string().min(1),
  secret: z.string().min(1),
})

export const createOAuthAppSchema = z.object({
  integrationName: z.string().min(1),
  displayName: z.string().min(1).max(100).optional(),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  authUrl: oauthEndpointUrlSchema.optional(),
  tokenUrl: oauthEndpointUrlSchema.optional(),
  scope: z.string().optional(),
  extraParams: z.record(z.string(), z.string()).optional(),
})
