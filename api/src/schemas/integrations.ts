import { z } from 'zod'
import { WORKSPACE_INTEGRATION_ALIAS_REGEX } from './workspaces'

export const propertyOptionsSchema = z.object({
  actionName: z.string().optional(),
  triggerName: z.string().optional(),
  propertyName: z.string().min(1),
  connectionExternalId: z.string().optional(),
  authMethodKey: z.string().min(1).optional(),
  workspaceId: z.string().uuid().optional(),
  workspaceIntegrationId: z.string().uuid().optional(),
  integrationAlias: z.string().max(64).regex(WORKSPACE_INTEGRATION_ALIAS_REGEX, 'Must be lowercase slug starting with a letter').optional(),
  endUserId: z.string().min(1).optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  partialIds: z.array(z.string()).optional(),
  searchValue: z.string().optional(),
})

export const propertyResolveSchema = z.object({
  actionName: z.string().optional(),
  triggerName: z.string().optional(),
  propertyName: z.string().min(1),
  connectionExternalId: z.string().optional(),
  authMethodKey: z.string().min(1).optional(),
  workspaceId: z.string().uuid().optional(),
  workspaceIntegrationId: z.string().uuid().optional(),
  integrationAlias: z.string().max(64).regex(WORKSPACE_INTEGRATION_ALIAS_REGEX, 'Must be lowercase slug starting with a letter').optional(),
  endUserId: z.string().min(1).optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  partialIds: z.array(z.string()).optional(),
})
