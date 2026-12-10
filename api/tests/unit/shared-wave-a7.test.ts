import { afterEach, describe, expect, it, vi } from 'vitest'
import { bugbug } from '../../../packages/core/src/integrations/bugbug'
import { bugherd } from '../../../packages/core/src/integrations/bugherd'
import { builderIo } from '../../../packages/core/src/integrations/builder-io'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>)=>p._actions[n].run({auth:{type:'SECRET_TEXT',secret_text:'test-key'},propsValue})
const mock=()=>{const f=vi.fn().mockImplementation(async()=>new Response('{"ok":true}',{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A7',()=>{
 it('starts and stops a BugBug test run',async()=>{const f=mock();await run(bugbug,'run_test',{testId:'abc',runProfileId:'profile'});expect(f.mock.calls[0][0]).toBe('https://api.bugbug.io/v2/testruns/');expect(f.mock.calls[0][1].headers.Authorization).toBe('Token test-key');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({testId:'abc',runProfileId:'profile'});await run(bugbug,'stop_test_run',{id:'r/1'});expect(f.mock.calls[1][0]).toBe('https://api.bugbug.io/v2/testruns/r%2F1/stop/')})
 it('encodes BugHerd basic auth and nests task payload',async()=>{const f=mock();await run(bugherd,'create_task',{project_id:5,description:'Fix issue'});expect(f.mock.calls[0][1].headers.Authorization).toBe(`Basic ${btoa('test-key:x')}`);expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({task:{description:'Fix issue'}});await expect(run(bugherd,'list_tasks',{project_id:-1})).rejects.toThrow('positive integer')})
 it('removes BugHerd task secret links and supports paging',async()=>{const f=vi.fn().mockResolvedValue(new Response(JSON.stringify({tasks:[{id:3,secret_link:'https://bugherd.com/tasks/secret/token'}]})));globalThis.fetch=f;const result=await run(bugherd,'list_tasks',{project_id:5,page:2});expect(result).toEqual({tasks:[{id:3}]});expect(String(f.mock.calls[0][0])).toBe('https://www.bugherd.com/api_v2/projects/5/tasks.json?page=2')})
 it('only disables Builder webhook delivery when explicitly requested',async()=>{const f=mock();await run(builderIo,'update_entry',{model:'page',entryId:'one',content:{data:{title:'A'}},disable_webhooks:true});expect(f.mock.calls[0][0]).toBe('https://builder.io/api/v1/write/page/one?triggerWebhooks=false');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({data:{title:'A'}});await run(builderIo,'delete_entry',{model:'page',entryId:'one'});expect(f.mock.calls[1][0]).toBe('https://builder.io/api/v1/write/page/one')})
 it('sends Builder writes with private key and encoded path',async()=>{const f=mock();await run(builderIo,'update_entry',{model:'page',entryId:'a/b',content:{data:{title:'Test'}}});expect(f.mock.calls[0][0]).toBe('https://builder.io/api/v1/write/page/a%2Fb');expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');expect(f.mock.calls[0][1].method).toBe('PATCH');await expect(run(builderIo,'delete_entry',{model:'..',entryId:'x'})).rejects.toThrow('identifier')})
})

it('rejects BugBug dot path segments before fetch',async()=>{const f=mock();for(const action of ['get_test_run','stop_test_run'])await expect(run(bugbug,action,{id:'..'})).rejects.toThrow();expect(f).not.toHaveBeenCalled()})
