import { afterEach, describe, expect, it, vi } from 'vitest'
import { refiner } from '../../../packages/core/src/integrations/refiner'
import { referralRock } from '../../../packages/core/src/integrations/referral-rock'

afterEach(() => vi.unstubAllGlobals())
describe('Ambiguous successful mutation responses', () => {
  it.each([
    ['Refiner', () => refiner.getAction('identify_user')!.run({auth:{type:'SECRET_TEXT',secret_text:'key'},propsValue:{user_id:'user'}} as never)],
    ['Referral Rock', () => referralRock.getAction('create_member')!.run({auth:{type:'CUSTOM_AUTH',props:{publicKey:'public',privateKey:'secret'}},propsValue:{program_id:'p',first_name:'Ada',email:'a@example.com'}} as never)],
  ])('%s returns a non-leaking warning when the successful body cannot be read', async (_provider, run) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ok:true,status:201,json:async()=>{throw new Error('private upstream content')}}))
    const result=await run()
    expect(result).toMatchObject({status:'unknown',message:expect.stringContaining('before retrying')})
    expect(JSON.stringify(result)).not.toContain('private upstream content')
  })
})
