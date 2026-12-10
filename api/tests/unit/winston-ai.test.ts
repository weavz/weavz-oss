import { afterEach, describe, expect, it, vi } from 'vitest'
import { winstonAi } from '../../../packages/core/src/integrations/winston-ai'
const original=globalThis.fetch
const actions=winstonAi._actions as Record<string,{run:(ctx:any)=>Promise<any>}>
const auth={type:'SECRET_TEXT',secret_text:'key'}
afterEach(()=>{globalThis.fetch=original;vi.restoreAllMocks()})
describe('Winston AI',()=>{
 it('sends the documented v2 comparison payload and bearer key',async()=>{const f=vi.fn().mockResolvedValue(new Response('{"score":0.5}'));globalThis.fetch=f;await actions.compare_texts.run({auth,propsValue:{first_text:'one',second_text:'two'}});expect(f.mock.calls[0][0]).toBe('https://api.gowinston.ai/v2/text-compare');expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer key');expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({first_text:'one',second_text:'two'})})
 it('rejects short text before a billable detection call',async()=>{const f=vi.fn();globalThis.fetch=f;await expect(actions.detect_ai_text.run({auth,propsValue:{text:'short'}})).rejects.toThrow('300');expect(f).not.toHaveBeenCalled()})
})
