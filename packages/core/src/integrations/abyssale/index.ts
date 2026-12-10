import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type Params = Record<string, unknown>

async function request(auth: unknown, path: string, options: { method?: string; query?: Params; body?: unknown; sensitive?: boolean } = {}) {
  const url = new URL(`https://api.abyssale.com${path}`)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const credentials = customAuthPropsWithLegacySecret<Params>(auth, secret => ({ apiKey: secret }), 'Abyssale connection')
  if (typeof credentials.apiKey !== 'string' || !credentials.apiKey.trim()) throw new Error('Abyssale API key is required.')
  const headers: Record<string, string> = { 'x-api-key': credentials.apiKey, Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(url.toString(), { method: options.method ?? 'GET', headers, ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) })
  const text = await response.text()
  let data: unknown = null
  if (text) { try { data = JSON.parse(text) } catch { data = text } }
  if (!response.ok) throw new Error(options.sensitive ? `Abyssale signing secret operation failed (${response.status}).` : `Abyssale API error (${response.status}): ${text || response.statusText}`)
  const total = response.headers.get('x-total-count')
  return total === null ? data : { data, total_count: Number(total) }
}

const id = (label: string) => Property.ShortText({ displayName: label, required: true })
const name = () => Property.ShortText({ displayName: 'Name', required: true })
const page = () => Property.Number({ displayName: 'Page', description: 'One-based page number.', required: false })
const perPage = () => Property.Number({ displayName: 'Page Size', description: 'Maximum 100 results per page.', required: false })
const segment = (value: unknown) => encodeURIComponent(String(value))

const verifyKey = createAction({ name: 'verify_api_key', displayName: 'Verify API Key', description: 'Verify the API key and retrieve its workspace name.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/auth', { method: 'POST' }) } })
const listProjects = createAction({ name: 'list_projects', displayName: 'List Projects', description: 'List projects, optionally filtering by name and paging.', requireAuth: true, props: { name: Property.ShortText({ displayName: 'Name', required: false }), page: page(), per_page: perPage() }, async run(c) { return request(c.auth, '/projects', { query: c.propsValue as Params }) } })
const createProject = createAction({ name: 'create_project', displayName: 'Create Project', description: 'Create a project to organize designs.', requireAuth: true, props: { name: name() }, async run(c) { return request(c.auth, '/projects', { method: 'POST', body: c.propsValue }) } })
const listDesigns = createAction({ name: 'list_designs', displayName: 'List Designs', description: 'Search workspace designs by project, name or type with pagination.', requireAuth: true, props: { project_id: Property.ShortText({ displayName: 'Project ID', required: false }), query: Property.ShortText({ displayName: 'Search Words', required: false }), name: Property.ShortText({ displayName: 'Name', required: false }), type: Property.ShortText({ displayName: 'Types', description: 'Comma-separated design types.', required: false }), page: page(), per_page: perPage() }, async run(c) { return request(c.auth, '/designs', { query: c.propsValue as Params }) } })
const getDesign = createAction({ name: 'get_design', displayName: 'Get Design', description: 'Get a design and its formats and elements.', requireAuth: true, props: { design_id: id('Design ID') }, async run(c) { return request(c.auth, `/designs/${segment(c.propsValue.design_id)}`) } })
const deleteDesign = createAction({ name: 'delete_design', displayName: 'Delete Design', description: 'Delete the specified design from the workspace.', requireAuth: true, props: { design_id: id('Design ID') }, async run(c) { return request(c.auth, `/designs/${segment(c.propsValue.design_id)}`, { method: 'DELETE' }) } })
const renameDesign = createAction({ name: 'rename_design', displayName: 'Rename Design', description: 'Change the name of the specified design.', requireAuth: true, props: { design_id: id('Design ID'), name: name() }, async run(c) { return request(c.auth, `/designs/${segment(c.propsValue.design_id)}/name`, { method: 'PUT', body: { name: c.propsValue.name } }) } })
const moveDesign = createAction({ name: 'move_design', displayName: 'Move Design', description: 'Move a design to a project. Moving resets its approval status.', requireAuth: true, props: { design_id: id('Design ID'), project_id: id('Destination Project ID') }, async run(c) { return request(c.auth, `/designs/${segment(c.propsValue.design_id)}/project`, { method: 'PUT', body: { project_id: c.propsValue.project_id } }) } })
const getFormat = createAction({ name: 'get_design_format', displayName: 'Get Design Format', description: 'Get details for a design format.', requireAuth: true, props: { design_id: id('Design ID'), format: id('Format Name') }, async run(c) { return request(c.auth, `/designs/${segment(c.propsValue.design_id)}/formats/${segment(c.propsValue.format)}`) } })
const generateImage = createAction({ name: 'generate_image', displayName: 'Generate Image', description: 'Render one image from a static design. This consumes generation credits.', requireAuth: true, props: { design_id: id('Design ID'), template_format_name: Property.ShortText({ displayName: 'Format Name', required: false }), elements: Property.Json({ displayName: 'Element Overrides', description: 'Map element names to provider-supported override objects.', required: false }) }, async run(c) { const p = c.propsValue as Params; return request(c.auth, `/banner-builder/${segment(p.design_id)}/generate`, { method: 'POST', body: Object.fromEntries(Object.entries({ template_format_name: p.template_format_name, elements: p.elements }).filter(([,v]) => v !== undefined && v !== null)) }) } })
const getGeneration = createAction({ name: 'get_generation_request', displayName: 'Get Generation Request', description: 'Check an asynchronous generation request.', requireAuth: true, props: { request_id: id('Generation Request ID') }, async run(c) { return request(c.auth, `/generation-request/${segment(c.propsValue.request_id)}`) } })
const getFile = createAction({ name: 'get_generated_file', displayName: 'Get Generated File', description: 'Get a generated file by its ID.', requireAuth: true, props: { banner_id: id('File ID') }, async run(c) { return request(c.auth, `/banners/${segment(c.propsValue.banner_id)}`) } })
const listFonts = createAction({ name: 'list_fonts', displayName: 'List Fonts', description: 'List fonts available in the workspace.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/fonts') } })
const getCredits = createAction({ name: 'get_credits', displayName: 'Get Credits', description: 'Get remaining generation and AI credits.', requireAuth: true, props: {}, async run(c) { return request(c.auth, '/credits') } })

// These actions expose fixed provider operations. Complex provider-specific payloads are
// accepted as JSON so new element and design layer types remain usable.
function jsonOperation(name: string, displayName: string, description: string, path: (p: Params) => string, withId: boolean) {
  return createAction({ name, displayName, description, requireAuth: true,
    props: { ...(withId ? { resource_id: id('Resource ID') } : {}), body: Property.Json({ displayName: 'Request Body', description: 'Provider request object; see the Abyssale API reference for fields.', required: true }) },
    async run(c) { const p = c.propsValue as Params; return request(c.auth, path(p), { method: 'POST', body: p.body }) },
  })
}
function getOperation(name: string, displayName: string, description: string, path: (p: Params) => string, withId: boolean) {
  return createAction({ name, displayName, description, requireAuth: true,
    props: withId ? { resource_id: id('Resource ID') } : {},
    async run(c) { return request(c.auth, path(c.propsValue as Params)) },
  })
}
const asyncGenerate = jsonOperation('generate_media_async', 'Generate Media Asynchronously', 'Generate image, video, GIF, HTML5 or PDF formats asynchronously; consumes credits.', p => `/async/banner-builder/${segment(p.resource_id)}/generate`, true)
const asyncPdf = jsonOperation('generate_multipage_pdf', 'Generate Multi-Page PDF', 'Generate a multi-page PDF asynchronously; consumes credits.', p => `/async/banner-builder/${segment(p.resource_id)}/generate-multipage-pdf`, true)
const removeBackground = jsonOperation('remove_background', 'Remove Background', 'Create an asynchronous background-removal job. Body requires image_url.', () => '/images/remove-background', false)
const textToImage = jsonOperation('text_to_image', 'Generate Image from Prompt', 'Create an asynchronous AI image job. Body requires prompt; consumes credits.', () => '/images/text-to-image', false)
const upscale = jsonOperation('upscale_image', 'Upscale Image', 'Create an asynchronous upscale job. Body requires image_url.', () => '/images/upscale', false)
const exportBanners = jsonOperation('export_files', 'Export Files', 'Create an asynchronous ZIP export. Body requires ids.', () => '/async/banners/export', false)
const duplicateTemplate = jsonOperation('duplicate_template', 'Duplicate Workspace Template', 'Copy a workspace template into a project. Body requires project_id.', p => `/workspace-templates/${segment(p.resource_id)}/use`, true)
const createImport = jsonOperation('create_design_import', 'Create Design Import', 'Create a design import from the provider design JSON schema.', () => '/designs/import/json', false)
const dynamicUrl = jsonOperation('create_dynamic_image_url', 'Create Dynamic Image URL', 'Create a dynamic image URL for a design.', p => `/designs/${segment(p.resource_id)}/dynamic-image-url`, true)
const templates = getOperation('list_workspace_templates', 'List Workspace Templates', 'List workspace templates.', () => '/workspace-templates', false)
const templateCategories = getOperation('list_template_categories', 'List Template Categories', 'List workspace template categories.', () => '/workspace-template-categories', false)
const duplication = getOperation('get_duplication_request', 'Get Duplication Request', 'Poll a workspace template duplication request.', p => `/design-duplication-requests/${segment(p.resource_id)}`, true)
const listImports = getOperation('list_design_imports', 'List Design Imports', 'List design imports.', () => '/designs/import/json', false)
const getImport = getOperation('get_design_import', 'Get Design Import', 'Get a design import status.', p => `/designs/import/json/${segment(p.resource_id)}`, true)
const exportDesign = getOperation('export_design_as_import', 'Export Design as Import', 'Export a design as a design-import JSON payload.', p => `/designs/${segment(p.resource_id)}/as-import`, true)
const assetJob = getOperation('get_asset_job', 'Get Asset Job', 'Poll an asynchronous asset job.', p => `/asset-jobs/${segment(p.resource_id)}`, true)
const aiModels = getOperation('list_ai_models', 'List AI Models', 'List available AI models.', () => '/ai-models', false)
const validateImport = createAction({ name: 'validate_design_import', displayName: 'Validate Design Import', description: 'Validate an import and queue its processing.', requireAuth: true, props: { import_id: id('Import ID') }, async run(c) { return request(c.auth, `/designs/import/json/${segment(c.propsValue.import_id)}`, { method: 'PUT' }) } })

// Signing-secret endpoints return credentials. Return only known non-secret timestamps.
async function signingOperation(auth: unknown, path: string, query?: Params) {
  const data = await request(auth, path, { method: 'POST', query, sensitive: true })
  const value = data && typeof data === 'object' && !Array.isArray(data) ? data as Params : {}
  return Object.fromEntries(['created_at_ts', 'rotated_at_ts', 'previous_secret_expires_at_ts']
    .filter(key => value[key] === null || typeof value[key] === 'number')
    .map(key => [key, value[key]]))
}
const rotateSecret = createAction({ name: 'rotate_signing_secret', displayName: 'Rotate Webhook Signing Secret', description: 'Rotate the workspace secret. Retrieve the new secret directly from Abyssale and update the connection; retain the old secret in the previous-secret field for the 24-hour overlap. Force can invalidate the previous secret immediately.', requireAuth: true, props: { force: Property.Checkbox({ displayName: 'Force Rotation', required: false }) }, async run(c) { return signingOperation(c.auth, '/signing-secret/rotate', c.propsValue.force ? { force: true } : {}) } })
const revokeSecret = createAction({ name: 'revoke_previous_signing_secret', displayName: 'Revoke Previous Signing Secret', description: 'End the previous secret overlap at Abyssale. Also remove the previous secret from the Weavz connection; this action does not change stored credentials.', requireAuth: true, props: {}, async run(c) { return signingOperation(c.auth, '/signing-secret/revoke') } })

const webhookEvent = createTrigger({ name: 'webhook_event', displayName: 'Webhook Event', description: 'Receive signed Abyssale events. Configure the trigger URL in the Abyssale workspace dashboard or as the job callback URL. Signing must be enabled in Abyssale.', type: TriggerStrategy.WEBHOOK, requireAuth: true,
  props: { event_type: Property.StaticDropdown({ displayName: 'Event Type', required: true, options: { options: ['NEW_BANNER', 'NEW_EXPORT', 'NEW_BANNER_BATCH', 'TEMPLATE_STATUS', 'ASSET_JOB_FINALIZED'].map(value => ({ label: value, value })) } }) },
  sampleData: { event_type: 'NEW_BANNER', data: {} },
  async onEnable() {}, async onDisable() {},
  async run(c) {
    const props = c.propsValue as { event_type: string }
    const credentials = customAuthPropsWithLegacySecret<Params>(c.auth, secret => ({ apiKey: secret }), 'Abyssale connection')
    if (typeof credentials.webhookSigningSecret !== 'string' || !credentials.webhookSigningSecret.trim()) throw new Error('Abyssale webhook signing secret is required in the connection.')
    const secrets = [credentials.webhookSigningSecret, credentials.previousWebhookSigningSecret].filter((secret): secret is string => typeof secret === 'string' && !!secret.trim())
    const payload = c.payload as { body?: unknown; rawBody?: unknown; headers?: Record<string, string> }
    if (typeof payload.rawBody !== 'string') throw new Error('Abyssale signature verification requires the raw webhook body.')
    const signature = Object.entries(payload.headers ?? {}).find(([k]) => k.toLowerCase() === 'x-abyssale-signature')?.[1] ?? ''
    const fields = signature.split(',').map(v => v.trim().split('='))
    const timestamp = fields.find(([k]) => k === 't')?.[1] ?? ''
    const signatures = fields.filter(([k]) => k === 'v1').map(([,v]) => v.toLowerCase())
    const seconds = Number(timestamp)
    if (!/^\d+$/.test(timestamp) || !Number.isSafeInteger(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300 || !signatures.length) throw new Error('Invalid or expired Abyssale webhook signature.')
    const encoder = new TextEncoder()
    const message = encoder.encode(`v1:webhook:${timestamp}.${payload.rawBody}`)
    let valid = false
    for (const secret of secrets) {
      const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
      for (const sig of signatures) {
        if (!/^[0-9a-f]{64}$/.test(sig)) continue
        const bytes = Uint8Array.from(sig.match(/../g)!, hex => parseInt(hex, 16))
        if (await crypto.subtle.verify('HMAC', key, bytes, message)) valid = true
      }
    }
    if (!valid) throw new Error('Invalid Abyssale webhook signature.')
    let body: { event_type?: string }
    try { body = JSON.parse(payload.rawBody.replace(/^\uFEFF/, '')) as { event_type?: string } } catch { throw new Error('Invalid Abyssale webhook JSON.') }
    return body?.event_type === props.event_type ? [body] : []
  },
})

export const abyssale = createPiece({ displayName: 'Abyssale', description: 'Generate and manage creative assets and designs.', logoUrl: 'https://weavz.io/integrations/abyssale.svg', authors: [], categories: [PieceCategory.MARKETING], auth: [PieceAuth.SecretText({ displayName: 'API Key', description: 'Workspace API key; use the signed webhook connection for triggers.', required: true }), PieceAuth.CustomAuth({ displayName: 'API Key and Webhook Signing Secrets', description: 'Use for signed webhooks. Retrieve the signing secret directly from Abyssale and store it in this connection.', required: true, props: { apiKey: PieceAuth.SecretText({ displayName: 'API Key', required: true }), webhookSigningSecret: PieceAuth.SecretText({ displayName: 'Webhook Signing Secret', required: false }), previousWebhookSigningSecret: PieceAuth.SecretText({ displayName: 'Previous Webhook Signing Secret', description: 'Keep the previous secret during rotation to verify pending deliveries.', required: false }) } })], actions: [verifyKey, listProjects, createProject, listDesigns, getDesign, deleteDesign, renameDesign, moveDesign, getFormat, generateImage, getGeneration, getFile, listFonts, getCredits, asyncGenerate, asyncPdf, removeBackground, textToImage, upscale, exportBanners, duplicateTemplate, createImport, dynamicUrl, templates, templateCategories, duplication, listImports, getImport, exportDesign, assetJob, aiModels, validateImport, rotateSecret, revokeSecret], triggers: [webhookEvent] })
