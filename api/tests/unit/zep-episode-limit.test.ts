import { afterEach,expect,it,vi } from 'vitest'
import { zep } from '../../../packages/core/src/integrations/zep'
afterEach(()=>vi.unstubAllGlobals())
it('rejects oversized episodes before making a provider call',async()=>{const f=vi.fn();vi.stubGlobal('fetch',f);await expect(zep.getAction('add_episode')!.run({auth:{type:'SECRET_TEXT',secret_text:'test'},propsValue:{graph_uuid:'09d23a05-47fe-11e4-bfe9-b8f6b119e9ab',text:'x'.repeat(10001),source:'test'}} as never)).rejects.toThrow('10,000');expect(f).not.toHaveBeenCalled()})
