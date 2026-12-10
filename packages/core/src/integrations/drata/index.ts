import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://public-api.drata.com'

async function drataRequest(apiKey: string, path: string, method = 'GET', body?: BodyInit | Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: body instanceof FormData ? body : JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Drata API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listControlsAction = createAction({
  name: 'list_controls',
  displayName: 'List Controls',
  description: 'List all compliance controls in your Drata account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    return drataRequest(context.auth as unknown as string, `/public/controls?${params}`)
  },
})

const listPersonnelAction = createAction({
  name: 'list_personnel',
  displayName: 'List Personnel',
  description: 'List all personnel records in your Drata account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    return drataRequest(context.auth as unknown as string, `/public/personnel?${params}`)
  },
})

const listVendorsAction = createAction({
  name: 'list_vendors',
  displayName: 'List Vendors',
  description: 'List all vendors in your Drata account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    return drataRequest(context.auth as unknown as string, `/public/vendors?${params}`)
  },
})

const listRisksAction = createAction({
  name: 'list_risks',
  displayName: 'List Risks',
  description: 'List all risks in your Drata account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    return drataRequest(context.auth as unknown as string, `/public/risks?${params}`)
  },
})

const listAssetsAction = createAction({
  name: 'list_assets',
  displayName: 'List Assets',
  description: 'List all assets tracked in your Drata account',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const { page, limit } = context.propsValue as unknown as { page?: number; limit?: number }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 25))
    return drataRequest(context.auth as unknown as string, `/public/assets?${params}`)
  },
})

const listEventsAction = createAction({
  name: 'list_events',
  displayName: 'List Events',
  description: 'Retrieve Drata Public API event/audit data with optional pagination and search filters.',
  requireAuth: true,
  props: {
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
    q: Property.ShortText({ displayName: 'Search Query', required: false }),
  },
  async run(context) {
    const { page, limit, q } = context.propsValue as unknown as { page?: number; limit?: number; q?: string }
    const params = new URLSearchParams()
    params.set('page', String(page ?? 1))
    params.set('limit', String(limit ?? 50))
    if (q) params.set('q', q)
    return drataRequest(context.auth as unknown as string, `/public/events?${params}`)
  },
})

const uploadUserDocumentAction = createAction({
  name: 'upload_user_document',
  displayName: 'Upload User Evidence Document',
  description: 'Upload training or compliance evidence directly to a Drata user/personnel record.',
  requireAuth: true,
  props: {
    userId: Property.ShortText({ displayName: 'User ID', required: true }),
    type: Property.StaticDropdown({
      displayName: 'Document Type',
      required: true,
      defaultValue: 'SEC_TRAINING',
      options: {
        options: [
          { label: 'Security Training', value: 'SEC_TRAINING' },
          { label: 'HIPAA Training Evidence', value: 'HIPAA_TRAINING_EVIDENCE' },
          { label: 'NIST AI Training Evidence', value: 'NIST_AI_TRAINING_EVIDENCE' },
        ],
      },
    }),
    file: Property.File({ displayName: 'Evidence File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { userId: string; type: string; file: unknown; filename?: string; confirmUpload?: boolean }
    if (props.confirmUpload !== true) throw new Error('Confirm Upload must be checked.')
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename ?? 'drata-evidence' })
    const form = new FormData()
    form.append('type', props.type)
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), props.filename ?? resolved.filename ?? 'drata-evidence')
    return drataRequest(context.auth as unknown as string, `/public/users/${encodeURIComponent(props.userId)}/documents`, 'POST', form)
  },
})

export const drata = createPiece({
  displayName: 'Drata',
  description: 'Compliance automation platform for SOC 2, ISO 27001, HIPAA, and more',
  logoUrl: 'https://cdn.activepieces.com/pieces/drata.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Drata API key (Bearer token)',
    required: true,
  }),
  actions: [listControlsAction, listPersonnelAction, listVendorsAction, listRisksAction, listAssetsAction, listEventsAction, uploadUserDocumentAction],
  triggers: [],
})
