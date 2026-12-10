import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const list = createAction({ name: 'list_accounts', displayName: 'List Accounts', description: 'List one page of Fireberry account IDs and names visible to the connected user.', requireAuth: true,
  props: { page: Property.Number({ displayName: 'Page Number', description: 'Between 1 and 10.', required: true }), pageSize: Property.Number({ displayName: 'Page Size', description: 'Between 1 and 50.', required: true }) },
  async run(c) {
    const { page, pageSize } = c.propsValue
    if (!Number.isInteger(page) || page < 1 || page > 10 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new Error('Invalid pagination')
    const token = secretTextValue(c.auth), query = new URLSearchParams({ pagenumber: String(page), pagesize: String(pageSize) })
    const r = await fetch(`https://api.fireberry.com/api/record/account?${query}`, { redirect: 'manual', headers: { tokenid: token, Accept: 'application/json' } })
    if (r.status >= 300 && r.status < 400) throw new Error(`Fireberry request failed (${r.status})`)
    if (!r.ok) throw new Error(`Fireberry request failed (${r.status})`)
    const result = await r.json() as { success?: unknown; data?: { Records?: unknown; Total_Records?: unknown; Page_Size?: unknown; Page_Number?: unknown } }
    if (result?.success !== true || !result.data || !Array.isArray(result.data.Records)) throw new Error('Fireberry returned an unsuccessful or invalid response')
    return { accounts: result.data.Records.map((record: any) => ({ id: typeof record?.accountid === 'string' ? record.accountid : undefined, name: typeof record?.accountname === 'string' ? record.accountname : undefined })), total: typeof result.data.Total_Records === 'number' ? result.data.Total_Records : undefined, page: typeof result.data.Page_Number === 'number' ? result.data.Page_Number : undefined, pageSize: typeof result.data.Page_Size === 'number' ? result.data.Page_Size : undefined }
  },
})
export const fireberry = createPiece({ displayName: 'Fireberry', description: 'List Fireberry account metadata.', logoUrl: 'https://weavz.io/integrations/fireberry.svg', authors: [], categories: [PieceCategory.SALES_AND_CRM], auth: PieceAuth.SecretText({ displayName: 'User API Token', description: 'The token has the connected user’s permissions.', required: true }), actions: [list], triggers: [] })
