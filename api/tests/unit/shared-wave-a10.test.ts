import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearout } from '../../../packages/core/src/integrations/clearout'
import { clickmeeting } from '../../../packages/core/src/integrations/clickmeeting'
import { codemagic } from '../../../packages/core/src/integrations/codemagic'
const original=globalThis.fetch
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
const run=(p:any,n:string,propsValue:Record<string,unknown>)=>p._actions[n].run({auth:{type:'SECRET_TEXT',secret_text:'test-key'},propsValue})
const mock=(data:unknown)=>{const f=vi.fn().mockImplementation(async()=>new Response(JSON.stringify(data),{status:200}));globalThis.fetch=f;return f}
describe('Shared catalog wave A10',()=>{
 it('sends Clearout token and verification payload',async()=>{const f=mock({status:'success',data:{status:'valid'}});await run(clearout,'verify_email',{email:'a@example.com'});expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer test-key');expect(JSON.parse(f.mock.calls[0][1].body).email).toBe('a@example.com')})
 it('removes ClickMeeting host access credentials from rooms',async()=>{const f=mock([{id:1,name:'Test',room_pin:'secret',access_role_hashes:{host:'hostsecret'},recorder_list:['secret']}]);const result=await run(clickmeeting,'list_rooms',{status:'active'});expect(result).toEqual([{id:1,name:'Test'}]);expect(f.mock.calls[0][1].headers['X-Api-Key']).toBe('test-key');expect(JSON.stringify(result)).not.toContain('secret')})
 it('creates a token-protected ClickMeeting room without returning credentials',async()=>{const f=mock({room:{id:42,name:'Demo',access_role_hashes:{host:'secret'}}});const result=await run(clickmeeting,'create_room',{name:'Demo',type:'meeting',starts_at:'2026-12-01T10:00:00Z'});expect(new URLSearchParams(f.mock.calls[0][1].body).get('access_type')).toBe('3');expect(JSON.stringify(result)).not.toContain('secret')})
 it('starts Codemagic builds using stored token and does not return extra fields',async()=>{const f=mock({buildId:'123',secret:'do not expose'});const result=await run(codemagic,'start_build',{appId:'a',workflowId:'w',branch:'main'});expect(result).toEqual({buildId:'123'});expect(f.mock.calls[0][1].headers['x-auth-token']).toBe('test-key');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({appId:'a',workflowId:'w',branch:'main'});await expect(run(codemagic,'cancel_build',{buildId:'../x'})).rejects.toThrow('Invalid')})
})
