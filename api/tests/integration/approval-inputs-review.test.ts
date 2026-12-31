import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getTableColumns, getTableName, is, sql } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import * as schema from '@weavz/core/db'
import { approvalPolicies, approvalRequests, approvalReceipts, inputPartials, apiKeys, endUsers, members, sessions, workspaceIntegrations, workspaces } from '@weavz/core/db'
import { hashApiKeyForStorage, type Auth } from '@weavz/core/auth'
import { registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { createCfDb } from '../../../packages/core/src/db/client-cloudflare'
import { createMockRuntime, createTestApp } from '../helpers'

const source=process.env.WEAVZ_COMPUTER_TEST_DATABASE_URL
const url=source?new URL(source):null
if(url&&(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/weavz_computer_fixture'))throw new Error('A disposable local weavz_computer_fixture database is required')
const namespace=`approval_inputs_${crypto.randomUUID().replaceAll('-','')}`
const admin=url?createCfDb(url.toString()):null
if(url)url.searchParams.set('options',`${url.searchParams.get('options')??''} -c search_path=${namespace}`.trim())
const db=url?createCfDb(url.toString()):null
const orgId='11111111-1111-4111-8111-111111111111',workspaceId='22222222-2222-4222-8222-222222222222'
const authUserId='signed-in-random-auth-user',key=`wvz_${'b'.repeat(64)}`
const auth={api:{getSession:async()=>({session:{id:'execution-session'},user:{id:authUserId}})}} as unknown as Auth
const safeStore=new Map<string,unknown>()
function ddl(table:any){return `create table "${getTableName(table)}" (${Object.values(getTableColumns(table)).map((column:any)=>{
 const type=column.enumValues?'text':column.baseColumn?.enumValues?'text[]':column.getSQLType()
 const fallback=column.name==='id'&&type==='uuid'?' default gen_random_uuid()':['created_at','updated_at','last_active_at','last_used_at'].includes(column.name)?' default now()':type==='boolean'?' default false':type==='integer'?' default 0':''
 return `"${column.name}" ${type}${fallback}`
}).join(', ')})`}
beforeAll(async()=>{
 if(!db||!admin)return
 await admin.execute(sql.raw(`create schema "${namespace}"`))
 const tables=[...new Map(Object.values(schema).filter(value=>is(value,PgTable)).map(table=>[getTableName(table as any),table])).values()]
 for(const table of tables)await db.execute(sql.raw(ddl(table)))
 await db.execute(sql.raw('create unique index usage_period_fixture on usage_records (org_id,period_start)'))
 // Match the production index required by workspace tool synchronization's ON CONFLICT.
 await db.execute(sql.raw('create unique index mcp_server_tools_server_alias_action_idx on mcp_server_tools (mcp_server_id,integration_alias,action_name)'))
 const reviewKv=createPiece({displayName:'Safe review KV',auth:PieceAuth.None(),authors:[],logoUrl:'',actions:[createAction({name:'put',displayName:'Put',requireAuth:false,props:{key:Property.ShortText({displayName:'Key',required:true}),value:Property.Json({displayName:'Value',required:true})},async run(context){safeStore.set(String(context.propsValue.key),context.propsValue.value);return{stored:true,key:context.propsValue.key,value:context.propsValue.value}}})],triggers:[]})
 registerEmbeddedIntegrations({'review-kv':reviewKv})
 await db.insert(workspaces).values({id:workspaceId,orgId,name:'Execution fixture',slug:'execution-fixture'})
 await db.insert(endUsers).values({orgId,workspaceId,authUserId,externalId:'own-external'})
 await db.insert(workspaceIntegrations).values({workspaceId,integrationName:'review-kv',alias:'review_state',connectionStrategy:'fixed',settings:{}})
 await db.insert(sessions).values({id:'execution-session',userId:authUserId,activeOrganizationId:orgId,token:'synthetic-cookie',expiresAt:new Date(Date.now()+120_000)})
 await db.insert(members).values({id:'execution-membership',userId:authUserId,organizationId:orgId,role:'owner'})
 await db.insert(apiKeys).values({orgId,name:'Delegated fixture',keyHash:await hashApiKeyForStorage(key),keyPrefix:'wvz_fixture',permissions:{scope:'workspace',workspaceIds:[workspaceId]}})
})
afterAll(async()=>{await db?.$client.end();if(admin){await admin.execute(sql.raw(`drop schema if exists "${namespace}" cascade`));await admin.$client.end()}})

const csrf={'Content-Type':'application/json','X-Requested-With':'XMLHttpRequest'}
const saved={workspaceId,integrationName:'review-kv',integrationAlias:'review_state',actionName:'put',name:'default-input',values:{key:'review-key',value:'approved-default'},enforcedKeys:['key'],isDefault:true}
function application(session=true){const runtime=createMockRuntime();runtime.db=db!;return{runtime,app:createTestApp(runtime,session?{auth}:{})}}
async function request(path:string,method:string,value?:unknown,customHeaders:Record<string,string>={}){return application().app.request(path,{method,headers:{...csrf,...customHeaders},...(value===undefined?{}:{body:JSON.stringify(value)})})}
async function role(value:string){await db!.update(members).set({role:value}).where(sql`id='execution-membership'`)}
async function clean(){await db!.execute(sql.raw('truncate input_partials,approval_policies,approval_requests,approval_receipts,approval_decisions'));safeStore.clear();await role('owner');await db!.update(workspaceIntegrations).set({enabledActions:null}).where(sql`alias='review_state'`)}
async function policy(){const response=await request('/api/v1/approval-policies','POST',{workspaceId,name:'Review KV write',integrationNames:['review-kv'],integrationAliases:['review_state'],actionNames:['put'],decision:'require_approval',approvers:[{type:'org_role',roles:['owner','admin']}],timeoutSeconds:60,defaultOnTimeout:'reject',approvalAccessMode:'dashboard_only'});expect(response.status,JSON.stringify(await response.clone().json())).toBe(201);return(await response.json() as any).policy}
async function execute(extra:Record<string,unknown>={}){return request('/api/v1/actions/execute','POST',{workspaceId,integrationName:'review-kv',integrationAlias:'review_state',actionName:'put',input:{key:'runtime-key',value:'runtime-value'},...extra})}
describe.skipIf(!db)('Approval rules and saved inputs actual HTTP/PG flow',()=>{
 it('denies fresh member create/update/delete while preserving read access and stored locks',async()=>{
  await clean();const created=await request('/api/v1/partials','POST',saved);expect(created.status).toBe(201);const record=(await created.json() as any).partial
  await role('member')
  for(const[path,method,value]of[['/api/v1/partials','POST',{...saved,name:'member-create'}],['/api/v1/partials/'+record.id,'PATCH',{enforcedKeys:[],values:{key:'member-changed'}}],['/api/v1/partials/'+record.id+'/set-default','POST',{isDefault:false}],['/api/v1/partials/'+record.id,'DELETE',undefined]] as const){const response=await request(path,method,value);expect(response.status).toBe(403);expect((await response.json() as any).code).toBe('ORG_MANAGER_REQUIRED')}
  const listed=await request('/api/v1/partials?workspaceId='+workspaceId,'GET');expect(listed.status).toBe(200);expect((await listed.json() as any).partials[0]).toMatchObject({values:saved.values,enforcedKeys:['key'],isDefault:true})
 })
 it('starts permissive with no rules/defaults, then pauses, persists, approves and resumes the exact merged KV action',async()=>{
  await clean();expect(await db!.select().from(inputPartials)).toHaveLength(0);expect(await db!.select().from(approvalPolicies)).toHaveLength(0)
  const permissive=await execute();expect(permissive.status,JSON.stringify(await permissive.clone().json())).toBe(200);expect(safeStore.get('runtime-key')).toBe('runtime-value');safeStore.clear()
  const partial=await request('/api/v1/partials','POST',saved);expect(partial.status,JSON.stringify(await partial.clone().json())).toBe(201)
  await policy()
  const paused=await execute({idempotencyKey:'one-approved-call'});expect(paused.status,JSON.stringify(await paused.clone().json())).toBe(202)
  const approval=(await paused.json() as any).approval
  expect(safeStore.size).toBe(0)
  const [persisted]=await db!.select().from(approvalRequests).where(sql`id=${approval.id}`)
  expect(persisted.inputPreview).toMatchObject({key:'[REDACTED]',value:'runtime-value'});expect(persisted.redactedPaths).toContain('key');expect(persisted.enforcedKeys).toEqual(['key'])
  expect((await request('/api/v1/approvals/'+approval.id+'/approve','POST',{})).status).toBe(200)
  const resumed=await execute({idempotencyKey:'one-approved-call'});expect(resumed.status,JSON.stringify(await resumed.clone().json())).toBe(200)
  expect(safeStore.get('review-key')).toBe('runtime-value');expect(safeStore.has('runtime-key')).toBe(false)
  expect((await db!.select().from(approvalReceipts))[0].consumedAt).toBeTruthy()
  const replay=await execute({idempotencyKey:'one-approved-call'});expect(replay.status).toBe(202)
 })

 it.each(['owner','admin','owner,admin','member, admin'])('allows current %s configuration without erasing omitted settings',async managerRole=>{
  await clean();await role(managerRole)
  const response=await request('/api/v1/partials','POST',saved);expect(response.status).toBe(201);const original=(await response.json() as any).partial
  const changed=await request('/api/v1/partials/'+original.id,'PATCH',{isDefault:false});expect(changed.status).toBe(200);expect((await changed.json() as any).partial).toMatchObject({values:saved.values,enforcedKeys:['key'],isDefault:false})
  expect((await request('/api/v1/partials/'+original.id+'/set-default','POST',{isDefault:true})).status).toBe(200)
  expect((await request('/api/v1/partials/'+original.id,'DELETE')).status).toBe(200)
 })
 it('rejects foreign or missing dashboard request provenance, including with a custom header',async()=>{
  await clean()
  for(const headers of [{Origin:'https://foreign.example.test'},{'X-Requested-With':''}]){const response=await request('/api/v1/partials','POST',saved,headers);expect(response.status).toBe(403);expect((await response.json() as any).code).toBe('CSRF_FAILED')}
  expect(await db!.select().from(inputPartials)).toHaveLength(0)
 })
 it.each(['api','service'])('preserves delegated %s writes and API-key workspace scoping',async method=>{
  await clean();await role('member');const f=application(false)
  const credentials=method==='api'?{Authorization:`Bearer ${key}`}:{'X-Service-Key':f.runtime.config.serviceKey!,'X-Org-ID':orgId}
  const headers={...csrf,...credentials,Origin:'https://backend.example.test'}
  const created=await f.app.request('/api/v1/partials',{method:'POST',headers,body:JSON.stringify(saved)});expect(created.status,JSON.stringify(await created.clone().json())).toBe(201);const record=(await created.json() as any).partial
  expect((await f.app.request('/api/v1/partials/'+record.id,{method:'PATCH',headers,body:'{"isDefault":false}'})).status).toBe(200)
  expect((await f.app.request('/api/v1/partials/'+record.id+'/set-default',{method:'POST',headers,body:'{"isDefault":true}'})).status).toBe(200)
  expect((await f.app.request('/api/v1/partials/'+record.id,{method:'DELETE',headers})).status).toBe(200)
  if(method==='api')expect((await f.app.request('/api/v1/partials',{method:'POST',headers,body:JSON.stringify({...saved,workspaceId:'99999999-9999-4999-8999-999999999999'})})).status).toBe(403)
 })
 it('keeps rejected, expired and changed-permission actions from executing',async()=>{
  await clean();await policy()
  const paused=await execute({idempotencyKey:'rejected'});const id=(await paused.json() as any).approval.id
  await role('member');expect((await request('/api/v1/approvals/'+id+'/approve','POST',{})).status).toBe(403)
  await role('admin');expect((await request('/api/v1/approvals/'+id+'/reject','POST',{})).status).toBe(200)
  expect((await execute({idempotencyKey:'rejected'})).status).toBe(202);expect(safeStore.size).toBe(0)
  const expiring=await execute({idempotencyKey:'expired'});const expiryId=(await expiring.json() as any).approval.id
  await db!.update(approvalRequests).set({expiresAt:new Date(Date.now()-1000)}).where(sql`id=${expiryId}`)
  expect((await request('/api/v1/approvals/'+expiryId+'/approve','POST',{})).status).toBe(409)
  expect((await execute({idempotencyKey:'expired'})).status).toBe(202);expect(safeStore.size).toBe(0)
  const approved=await execute({idempotencyKey:'scope-change'});const approvedId=(await approved.json() as any).approval.id
  expect((await request('/api/v1/approvals/'+approvedId+'/approve','POST',{})).status).toBe(200)
  await db!.update(workspaceIntegrations).set({enabledActions:[]}).where(sql`alias='review_state'`)
  expect((await execute({idempotencyKey:'scope-change'})).status).toBe(403);expect(safeStore.size).toBe(0)
 })
 it('disable/delete leave ordinary execution usable and template setup does not add rules by default',async()=>{
  await clean();const configured=await policy()
  expect((await request('/api/v1/approval-policies/'+configured.id,'PATCH',{enabled:false})).status).toBe(200)
  expect((await execute()).status).toBe(200)
  const [preserved]=await db!.select().from(approvalPolicies);expect(preserved).toMatchObject({enabled:false,integrationNames:['review-kv'],approvers:[{type:'org_role',roles:['owner','admin']}]})
  expect((await request('/api/v1/approval-policies/'+configured.id,'DELETE')).status).toBe(200)
  expect((await execute()).status).toBe(200)
  const applied=await request('/api/v1/setup/templates/weavz-agent-starter/apply','POST',{workspaceName:'Default-permissive fixture',createMcpServer:false})
  expect(applied.status,JSON.stringify(await applied.clone().json())).toBe(201)
  expect(await db!.select().from(approvalPolicies)).toHaveLength(0);expect(await db!.select().from(inputPartials)).toHaveLength(0)
 })
})

