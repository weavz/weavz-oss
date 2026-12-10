import { z } from 'zod'

const unsignedInteger = z.string().regex(/^\d+$/, 'Must be a non-negative integer')
  .transform(Number).pipe(z.number().int().max(Number.MAX_SAFE_INTEGER))

export const paginationQuerySchema = z.object({
  // Retain the existing maximum-page-size clamp for clients requesting more.
  limit: unsignedInteger.pipe(z.number().min(1)).optional().transform(value => Math.min(value ?? 50, 100)),
  offset: unsignedInteger.optional().transform(value => value ?? 0),
})
