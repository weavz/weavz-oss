import { z } from 'zod'
import {
  ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS,
  ADVANCED_CODE_MAX_TIMEOUT_SECONDS,
  ADVANCED_CODE_MIN_TIMEOUT_SECONDS,
} from '@weavz/core/workspace-integration-settings'

export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]*$/

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(100),
  slug: z.string().min(1).max(50).regex(SLUG_REGEX, 'Slug must be lowercase alphanumeric characters and hyphens, starting with a letter or number').optional(),
})

export const updateWorkspaceSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  slug: z.string().min(1).max(50).regex(SLUG_REGEX, 'Slug must be lowercase alphanumeric characters and hyphens, starting with a letter or number').optional(),
})

export const WORKSPACE_INTEGRATION_ALIAS_REGEX = /^[a-z][a-z0-9_-]*$/

export const advancedCodeSettingsSchema = z.object({
  timeoutSeconds: z.number().int()
    .min(ADVANCED_CODE_MIN_TIMEOUT_SECONDS)
    .max(ADVANCED_CODE_MAX_TIMEOUT_SECONDS)
    .default(ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS),
  sandboxPersistence: z.enum(['ephemeral', 'persistent']).default('ephemeral'),
  storageMountScope: z.enum(['none', 'end_user', 'workspace', 'external']).default('none'),
  storageExternalId: z.string().min(1).optional(),
}).strict().superRefine((settings, ctx) => {
  if (settings.storageMountScope === 'external' && !settings.storageExternalId) {
    ctx.addIssue({
      code: 'custom',
      path: ['storageExternalId'],
      message: 'storageExternalId is required when storageMountScope is external',
    })
  }
})

export const persistenceSettingsSchema = z.object({
  scope: z.enum(['end_user', 'workspace', 'external']).default('end_user'),
  externalId: z.string().min(1).optional(),
}).strict().superRefine((settings, ctx) => {
  if (settings.scope === 'external' && !settings.externalId) {
    ctx.addIssue({
      code: 'custom',
      path: ['externalId'],
      message: 'externalId is required when scope is external',
    })
  }
})

export const localBrowserSettingsSchema = z.object({
  runtime: z.enum(['chrome_extension', 'managed_profile']).default('chrome_extension'),
}).strict()

export const workspaceIntegrationSettingsSchema = z.object({
  advancedCode: advancedCodeSettingsSchema.optional(),
  persistence: persistenceSettingsSchema.optional(),
  localBrowser: localBrowserSettingsSchema.optional(),
}).strict()

export const addWorkspaceIntegrationSchema = z.object({
  integrationName: z.string().min(1),
  alias: z.string().max(64).regex(WORKSPACE_INTEGRATION_ALIAS_REGEX, 'Must be lowercase slug starting with a letter').optional(),
  authMethodKey: z.string().min(1).optional(),
  oauthAppMode: z.enum(['weavz_managed', 'custom']).optional(),
  oauthAppId: z.string().uuid().optional(),
  connectionStrategy: z.enum(['fixed', 'per_user', 'per_user_with_fallback']).default('fixed'),
  connectionId: z.string().uuid().optional(),
  displayName: z.string().max(100).optional(),
  enabledActions: z.array(z.string()).optional(),
  settings: workspaceIntegrationSettingsSchema.optional(),
  sortOrder: z.number().int().optional(),
})

export const updateWorkspaceIntegrationSchema = z.object({
  alias: z.string().max(64).regex(WORKSPACE_INTEGRATION_ALIAS_REGEX, 'Must be lowercase slug starting with a letter').optional(),
  authMethodKey: z.string().min(1).optional(),
  oauthAppMode: z.enum(['weavz_managed', 'custom']).nullable().optional(),
  oauthAppId: z.string().uuid().nullable().optional(),
  connectionStrategy: z.enum(['fixed', 'per_user', 'per_user_with_fallback']).optional(),
  connectionId: z.string().uuid().nullable().optional(),
  displayName: z.string().max(100).nullable().optional(),
  enabledActions: z.array(z.string()).nullable().optional(),
  settings: workspaceIntegrationSettingsSchema.nullable().optional(),
  sortOrder: z.number().int().optional(),
})
