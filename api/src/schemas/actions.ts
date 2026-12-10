import { z } from 'zod'
import { WORKSPACE_INTEGRATION_ALIAS_REGEX } from './workspaces'

export const executeActionSchema = z.object({
  integrationName: z.string().min(1),
  actionName: z.string().min(1),
  input: z.record(z.string(), z.unknown()).default({}),
  connectionExternalId: z.string().optional(),
  authMethodKey: z.string().min(1).optional(),
  workspaceId: z.string().uuid(),
  workspaceIntegrationId: z.string().uuid().optional(),
  endUserId: z.string().min(1).optional(),
  integrationAlias: z.string().max(64).regex(WORKSPACE_INTEGRATION_ALIAS_REGEX, 'Must be lowercase slug starting with a letter').optional(),
  partialIds: z.array(z.string()).optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
})
