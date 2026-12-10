import { z } from 'zod'

// endUserId is the customer's external identity, never the internal UUID.
export const computerSessionAccessSchema = z.object({
  workspaceId: z.string().uuid().optional(),
  endUserId: z.string().trim().min(1).max(255).optional(),
  role: z.enum(['watch', 'control']),
  ttlSeconds: z.number().int().min(1).max(300).optional(),
  frameOrigin: z.string().min(1).max(2048).optional(),
}).strict()

export const computerSessionEventSchema = z.object({
  sessionId: z.string().uuid(),
  event: z.enum(['checkpoint', 'stopped']),
  stoppedAt: z.number().int().nonnegative().optional(),
  manifest: z.unknown().optional(),
  persistenceError: z.string().max(500).optional(),
  configured: z.boolean().optional(),
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
}).strict().superRefine((value, context) => {
  if (value.event === 'checkpoint' && value.manifest === undefined) context.addIssue({ code: 'custom', message: 'A checkpoint manifest is required' })
  if (value.event === 'checkpoint' && value.revision === undefined) context.addIssue({ code: 'custom', message: 'A checkpoint revision is required' })
  if (value.event === 'stopped' && value.stoppedAt === undefined) context.addIssue({ code: 'custom', message: 'A confirmed stop time is required' })
})
