import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
const seg = (v: unknown) => encodeURIComponent(String(v))
const account = () => Property.ShortText({ displayName: 'Account Name', required: true })
const project = () => Property.ShortText({ displayName: 'Project Slug', required: true })
async function request(auth: unknown, path: string, method = 'GET', body?: unknown) {
  const res = await fetch(`https://ci.appveyor.com/api${path}`, { method, headers: { Authorization: `Bearer ${secretTextValue(auth)}`, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const text = await res.text()
  if (!res.ok) throw new Error(`AppVeyor API error (${res.status}): ${text}`)
  return text ? JSON.parse(text) : { success: true }
}
const list = createAction({ name: 'list_projects', displayName: 'List Projects', description: 'List accessible projects.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/projects') } })
const get = createAction({ name: 'get_project', displayName: 'Get Project', description: 'Get a project and its latest build.', requireAuth: true, props: { accountName: account(), projectSlug: project() }, async run(c) { return request(c.auth, `/projects/${seg(c.propsValue.accountName)}/${seg(c.propsValue.projectSlug)}`) } })
const start = createAction({ name: 'start_build', displayName: 'Start Build', description: 'Start a project build; optionally specify a branch and commit.', requireAuth: true, props: { accountName: account(), projectSlug: project(), branch: Property.ShortText({ displayName: 'Branch', required: false }), commitId: Property.ShortText({ displayName: 'Commit ID', required: false }) }, async run(c) { return request(c.auth, '/builds', 'POST', c.propsValue) } })
const rerun = createAction({ name: 'rerun_build', displayName: 'Re-run Build', description: 'Re-run a build, optionally only incomplete jobs.', requireAuth: true, props: { buildId: Property.Number({ displayName: 'Build ID', required: true }), reRunIncomplete: Property.Checkbox({ displayName: 'Only Incomplete Jobs', required: false }) }, async run(c) { return request(c.auth, '/builds', 'PUT', c.propsValue) } })
const cancel = createAction({ name: 'cancel_build', displayName: 'Cancel Build', description: 'Cancel a running build by version.', requireAuth: true, props: { accountName: account(), projectSlug: project(), buildVersion: Property.ShortText({ displayName: 'Build Version', required: true }) }, async run(c) { const p = c.propsValue; return request(c.auth, `/builds/${seg(p.accountName)}/${seg(p.projectSlug)}/${seg(p.buildVersion)}`, 'DELETE') } })
const remove = createAction({ name: 'delete_build', displayName: 'Delete Build', description: 'Delete a build by its numeric ID.', requireAuth: true, props: { buildId: Property.Number({ displayName: 'Build ID', required: true }) }, async run(c) { return request(c.auth, `/builds/${seg(c.propsValue.buildId)}`, 'DELETE') } })
export const appveyor = createPiece({ displayName: 'AppVeyor', description: 'Manage CI projects and builds.', logoUrl: 'https://weavz.io/integrations/appveyor.svg', authors: [], categories: [PieceCategory.DEVELOPER_TOOLS], auth: PieceAuth.SecretText({ displayName: 'Account API Token', description: 'Use an account-level API token.', required: true }), actions: [list, get, start, rerun, cancel, remove], triggers: [] })
