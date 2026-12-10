import { Hono } from 'hono'
import { z } from 'zod'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, requireOrg, zodErrorDetails } from './_helpers'
import { createSkill, deleteSkill, listSkills, readSkill, SkillError, updateSkill, type SkillActor } from '../lib/skills/service'

const route = new Hono<AppBindings>()

function actor(c: AppContext): SkillActor {
  const auth = c.get('authContext')
  if (auth?.authMethod === 'api_key') return { type: 'api_key', orgId: auth.orgId, auth }
  if (auth?.authMethod === 'session' && auth.userId) return { type: 'session', orgId: auth.orgId, authUserId: auth.userId }
  throw new SkillError('A customer API key or dashboard session is required.', 'SKILL_ACCESS_DENIED', 403)
}
async function body(request: Request) {
  const limit = 64 * 1024 * 6 + 16 * 1024
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new SkillError('Skill request is too large.', 'SKILL_INPUT_LIMIT', 400)
  const reader = request.body?.getReader()
  if (!reader) return {}
  const chunks: Uint8Array[] = []; let size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) { await reader.cancel(); throw new SkillError('Skill request is too large.', 'SKILL_INPUT_LIMIT', 400) }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new SkillError('Invalid JSON.', 'VALIDATION_ERROR', 400) }
}
async function handle(c: AppContext, action: (current: SkillActor) => Promise<unknown>, write = false, status: 200 | 201 = 200) {
  c.header('Cache-Control', 'no-store')
  try {
    const current = actor(c)
    if (write && current.type === 'session') {
      const origin = c.req.header('Origin')
      const allowed = [c.get('runtime').config.publicUrl, c.get('runtime').config.dashboardUrl].filter(Boolean).map(value => new URL(value!).origin)
      if (origin ? !allowed.includes(origin) : !c.req.header('x-requested-with')) throw new SkillError('A same-origin dashboard request is required.', 'CSRF_FAILED', 403)
    }
    return c.json(await action(current), status)
  } catch (error) {
    if (error instanceof SkillError) return errorResponse(c, error.status, error.message, error.code)
    if (error instanceof z.ZodError) return errorResponse(c, 400, 'Invalid skill request.', 'VALIDATION_ERROR', zodErrorDetails(error))
    return errorResponse(c, 503, 'Skills could not be loaded or saved. Try again.', 'SKILLS_UNAVAILABLE')
  }
}

route.get('/api/v1/skills', requireOrg, c => handle(c, current => listSkills(c.get('runtime'), current, c.req.query())))
route.post('/api/v1/skills', requireOrg, c => handle(c, async current => createSkill(c.get('runtime'), current, await body(c.req.raw)), true, 201))
route.get('/api/v1/skills/:id', requireOrg, c => handle(c, current => readSkill(c.get('runtime'), current, c.req.param('id')!, c.req.query())))
route.patch('/api/v1/skills/:id', requireOrg, c => handle(c, async current => updateSkill(c.get('runtime'), current, c.req.param('id')!, await body(c.req.raw)), true))
route.delete('/api/v1/skills/:id', requireOrg, c => handle(c, current => deleteSkill(c.get('runtime'), current, c.req.param('id')!, { ...c.req.query(), expectedVersion: Number(c.req.query('expectedVersion')) }), true))

export default route
