import { z } from 'zod'

export const connectTokenSchema = z.object({
  integrationName: z.string().min(1),
  workspaceIntegrationId: z.string().uuid().optional(),
  authMethodKey: z.string().min(1).optional(),
  connectionName: z.string().min(1),
  externalId: z.string().min(1),
  endUserId: z.string().optional(),
  workspaceId: z.string().uuid(),
  scope: z.enum(['ORGANIZATION', 'WORKSPACE', 'USER']).optional(),
  oauthAppMode: z.enum(['weavz_managed', 'custom']).optional(),
  oauthAppId: z.string().uuid().optional(),
  successRedirectUri: z.string().url().optional(),
  errorRedirectUri: z.string().url().optional(),
})
