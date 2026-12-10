import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const auth = PieceAuth.SecretText({ displayName: 'API Token', required: true })
const projectId = Property.ShortText({ displayName: 'Project ID', required: true })
const name = Property.ShortText({ displayName: 'Name', required: true })
const description = Property.LongText({ displayName: 'Description', required: false })
const id = (v: string) => { if (!/^[1-9]\d{0,14}$/.test(v)) throw new Error('Valid numeric project ID required.'); return v }
const escape = (v: string) => { if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) throw new Error('Text contains invalid XML characters.'); return v.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!)) }
const xmlBody = (type: 'project' | 'task', n: string, d?: string) => { if (!n.trim() || n.length > 300 || (d?.length || 0) > 5000) throw new Error('Valid name and description required.'); return `<${type}><name>${escape(n)}</name>${d !== undefined ? `<description>${escape(d)}</description>` : ''}</${type}>` }
const unknown = { status: 'unknown', message: 'Creation may have succeeded. Check Worksnaps before retrying.' } as const
async function request(authValue: unknown, path: string, body?: string) {
  const token = secretTextValue(authValue)
  if (!/^[\x21-\x39\x3b-\x7e]+$/.test(token)) throw new Error('Valid Worksnaps API token required.')
  let r: Response
  try { r = await fetch(`https://api.worksnaps.com/api/${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: `Basic ${btoa(`${token}:`)}`, Accept: 'application/xml', ...(body ? { 'Content-Type': 'application/xml' } : {}) }, ...(body ? { body } : {}) }) }
  catch { if (body) return unknown; throw new Error('Worksnaps request failed.') }
  if (body && (r.status >= 500 || (r.ok && r.status !== 201))) return unknown
  if (r.status !== (body ? 201 : 200)) throw new Error(`Worksnaps request failed (${r.status}).`)
  if (!r.body) { if (body) return unknown; throw new Error('Unexpected Worksnaps response.') }
  const reader = r.body.getReader(); const chunks: Uint8Array[]=[]; let size=0
  try { while (true) { const part=await reader.read(); if(part.done)break; size+=part.value.length; if(size>1024*1024){await reader.cancel();throw new Error(body ? 'Response exceeds size limit; check provider before retrying.' : 'Response exceeds size limit.')} chunks.push(part.value) } } catch (error) { if (body) return unknown; throw error } finally { reader.releaseLock() }
  const bytes=new Uint8Array(size);let offset=0;for(const part of chunks){bytes.set(part,offset);offset+=part.length}
  const xml=new TextDecoder().decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml)!==true) { if (body) return unknown; throw new Error('Unexpected Worksnaps response.') }
  const parsed=new XMLParser({ignoreAttributes:true,parseTagValue:false,processEntities:true}).parse(xml) as Record<string,any>
  if (body) { const object=path==='projects.xml'?parsed?.reply?.project:parsed?.reply?.task; if (String(parsed?.reply?.status)!=='1' || !/^[1-9]\d*$/.test(String(object?.id || ''))) return unknown; return { id:String(object.id) } }
  const redact=(v:unknown):unknown=>{if(typeof v==='string')return v.split(token).join('[redacted]');if(Array.isArray(v))return v.map(redact);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k.split(token).join('[redacted]'),redact(x)]));return v}
  return redact(parsed)
}
const list=createAction({name:'list_projects',displayName:'List Projects',description:'List projects accessible to the connected user.',requireAuth:true,props:{},async run(c){return request(c.auth,'projects.xml')}})
const tasks=createAction({name:'list_tasks',displayName:'List Project Tasks',description:'List tasks in a project.',requireAuth:true,props:{project_id:projectId},async run(c){return request(c.auth,`projects/${id(c.propsValue.project_id)}/tasks.xml`)}})
const createProject=createAction({name:'create_project',displayName:'Create Project',description:'Create a project. Check provider before retrying an uncertain request.',requireAuth:true,props:{name,description},async run(c){const p=c.propsValue;return request(c.auth,'projects.xml',xmlBody('project',p.name,p.description))}})
const createTask=createAction({name:'create_task',displayName:'Create Project Task',description:'Create a task. Check provider before retrying an uncertain request.',requireAuth:true,props:{project_id:projectId,name,description},async run(c){const p=c.propsValue;return request(c.auth,`projects/${id(p.project_id)}/tasks.xml`,xmlBody('task',p.name,p.description))}})
export const worksnaps=createPiece({displayName:'Worksnaps',description:'Manage projects and tasks.',logoUrl:'https://weavz.io/integrations/worksnaps.svg',authors:[],categories:[PieceCategory.PRODUCTIVITY],auth,actions:[list,tasks,createProject,createTask],triggers:[]})
