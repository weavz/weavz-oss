import { afterEach, expect, it, vi } from 'vitest'
import { betterProposals } from '../../../packages/core/src/integrations/better-proposals'
import { blandAi } from '../../../packages/core/src/integrations/bland-ai'
import { bolna } from '../../../packages/core/src/integrations/bolna'
import { botsonic } from '../../../packages/core/src/integrations/botsonic'
import { cardly } from '../../../packages/core/src/integrations/cardly'
afterEach(() => vi.unstubAllGlobals())
it('rejects dot path segments before provider requests', async () => {
 const f=vi.fn(); vi.stubGlobal('fetch',f)
 const cases = [[betterProposals,'get_proposal',{proposal_id:'..'}],[blandAi,'stop_call',{call_id:'..'}],[bolna,'get_execution',{execution_id:'.'}],[botsonic,'delete_faq',{faq_id:'..'}],[cardly,'delete_contact_list',{list_id:'..'}]] as const
 for (const [piece,action,propsValue] of cases) await expect(piece.getAction(action)!.run({auth:{type:'SECRET_TEXT',secret_text:'key'},propsValue} as never)).rejects.toThrow()
 expect(f).not.toHaveBeenCalled()
})
