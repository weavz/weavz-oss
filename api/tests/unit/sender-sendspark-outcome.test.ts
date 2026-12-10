import { afterEach,describe,expect,it,vi } from 'vitest'
import { sender } from '../../../packages/core/src/integrations/sender'
import { sendspark } from '../../../packages/core/src/integrations/sendspark'
const auth={type:'SECRET_TEXT',secret_text:'key'}, pair={type:'CUSTOM_AUTH',props:{apiKey:'key',apiSecret:'secret'}}
const cases=[['Sender',()=>sender.getAction('create_subscriber')!.run({auth,propsValue:{email:'a@example.com',opt_in:true}} as never),()=>sender.getAction('list_subscribers')!.run({auth,propsValue:{}} as never)],['Sendspark',()=>sendspark.getAction('generate_video')!.run({auth:pair,propsValue:{workspace_id:'w',campaign_id:'c',name:'Ada',email:'a@example.com',authorize_charge:true}} as never),()=>sendspark.getAction('list_workspaces')!.run({auth:pair,propsValue:{}} as never)]] as const
afterEach(()=>vi.unstubAllGlobals())
describe('ambiguous mutation results',()=>{it.each(cases)('%s returns unknown for a lost write and still fails reads',async(_name,write,read)=>{vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('sensitive detail')));const result=await write();expect(result).toMatchObject({status:'unknown',message:expect.stringContaining('before retrying')});expect(JSON.stringify(result)).not.toContain('sensitive');await expect(read()).rejects.toThrow('request failed')})})
