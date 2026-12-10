import { afterEach,expect,it,vi } from 'vitest'
import { seatable } from '../../../packages/core/src/integrations/seatable'
import { scrapeDo } from '../../../packages/core/src/integrations/scrape-do'
const auth={type:'SECRET_TEXT',secret_text:'key'}
const base=()=>new Response(JSON.stringify({access_token:'base-secret',dtable_uuid:'5c264e76-0e5a-448a-9f34-580b551364ca'}))
afterEach(()=>vi.unstubAllGlobals())
it('reports uncertain SeaTable write after exchange but fails reads and 5xx',async()=>{
 const f=vi.fn().mockResolvedValueOnce(base()).mockRejectedValueOnce(new Error('secret network')).mockResolvedValueOnce(base()).mockRejectedValueOnce(new Error('secret network')).mockResolvedValueOnce(base()).mockResolvedValueOnce(new Response('',{status:500}));vi.stubGlobal('fetch',f)
 const write=()=>seatable.getAction('append_row')!.run({auth,propsValue:{tableName:'T',row:{Name:'A'}}} as never)
 const result=await write();expect(result).toMatchObject({status:'unknown'});expect(JSON.stringify(result)).not.toContain('secret')
 await expect(seatable.getAction('list_rows')!.run({auth,propsValue:{tableName:'T'}} as never)).rejects.toThrow('SeaTable request failed')
 await expect(write()).rejects.toThrow('(500)')
})
it('does not leak a lost Scrape.do job submission and still errors for reads and HTTP failures',async()=>{
 const f=vi.fn().mockRejectedValueOnce(new Error('secret')).mockRejectedValueOnce(new Error('secret')).mockResolvedValueOnce(new Response('',{status:400}));vi.stubGlobal('fetch',f)
 const write=()=>scrapeDo.getAction('create_job')!.run({auth,propsValue:{url:'https://example.com'}} as never)
 const result=await write();expect(result).toMatchObject({status:'unknown',message:expect.stringContaining('charges may apply')});expect(JSON.stringify(result)).not.toContain('secret')
 await expect(scrapeDo.getAction('get_task')!.run({auth,propsValue:{job_id:'j',task_id:'t'}} as never)).rejects.toThrow('Provider request failed')
 await expect(write()).rejects.toThrow('(400)')
})
