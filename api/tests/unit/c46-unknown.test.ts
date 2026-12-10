import { afterEach, describe, expect, it, vi } from 'vitest'
import { rocketlane } from '../../../packages/core/src/integrations/rocketlane'
import { runpod } from '../../../packages/core/src/integrations/runpod'
import { salesflare } from '../../../packages/core/src/integrations/salesflare'
const auth={type:'SECRET_TEXT',secret_text:'key'}
const cases=[
 ['Rocketlane',()=>rocketlane.getAction('create_project')!.run({auth,propsValue:{name:'P',company:'C',owner_email:'a@example.com'}} as never),()=>rocketlane.getAction('list_projects')!.run({auth,propsValue:{}} as never)],
 ['Runpod',()=>runpod.getAction('submit_job')!.run({auth,propsValue:{endpoint_id:'ep',input:{a:1}}} as never),()=>runpod.getAction('get_job_status')!.run({auth,propsValue:{endpoint_id:'ep',job_id:'job'}} as never)],
 ['Salesflare',()=>salesflare.getAction('create_contact')!.run({auth,propsValue:{name:'A',email:'a@example.com'}} as never),()=>salesflare.getAction('list_contacts')!.run({auth,propsValue:{}} as never)],
] as const
afterEach(()=>vi.unstubAllGlobals())
describe('ambiguous write results',()=>{
 it.each(cases)('%s returns an unknown result after a network failure but rejects failed reads',async(_name,write,read)=>{
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('sensitive network details')))
  const result=await write();expect(result).toMatchObject({status:'unknown',message:expect.stringContaining('before retrying')});expect(JSON.stringify(result)).not.toContain('sensitive')
  await expect(read()).rejects.toThrow('Provider request failed')
 })
 it.each(cases)('%s does not leak an unreadable successful response',async(_name,write)=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,status:201,json:async()=>{throw new Error('private content')},body:new ReadableStream({start(c){c.error(new Error('private content'))}})}))
  const result=await write();expect(result).toMatchObject({status:'unknown'});expect(JSON.stringify(result)).not.toContain('private content')
 })
})
