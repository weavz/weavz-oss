import {afterEach,expect,it,vi} from 'vitest'
import {blackForestLabs} from '../../../packages/core/src/integrations/black-forest-labs'
import {briaAi} from '../../../packages/core/src/integrations/bria-ai'
import {ideogram} from '../../../packages/core/src/integrations/ideogram'
import {getimgAi} from '../../../packages/core/src/integrations/getimg-ai'
const auth={type:'SECRET_TEXT',secret_text:'private-key'}
afterEach(()=>vi.unstubAllGlobals())
it.each([
 ['BFL result',blackForestLabs,'get_result',{requestId:'123'},'x-key'],
 ['BFL polling',blackForestLabs,'get_result_from_polling_url',{pollingUrl:'https://api.bfl.ai/v1/get_result?id=123'},'x-key'],
 ['BRIA',briaAi,'generate_image',{prompt:'hello'},'api_token'],
 ['Ideogram',ideogram,'get_generation',{generationId:'123'},'Api-Key'],
 ['getimg.ai',getimgAi,'list_models',{},'Authorization'],
] as const)('%s blocks redirects before consuming their bodies',async(_name,piece,action,propsValue,header)=>{
 const response=new Response('private-key',{status:307,headers:{location:'https://attacker.example'}})
 const read=vi.spyOn(response,'text'); const binary=vi.spyOn(response,'arrayBuffer')
 const fetchMock=vi.fn().mockResolvedValue(response);vi.stubGlobal('fetch',fetchMock)
 await expect(piece.getAction(action)!.run({auth,propsValue} as never)).rejects.toThrow(/redirected \(307\)/)
 expect(fetchMock).toHaveBeenCalledTimes(1);expect(fetchMock.mock.calls[0][1].redirect).toBe('manual');expect(fetchMock.mock.calls[0][1].headers[header]).toContain('private-key');expect(read).not.toHaveBeenCalled();expect(binary).not.toHaveBeenCalled()
})
