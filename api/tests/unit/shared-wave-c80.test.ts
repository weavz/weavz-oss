import {afterEach,expect,it,vi} from 'vitest'
import {signpath} from '../../../packages/core/src/integrations/signpath'
const auth={type:'SECRET_TEXT',secret_text:'private-key'}
const org='24b767a6-092f-4104-869d-25f0da159576',id='3fa85f64-5717-4562-b3fc-2c963f66afa6'
const run=(action:string,propsValue:object)=>signpath.getAction(action)!.run({auth,propsValue} as never)
const input={organization_id:org,signing_request_id:id}
afterEach(()=>vi.unstubAllGlobals())
it('returns status without artifact links',async()=>{const f=vi.fn().mockResolvedValue(new Response(JSON.stringify({signingRequestId:id,status:'Completed',workflowStatus:'Completed',isFinalStatus:true,signedArtifactLink:'secret'})));vi.stubGlobal('fetch',f);expect(await run('get_signing_status',input)).toEqual({status:'Completed',workflow_status:'Completed',is_final:true});expect(f).toHaveBeenCalledWith(`https://app.signpath.io/Api/v1/${org}/SigningRequests/${id}/Status`,expect.objectContaining({method:'GET',redirect:'manual',headers:expect.objectContaining({Authorization:'Bearer private-key'})}))})
it('reports cancellation as needing a status check',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{}')));expect(await run('cancel_signing_request',input)).toEqual({provider_responded:true,status:'check_signing_status'})})
it('rejects invalid IDs before fetch and rejects redirects',async()=>{const f=vi.fn().mockResolvedValue(new Response(null,{status:302,headers:{Location:'https://evil.invalid'}}));vi.stubGlobal('fetch',f);await expect(run('get_signing_status',{...input,signing_request_id:'..'})).rejects.toThrow('UUID');expect(f).not.toHaveBeenCalled();await expect(run('cancel_signing_request',input)).rejects.toThrow('Check status');expect(f).toHaveBeenCalledTimes(1)})
it('does not accept status for a different signing request',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({signingRequestId:org,status:'Completed',workflowStatus:'Completed',isFinalStatus:true}))));await expect(run('get_signing_status',input)).rejects.toThrow('Unexpected')})
