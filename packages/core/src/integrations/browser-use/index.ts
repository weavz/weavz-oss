import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
type P = Record<string, unknown>
async function call(auth: unknown, path: string, method = 'GET', body?: P) {
 const r=await fetch(`https://api.browser-use.com/api/v2${path}`, { method, redirect: 'manual', headers: { 'X-Browser-Use-API-Key': secretTextValue(auth), Accept: 'application/json', ...(body ? { 'Content-Type':'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
 if(!r.ok) throw new Error(`Browser Use request failed (${r.status}).`)
 const raw=await r.text(); if(!raw) return { success: true }; try{return JSON.parse(raw)}catch{throw new Error('Browser Use returned invalid JSON.')}
}
const t=(displayName:string,required=false)=>Property.ShortText({displayName,required})
const id=(v:unknown)=>{if(typeof v!=='string'||!v.trim()||v==='.'||v==='..')throw new Error('ID is required.');return encodeURIComponent(v)}
const create=createAction({name:'create_task',displayName:'Create Task',description:'Start a browser agent task. This uses provider credits; a client timeout does not stop the task.',requireAuth:true,props:{task:Property.LongText({displayName:'Task',required:true}),startUrl:t('Start URL'),sessionId:t('Existing Session ID'),maxSteps:Property.Number({displayName:'Max Steps',required:false})},async run(c){return call(c.auth,'/tasks','POST',c.propsValue)}})
const get=createAction({name:'get_task',displayName:'Get Task',description:'Get task status and output.',requireAuth:true,props:{task_id:t('Task ID',true)},async run(c){return call(c.auth,`/tasks/${id(c.propsValue.task_id)}`)}})
const list=createAction({name:'list_tasks',displayName:'List Tasks',description:'List tasks.',requireAuth:true,props:{},async run(c){return call(c.auth,'/tasks')}})
const stop=createAction({name:'stop_task',displayName:'Stop Task',description:'Stop a running task and its session.',requireAuth:true,props:{task_id:t('Task ID',true)},async run(c){return call(c.auth,`/tasks/${id(c.propsValue.task_id)}`,'PATCH',{action:'stop_task_and_session'})}})
export const browserUse=createPiece({displayName:'Browser Use',description:'Run and monitor hosted browser agent tasks.',logoUrl:'https://weavz.io/integrations/browser-use.svg',authors:[],categories:[PieceCategory.PRODUCTIVITY],auth:PieceAuth.SecretText({displayName:'API Key',required:true}),actions:[create,get,list,stop],triggers:[]})
