import { afterEach, describe, expect, it, vi } from 'vitest'
import { saperly } from '../../../packages/core/src/integrations/saperly'
import { salesflare } from '../../../packages/core/src/integrations/salesflare'
import { userflow } from '../../../packages/core/src/integrations/userflow'
import { tinyurl } from '../../../packages/core/src/integrations/tinyurl'
import { polar } from '../../../packages/core/src/integrations/polar'
import { removeBg } from '../../../packages/core/src/integrations/remove-bg'
const cases = [
 ['Saperly',saperly,'create_connection',{name:'Name',instructions:'Instructions'}],
 ['Salesflare',salesflare,'create_contact',{name:'Name',email:'a@example.com'}],
 ['Userflow',userflow,'upsert_user',{region:'us',user_id:'user1',attributes:{name:'Name'}}],
 ['TinyURL',tinyurl,'create_short_url',{url:'https://example.com'}],
 ['Polar',polar,'create_customer',{email:'a@example.com'}],
 ['remove.bg',removeBg,'remove_background',{image_url:'https://example.com/image.png',size:'preview'}],
] as const
afterEach(()=>vi.unstubAllGlobals())
describe.each(cases)('%s credentials',(_name,piece,action,props)=>{
 it('rejects absent auth before calling provider',async()=>{
  const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher)
  await expect(piece.getAction(action)!.run({auth:null,propsValue:props,files:{write:vi.fn()}} as never)).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
 })
 it('passes stored secret to the provider',async()=>{
  const fetcher=vi.fn().mockRejectedValue(new Error('network'));vi.stubGlobal('fetch',fetcher)
  try { await piece.getAction(action)!.run({auth:{type:'SECRET_TEXT',secret_text:'test-secret'},propsValue:props,files:{write:vi.fn()}} as never) } catch {}
  expect(fetcher).toHaveBeenCalledOnce()
  const headers=fetcher.mock.calls[0][1].headers as Record<string,string>
  expect(headers.Authorization ?? headers['X-API-Key']).toMatch(/test-secret/)
 })
})
