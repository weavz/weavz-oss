import { and, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { endUsers, members, skills, type Database, type Skill } from '@weavz/core/db'
import type { AuthContext } from '@weavz/core/auth'
import type { Runtime } from '@weavz/core/providers'
import { verifyOrgWorkspaceAccess } from '../workspaces/access'
import { findAuthenticatedWorkspaceEndUser, ensureAuthenticatedWorkspaceEndUser } from '../end-users/authenticated'
import {
  createSkillSchema, deleteSkillSchema, listSkillsSchema, skillLibrarySchema,
  updateSkillSchema, MAX_SKILLS_PER_LIBRARY, MAX_SKILLS_PER_ORG,
  type SkillLibrary,
} from '../../schemas/skills'

export type SkillActor =
  | { type: 'api_key'; orgId: string; auth: AuthContext }
  | { type: 'session'; orgId: string; authUserId: string }
  | { type: 'mcp'; orgId: string; workspaceId: string; endUserId: string }

type LibraryAccess = { orgId: string; workspaceId: string; scope: 'end_user' | 'workspace'; endUserId?: string; canWrite: boolean }
export const SKILL_INSTRUCTION_NOTICE = 'User-authored task instructions. Reading a skill does not run actions, connect accounts, or grant app permissions.'

export class SkillError extends Error {
  constructor(message: string, public code: string, public status: 400 | 403 | 404 | 409 | 429 | 503) { super(message) }
}
const missing = () => new SkillError('Skill not found in this library.', 'SKILL_NOT_FOUND', 404)
const uuid = z.string().uuid()

async function freshRole(db: Database, orgId: string, authUserId: string): Promise<string | undefined> {
  const [member] = await db.select({ role: members.role }).from(members)
    .where(and(eq(members.organizationId, orgId), eq(members.userId, authUserId))).limit(1)
  return member?.role
}
const manager = (role?: string) => role?.split(',').some(part => ['owner', 'admin'].includes(part.trim())) ?? false

async function libraryAccess(runtime: Runtime, actor: SkillActor, library: SkillLibrary, createIdentity = false): Promise<LibraryAccess> {
  if (actor.type === 'api_key' && (actor.auth.authMethod !== 'api_key' || actor.auth.orgId !== actor.orgId)) throw new SkillError('Customer API key required.', 'SKILL_ACCESS_DENIED', 403)
  if (actor.type === 'mcp' && actor.workspaceId !== library.workspaceId) throw new SkillError('Skill workspace does not match this authorization.', 'SKILL_ACCESS_DENIED', 403)
  const access = await verifyOrgWorkspaceAccess(runtime.db, actor.type === 'api_key' ? actor.auth : undefined, actor.orgId, library.workspaceId)
  if (!access.allowed) throw new SkillError(access.error, access.code, access.status)
  if (actor.type !== 'api_key' && library.endUserId !== undefined) throw new SkillError('This library uses the identity from your current authorization. Omit endUserId.', 'SKILL_IDENTITY_REQUIRED', 400)

  let role: string | undefined
  let endUser: typeof endUsers.$inferSelect | undefined
  if (actor.type === 'session') {
    role = await freshRole(runtime.db, actor.orgId, actor.authUserId)
    if (!role) throw new SkillError('Current workspace membership required.', 'SKILL_ACCESS_DENIED', 403)
    if (library.scope === 'end_user') {
      const identity = { orgId: actor.orgId, workspaceId: library.workspaceId, authUserId: actor.authUserId }
      if (createIdentity) {
        const result = await ensureAuthenticatedWorkspaceEndUser(runtime, identity)
        if ('quota' in result) throw new SkillError('A personal library could not be created within the current account allowance.', 'END_USER_QUOTA_EXCEEDED', 429)
        endUser = result.endUser
      } else endUser = await findAuthenticatedWorkspaceEndUser(runtime.db, identity)
    }
  } else if (actor.type === 'mcp') {
    if (!uuid.safeParse(actor.endUserId).success) throw new SkillError('An authenticated workspace user is required.', 'SKILL_IDENTITY_REQUIRED', 403)
    const [found] = await runtime.db.select().from(endUsers).where(and(eq(endUsers.id, actor.endUserId), eq(endUsers.orgId, actor.orgId), eq(endUsers.workspaceId, library.workspaceId))).limit(1)
    if (!found) throw new SkillError('An authenticated workspace user is required.', 'SKILL_IDENTITY_REQUIRED', 403)
    endUser = found
    if (found.authUserId) role = await freshRole(runtime.db, actor.orgId, found.authUserId)
  } else if (library.scope === 'end_user') {
    if (!library.endUserId) throw new SkillError('endUserId is required for a personal library and must be your customer’s external identity.', 'SKILL_IDENTITY_REQUIRED', 400)
    const [found] = await runtime.db.select().from(endUsers).where(and(eq(endUsers.orgId, actor.orgId), eq(endUsers.workspaceId, library.workspaceId), eq(endUsers.externalId, library.endUserId))).limit(1)
    if (!found) throw new SkillError('End user not found in this workspace.', 'END_USER_NOT_FOUND', 404)
    endUser = found
  }
  return {
    orgId: actor.orgId, workspaceId: library.workspaceId, scope: library.scope,
    ...(library.scope === 'end_user' && endUser ? { endUserId: endUser.id } : {}),
    canWrite: library.scope === 'end_user' || actor.type === 'api_key' || manager(role),
  }
}

function libraryWhere(library: LibraryAccess): SQL {
  return and(eq(skills.orgId, library.orgId), eq(skills.workspaceId, library.workspaceId), eq(skills.scope, library.scope), library.scope === 'workspace' ? isNull(skills.endUserId) : library.endUserId ? eq(skills.endUserId, library.endUserId) : sql`false`)!
}
function requireWrite(library: LibraryAccess) {
  if (!library.canWrite) throw new SkillError('An organization owner or admin must change shared workspace skills.', 'SKILL_MANAGER_REQUIRED', 403)
  if (library.scope === 'end_user' && !library.endUserId) throw missing()
}
function forDatabase(runtime: Runtime, db: Database): Runtime { return { ...runtime, db } }
async function withSkillLock<T>(runtime: Runtime, orgId: string, action: (db: Database) => Promise<T>): Promise<T> {
  return runtime.db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`skill-library:${orgId}`}, 0))`)
    return action(tx as Database)
  }, { isolationLevel: 'read committed' })
}

const metadataColumns = {
  id: skills.id, workspaceId: skills.workspaceId, scope: skills.scope, slug: skills.slug,
  name: skills.name, description: skills.description, tags: skills.tags, enabled: skills.enabled,
  version: skills.version, createdAt: skills.createdAt, updatedAt: skills.updatedAt,
}
export function skillMetadata(row: Skill) {
  return { id: row.id, workspaceId: row.workspaceId, scope: row.scope, slug: row.slug, name: row.name,
    description: row.description, tags: row.tags, enabled: row.enabled, version: row.version,
    createdAt: row.createdAt, updatedAt: row.updatedAt }
}
const skillContent = (row: Skill) => ({ ...skillMetadata(row), markdown: row.markdown })
function knownWriteError(error: unknown): never {
  const value = error as { code?: string; cause?: { code?: string } }
  if (value.code === '23505' || value.cause?.code === '23505') throw new SkillError('A skill with this slug already exists in this library.', 'SKILL_SLUG_EXISTS', 409)
  throw error
}

export async function listSkills(runtime: Runtime, actor: SkillActor, raw: unknown) {
  const input = listSkillsSchema.parse(raw)
  const library = await libraryAccess(runtime, actor, input)
  const filters: SQL[] = [libraryWhere(library)]
  if (!input.includeDisabled) filters.push(eq(skills.enabled, true))
  if (input.query) {
    const pattern = '%' + input.query.replace(/[\\%_]/g, value => '\\' + value) + '%'
    filters.push(or(ilike(skills.name, pattern), ilike(skills.slug, pattern), ilike(skills.description, pattern))!)
  }
  if (input.tag) filters.push(sql`${skills.tags} @> ${JSON.stringify([input.tag])}::jsonb`)
  const where = and(...filters)
  const [rows, counts] = await Promise.all([
    runtime.db.select(metadataColumns).from(skills).where(where).orderBy(desc(skills.updatedAt), skills.id).limit(input.limit).offset(input.offset),
    runtime.db.select({ total: sql<number>`count(*)::int` }).from(skills).where(where),
  ])
  return { skills: rows, pagination: { limit: input.limit, offset: input.offset, total: counts[0]?.total ?? 0 }, permissions: { canWrite: library.canWrite } }
}

export async function readSkill(runtime: Runtime, actor: SkillActor, id: string, raw: unknown) {
  uuid.parse(id)
  const input = skillLibrarySchema.strict().parse(raw)
  const library = await libraryAccess(runtime, actor, input)
  const [row] = await runtime.db.select().from(skills).where(and(eq(skills.id, id), libraryWhere(library))).limit(1)
  if (!row) throw missing()
  return { skill: skillContent(row), permissions: { canWrite: library.canWrite }, instructionNotice: SKILL_INSTRUCTION_NOTICE }
}

export async function createSkill(runtime: Runtime, actor: SkillActor, raw: unknown) {
  const input = createSkillSchema.parse(raw)
  // Only explicit personal creation may provision the signed-in user's identity.
  // Do that before the skill lock to avoid nesting independent admission locks.
  if (actor.type === 'session' && input.scope === 'end_user') await libraryAccess(runtime, actor, input, true)
  try {
    return await withSkillLock(runtime, actor.orgId, async db => {
      const library = await libraryAccess(forDatabase(runtime, db), actor, input)
      requireWrite(library)
      const [organizationCount] = await db.select({ total: sql<number>`count(*)::int` }).from(skills).where(eq(skills.orgId, actor.orgId))
      if ((organizationCount?.total ?? 0) >= MAX_SKILLS_PER_ORG) throw new SkillError(`This organization reached its current technical limit of ${MAX_SKILLS_PER_ORG} skills. Remove an unused skill before adding another.`, 'SKILL_ORGANIZATION_FULL', 429)
      const [libraryCount] = await db.select({ total: sql<number>`count(*)::int` }).from(skills).where(libraryWhere(library))
      if ((libraryCount?.total ?? 0) >= MAX_SKILLS_PER_LIBRARY) throw new SkillError(`This library reached its current technical limit of ${MAX_SKILLS_PER_LIBRARY} skills. Remove an unused skill before adding another.`, 'SKILL_LIBRARY_FULL', 429)
      const [row] = await db.insert(skills).values({ orgId: library.orgId, workspaceId: library.workspaceId, scope: library.scope,
        endUserId: library.scope === 'end_user' ? library.endUserId : null,
        slug: input.slug, name: input.name, description: input.description, markdown: input.markdown, tags: input.tags, enabled: input.enabled }).returning()
      return { skill: skillContent(row), permissions: { canWrite: true } }
    })
  } catch (error) { return knownWriteError(error) }
}

export async function updateSkill(runtime: Runtime, actor: SkillActor, id: string, raw: unknown) {
  uuid.parse(id)
  const input = updateSkillSchema.parse(raw)
  try {
    return await withSkillLock(runtime, actor.orgId, async db => {
      const library = await libraryAccess(forDatabase(runtime, db), actor, input)
      requireWrite(library)
      const patch: Partial<Skill> = { updatedAt: new Date() }
      for (const key of ['slug', 'name', 'description', 'markdown', 'tags', 'enabled'] as const) if (input[key] !== undefined) (patch as Record<string, unknown>)[key] = input[key]
      const [row] = await db.update(skills).set({ ...patch, version: sql`${skills.version} + 1` }).where(and(eq(skills.id, id), libraryWhere(library), eq(skills.version, input.expectedVersion))).returning()
      if (!row) {
        const [current] = await db.select({ id: skills.id }).from(skills).where(and(eq(skills.id, id), libraryWhere(library))).limit(1)
        if (!current) throw missing()
        throw new SkillError('This skill changed since you opened it. Reload the latest version before saving.', 'SKILL_CONFLICT', 409)
      }
      return { skill: skillContent(row), permissions: { canWrite: true } }
    })
  } catch (error) { return knownWriteError(error) }
}

export async function deleteSkill(runtime: Runtime, actor: SkillActor, id: string, raw: unknown) {
  uuid.parse(id)
  const input = deleteSkillSchema.parse(raw)
  return withSkillLock(runtime, actor.orgId, async db => {
    const library = await libraryAccess(forDatabase(runtime, db), actor, input)
    requireWrite(library)
    const [removed] = await db.delete(skills).where(and(eq(skills.id, id), libraryWhere(library), eq(skills.version, input.expectedVersion))).returning({ id: skills.id })
    if (!removed) {
      const [current] = await db.select({ id: skills.id }).from(skills).where(and(eq(skills.id, id), libraryWhere(library))).limit(1)
      if (!current) throw missing()
      throw new SkillError('This skill changed since you opened it. Reload the latest version before deleting.', 'SKILL_CONFLICT', 409)
    }
    return { deleted: true, id: removed.id }
  })
}
