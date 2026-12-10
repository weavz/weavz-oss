import { afterEach, expect, it, vi } from 'vitest'
import { textit } from '../../../packages/core/src/integrations/textit'
import { userlist } from '../../../packages/core/src/integrations/userlist'
const invalid = { type: 'SECRET_TEXT', secret_text: '' }
const uid = '09d23a05-47fe-11e4-bfe9-b8f6b119e9ab'
afterEach(() => vi.unstubAllGlobals())
it.each([[userlist, 'upsert_user', { user_id: 'u1' }], [textit, 'create_contact', { name: 'A', urn: 'mailto:a@example.org' }], [textit, 'update_contact_name', { contact_id: uid, name: 'A' }], [textit, 'delete_contact', { contact_id: uid }]])('rejects missing connection credentials before network', async (piece, action, propsValue) => { const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher); await expect(piece.getAction(action as string)!.run({ auth: invalid, propsValue } as never)).rejects.not.toThrow('Outcome unknown'); expect(fetcher).not.toHaveBeenCalled() })
