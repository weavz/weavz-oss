import { z } from 'zod'
import { WORKSPACE_INTEGRATION_ALIAS_REGEX } from './workspaces'

export const createPartialSchema = z.object({
  workspaceId: z.string().uuid(),
  workspaceIntegrationId: z.string().uuid().nullish(),
  integrationName: z.string().min(1),
  integrationAlias: z.string().max(64).regex(WORKSPACE_INTEGRATION_ALIAS_REGEX, 'Must be lowercase slug starting with a letter').nullish(),
  actionName: z.string().min(1).nullish(),
  triggerName: z.string().min(1).nullish(),
  name: z.string().min(1).max(100),
  description: z.string().max(500).nullish(),
  values: z.record(z.string(), z.unknown()).default({}),
  enforcedKeys: z.array(z.string()).default([]),
  isDefault: z.boolean().default(false),
}).refine((data) => !(data.actionName && data.triggerName), {
  message: 'Set either actionName or triggerName, not both',
  path: ['triggerName'],
})

export const updatePartialSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).nullable().optional(),
  values: z.record(z.string(), z.unknown()).optional(),
  enforcedKeys: z.array(z.string()).optional(),
  isDefault: z.boolean().optional(),
})

export const setPartialDefaultSchema = z.object({
  isDefault: z.boolean(),
})
