import { z } from 'zod'
import { paginationQuerySchema } from './pagination'

export const listEndUsersQuerySchema = paginationQuerySchema.extend({
  search: z.string().max(200).optional(),
})

export const createEndUserSchema = z.object({
  workspaceId: z.string().uuid(),
  externalId: z.string().min(1).max(255),
  displayName: z.string().min(1).max(255).optional(),
  email: z.string().email().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

export const updateEndUserSchema = z.object({
  displayName: z.string().min(1).max(255).nullable().optional(),
  email: z.string().email().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
})

export const connectTokenSchema = z.object({
  integrationName: z.string().min(1).optional(),
  workspaceIntegrationId: z.string().uuid().optional(),
  expiresIn: z.number().int().min(3600).max(2592000).optional(), // 1 hour to 30 days
})

export const inviteEndUserSchema = z.object({
  email: z.string().email(),
  integrationName: z.string().min(1).optional(),
  workspaceIntegrationId: z.string().uuid().optional(),
  expiresIn: z.number().int().min(3600).max(2592000).optional(),
})
