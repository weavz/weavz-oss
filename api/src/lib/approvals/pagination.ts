import { z } from 'zod'

const cursorSchema = z.object({ createdAt: z.string().datetime(), id: z.string().min(1).max(128) }).strict()

export function decodeApprovalCursor(cursor: string) {
  try {
    if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) return null
    const json = atob(cursor.replace(/-/g, '+').replace(/_/g, '/'))
    const parsed = cursorSchema.safeParse(JSON.parse(json))
    return parsed.success ? { createdAt: new Date(parsed.data.createdAt), id: parsed.data.id } : null
  } catch { return null }
}

export function encodeApprovalCursor(row: { createdAt: Date; id: string }) {
  return btoa(JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id }))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
