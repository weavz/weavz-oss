import { afterEach, expect, it, vi } from 'vitest'
import { pushTechulus } from '../../../packages/core/src/integrations/push-techulus'
import { pushinator } from '../../../packages/core/src/integrations/pushinator'
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})
const auth={type:'SECRET_TEXT',secret_text:'secret'}
const cases=[
 {action:pushTechulus.getAction('send_notification')!,propsValue:{title:'Title',body:'Body'},guidance:'Verify device notifications before retrying.'},
 {action:pushinator.getAction('send_notification')!,propsValue:{channel_id:'123e4567-e89b-12d3-a456-426614174000',content:'Body'},guidance:'Check channel delivery before retrying.'},
]
for(const {action,propsValue,guidance} of cases){
 it(`${action.displayName} reports unknown on an unreadable successful response`,async()=>{
  const response=new Response(null,{status:200});vi.spyOn(response,'text').mockRejectedValue(new Error('private response detail'))
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response))
  expect(await action.run({auth,propsValue} as never)).toEqual({accepted:'unknown',guidance})
 })
 it(`${action.displayName} rejects HTTP errors before reading content`,async()=>{
  const response=new Response('private',{status:400});const spy=vi.spyOn(response,'text');vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response))
  await expect(action.run({auth,propsValue} as never)).rejects.toThrow('(400)');expect(spy).not.toHaveBeenCalled()
 })
}
