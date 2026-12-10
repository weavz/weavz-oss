import { z } from 'zod'
import { WORKSPACE_INTEGRATION_ALIAS_REGEX } from './workspaces'

export const enableTriggerSchema = z.object({
  integrationName: z.string().min(1),
  triggerName: z.string().min(1),
  callbackUrl: z.string().url(),
  callbackHeaders: z.record(z.string(), z.string()).optional(),
  callbackMetadata: z.record(z.string(), z.unknown()).optional(),
  connectionExternalId: z.string().optional(),
  authMethodKey: z.string().min(1).optional(),
  workspaceId: z.string().uuid(),
  workspaceIntegrationId: z.string().uuid().optional(),
  integrationAlias: z.string().max(64).regex(WORKSPACE_INTEGRATION_ALIAS_REGEX, 'Must be lowercase slug starting with a letter').optional(),
  endUserId: z.string().min(1).optional(),
  simulate: z.boolean().optional(),
  pollingIntervalMinutes: z.number().int().min(1).max(1440).optional(),
  input: z.record(z.string(), z.unknown()).default({}),
  partialIds: z.array(z.string()).optional(),
})
