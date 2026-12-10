import { afterEach,describe,expect,it,vi } from 'vitest'
import { polar } from '../../../packages/core/src/integrations/polar'
import { postalytics } from '../../../packages/core/src/integrations/postalytics'
import { postgrid } from '../../../packages/core/src/integrations/postgrid'
import { postgridVerify } from '../../../packages/core/src/integrations/postgrid-verify'
const auth={type:'SECRET_TEXT',secret_text:'test-key'}
afterEach(()=>vi.unstubAllGlobals())
describe('shared C42',()=>{
 it('creates a Polar customer and excludes payment details',async()=>{const f=vi.fn().mockResolvedValue(new Response('{"id":"customer1","email":"a@example.com","billing_address":{"line1":"private"}}',{status:201}));vi.stubGlobal('fetch',f);const out=await polar.getAction('create_customer')!.run({auth,propsValue:{email:'a@example.com'}} as never);expect(out).toMatchObject({id:'customer1'});expect(JSON.stringify(out)).not.toContain('private');expect(f.mock.calls[0][1]).toMatchObject({headers:expect.objectContaining({Authorization:'Bearer test-key'}),body:'{"email":"a@example.com"}'})})
 it('uses Postalytics API key as Basic username and verifies created timestamp',async()=>{const f=vi.fn().mockResolvedValue(new Response('{"created_date":"2026-01-01T00:00:00Z"}'));vi.stubGlobal('fetch',f);const p={contact_list_id:1,first_name:'Ada',last_name:'L',address_street:'1 Main',address_city:'City',address_state:'CA',address_zip:'12345'};expect(await postalytics.getAction('create_contact')!.run({auth,propsValue:p} as never)).toEqual({created_date:'2026-01-01T00:00:00Z'});expect(f.mock.calls[0][1].headers.Authorization).toBe('Basic dGVzdC1rZXk6')})
 it('creates mail contact and verifies address on separate product endpoint',async()=>{const f=vi.fn().mockResolvedValueOnce(new Response('{"id":"contact_1","live":false,"addressStatus":"verified"}')).mockResolvedValueOnce(new Response('{"status":"success","data":{}}'));vi.stubGlobal('fetch',f);await postgrid.getAction('create_contact')!.run({auth,propsValue:{first_name:'Ada',last_name:'L',address:'1 Main'}} as never);expect(f.mock.calls[0][0]).toBe('https://api.postgrid.com/print-mail/v1/contacts');expect(f.mock.calls[0][1].body).toBe('{"firstName":"Ada","lastName":"L","addressLine1":"1 Main"}');await postgridVerify.getAction('verify_address')!.run({auth,propsValue:{address:'1 Main'}} as never);expect(f.mock.calls[1][0]).toBe('https://api.postgrid.com/v1/addver/verifications');expect(f.mock.calls[1][1].body).toBe('{"address":"1 Main"}')})
 it('warns before retrying ambiguous successful creates and rejects redirects',async()=>{const f=vi.fn().mockResolvedValueOnce(new Response('bad-json')).mockResolvedValue(new Response(null,{status:302,headers:{Location:'https://evil.invalid'}}));vi.stubGlobal('fetch',f);await expect(postgrid.getAction('create_contact')!.run({auth,propsValue:{first_name:'A',last_name:'B',address:'1 Main'}} as never)).resolves.toMatchObject({status:'unknown',message:expect.stringContaining('before retrying')});for(const run of [()=>polar.getAction('list_products')!.run({auth,propsValue:{}} as never),()=>postalytics.getAction('list_contact_lists')!.run({auth,propsValue:{}} as never),()=>postgrid.getAction('list_contacts')!.run({auth,propsValue:{}} as never),()=>postgridVerify.getAction('verify_address')!.run({auth,propsValue:{address:'1 Main'}} as never)])await expect(run()).rejects.toThrow('(302)');for(const [,o] of f.mock.calls)expect(o.redirect).toBe('manual')})
})

describe('Polar uncertain customer writes', () => {
  it('asks to check the account before retrying a network failure or server error', async () => {
    const run = () => polar.getAction('create_customer')!.run({ auth, propsValue: { email: 'a@example.com' } } as never)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(new Response(null, { status: 503 })))
    await expect(run()).rejects.toThrow('check the account before retrying')
    await expect(run()).rejects.toThrow('check the account before retrying')
  })
})
