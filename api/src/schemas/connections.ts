import { z } from 'zod'

export const connectionIdQuerySchema = z.string().uuid()

export const createConnectionSchema = z.object({
  type: z.enum(['SECRET_TEXT', 'BASIC_AUTH', 'CUSTOM_AUTH', 'OAUTH2', 'PLATFORM_OAUTH2']),
  externalId: z.string().min(1),
  displayName: z.string().min(1),
  integrationName: z.string().min(1),
  authMethodKey: z.string().min(1).optional(),
  workspaceId: z.string().uuid().optional(),
  endUserId: z.string().min(1).optional(),
  scope: z.enum(['ORGANIZATION', 'WORKSPACE', 'USER']).optional(),
  oauthAppId: z.string().uuid().optional(),
  secretText: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  accessToken: z.string().optional(),
  refreshToken: z.string().optional(),
  tokenType: z.string().optional(),
  expiresIn: z.number().optional(),
  scope_oauth: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
}).superRefine((connection, ctx) => {
  if ((connection.endUserId || connection.scope === 'WORKSPACE' || connection.scope === 'USER') && !connection.workspaceId) {
    ctx.addIssue({ code: 'custom', path: ['workspaceId'], message: 'workspaceId is required for workspace or end-user connections' })
  }
  if (connection.scope === 'USER' && !connection.endUserId) {
    ctx.addIssue({ code: 'custom', path: ['endUserId'], message: 'endUserId is required for USER scope' })
  }
})

export const resolveConnectionSchema = z.object({
  integrationName: z.string().min(1),
  authMethodKey: z.string().min(1).optional(),
  externalId: z.string().optional(),
  workspaceId: z.string().uuid(),
  endUserId: z.string().min(1).optional(),
})
