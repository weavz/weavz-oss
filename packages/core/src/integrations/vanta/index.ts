import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.vanta.com/v1'

async function vantaRequest(auth: unknown, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${oauthAccessToken(auth, 'Vanta access token')}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Vanta API error (${response.status}): ${error}`)
  }
  return response.json()
}

async function vantaFormRequest(auth: unknown, path: string, form: FormData) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${oauthAccessToken(auth, 'Vanta access token')}` },
    body: form,
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: true }
  if (!response.ok) throw new Error(`Vanta API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

function cursorParams(props: Record<string, unknown>) {
  const params = new URLSearchParams()
  params.set('pageSize', String(props.pageSize ?? 10))
  if (props.pageCursor) params.set('pageCursor', String(props.pageCursor))
  for (const key of ['frameworkMatchesAny', 'status', 'ownerUserId', 'search']) {
    if (props[key]) params.set(key, String(props[key]))
  }
  return params
}

const listVulnerabilitiesAction = createAction({
  name: 'list_vulnerabilities',
  displayName: 'List Vulnerabilities',
  description: 'List all vulnerabilities detected in your organization',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    isFixAvailable: Property.Checkbox({ displayName: 'Fix Available Only', description: 'Filter for vulnerabilities with an available fix', required: false }),
  },
  async run(context) {
    const { pageSize, isFixAvailable } = context.propsValue as unknown as { pageSize?: number; isFixAvailable?: boolean }
    const params = new URLSearchParams()
    params.set('pageSize', String(pageSize ?? 10))
    if (isFixAvailable) params.set('isFixAvailable', 'true')
    return vantaRequest(context.auth, `/vulnerabilities?${params}`)
  },
})

const listTestsAction = createAction({
  name: 'list_tests',
  displayName: 'List Tests',
  description: 'List all compliance tests in your Vanta account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    statusFilter: Property.StaticDropdown({
      displayName: 'Status Filter',
      required: false,
      options: {
        options: [
          { label: 'Failing', value: 'FAILING' },
          { label: 'Passing', value: 'PASSING' },
          { label: 'Disabled', value: 'DISABLED' },
        ],
      },
    }),
  },
  async run(context) {
    const { pageSize, statusFilter } = context.propsValue as unknown as { pageSize?: number; statusFilter?: string }
    const params = new URLSearchParams()
    params.set('pageSize', String(pageSize ?? 10))
    if (statusFilter) params.set('statusFilter', statusFilter)
    return vantaRequest(context.auth, `/tests?${params}`)
  },
})

const listIntegrationsAction = createAction({
  name: 'list_integrations',
  displayName: 'List Integrations',
  description: 'List all integrations connected to your Vanta account',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { pageSize } = context.propsValue as unknown as { pageSize?: number }
    return vantaRequest(context.auth, `/integrations?pageSize=${pageSize ?? 10}`)
  },
})

const listTestResultsAction = createAction({
  name: 'list_test_results',
  displayName: 'List Test Results',
  description: 'Get failing resources for a specific test',
  requireAuth: true,
  props: {
    testId: Property.ShortText({ displayName: 'Test ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { testId, pageSize } = context.propsValue as unknown as { testId: string; pageSize?: number }
    return vantaRequest(context.auth, `/tests/${testId}/results?pageSize=${pageSize ?? 10}`)
  },
})

const listControlsAction = createAction({
  name: 'list_controls',
  displayName: 'List Controls',
  description: 'List controls from the Manage Vanta API.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    frameworkMatchesAny: Property.ShortText({ displayName: 'Framework Matches Any', description: 'Framework key such as soc2, if supported by your tenant.', required: false }),
  },
  async run(context) {
    return vantaRequest(context.auth, `/controls?${cursorParams(context.propsValue as Record<string, unknown>)}`)
  },
})

const listDocumentsAction = createAction({
  name: 'list_documents',
  displayName: 'List Documents',
  description: 'List document evidence records from the Manage Vanta API.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    frameworkMatchesAny: Property.ShortText({ displayName: 'Framework Matches Any', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
  },
  async run(context) {
    return vantaRequest(context.auth, `/documents?${cursorParams(context.propsValue as Record<string, unknown>)}`)
  },
})

const uploadDocumentAction = createAction({
  name: 'upload_document',
  displayName: 'Upload Document Evidence',
  description: 'Attach an evidence file to a Vanta document.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    file: Property.File({ displayName: 'Evidence File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    confirmUpload: Property.Checkbox({ displayName: 'Confirm Upload', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { documentId: string; file: unknown; filename?: string; confirmUpload?: boolean }
    if (props.confirmUpload !== true) throw new Error('Confirm Upload must be checked.')
    const resolved = await resolveFileInput(props.file, { defaultFilename: props.filename ?? 'vanta-document' })
    const form = new FormData()
    form.append('file', new Blob([resolved.bytes], { type: resolved.mimeType }), props.filename ?? resolved.filename ?? 'vanta-document')
    return vantaFormRequest(context.auth, `/documents/${encodeURIComponent(props.documentId)}/uploads`, form)
  },
})

const submitDocumentAction = createAction({
  name: 'submit_document',
  displayName: 'Submit Document For Review',
  description: 'Submit a Vanta document after uploading evidence.',
  requireAuth: true,
  props: {
    documentId: Property.ShortText({ displayName: 'Document ID', required: true }),
    confirmSubmit: Property.Checkbox({ displayName: 'Confirm Submit', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { documentId: string; confirmSubmit?: boolean }
    if (props.confirmSubmit !== true) throw new Error('Confirm Submit must be checked.')
    return vantaRequest(context.auth, `/documents/${encodeURIComponent(props.documentId)}/submit`, 'POST')
  },
})

const listVendorsAction = createAction({
  name: 'list_vendors',
  displayName: 'List Vendors',
  description: 'List Vanta vendors with optional cursor pagination.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
  },
  async run(context) {
    return vantaRequest(context.auth, `/vendors?${cursorParams(context.propsValue as Record<string, unknown>)}`)
  },
})

const getVendorAction = createAction({
  name: 'get_vendor',
  displayName: 'Get Vendor',
  description: 'Get a Vanta vendor by ID.',
  requireAuth: true,
  props: { vendorId: Property.ShortText({ displayName: 'Vendor ID', required: true }) },
  async run(context) {
    return vantaRequest(context.auth, `/vendors/${encodeURIComponent((context.propsValue as { vendorId: string }).vendorId)}`)
  },
})

const listVendorDocumentsAction = createAction({
  name: 'list_vendor_documents',
  displayName: 'List Vendor Documents',
  description: 'List documents attached to a Vanta vendor.',
  requireAuth: true,
  props: {
    vendorId: Property.ShortText({ displayName: 'Vendor ID', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    pageCursor: Property.ShortText({ displayName: 'Page Cursor', required: false }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown> & { vendorId: string }
    return vantaRequest(context.auth, `/vendors/${encodeURIComponent(props.vendorId)}/documents?${cursorParams(props)}`)
  },
})

const vantaAuth = PieceAuth.OAuth2({
  displayName: 'Vanta Manage API OAuth2',
  description: 'Connect a Manage Vanta client-credentials app configured in Weavz.',
  required: true,
  authUrl: 'https://app.vanta.com/oauth/authorize',
  tokenUrl: 'https://api.vanta.com/oauth/token',
  scope: ['vanta-api.all:read', 'vanta-api.all:write', 'vanta-api.documents:upload'],
})
;(vantaAuth as unknown as { grantType: string; authorizationMethod: string }).grantType = 'client_credentials'
;(vantaAuth as unknown as { grantType: string; authorizationMethod: string }).authorizationMethod = 'BODY'

export const vanta = createPiece({
  displayName: 'Vanta',
  description: 'Security and compliance automation platform for SOC 2, ISO 27001, and more',
  logoUrl: 'https://cdn.prod.website-files.com/64009032676f24f376f002fc/64640dc6cfa20416724f822e_favicon-32x32.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: vantaAuth,
  actions: [
    listVulnerabilitiesAction,
    listTestsAction,
    listIntegrationsAction,
    listTestResultsAction,
    listControlsAction,
    listDocumentsAction,
    uploadDocumentAction,
    submitDocumentAction,
    listVendorsAction,
    getVendorAction,
    listVendorDocumentsAction,
  ],
  triggers: [],
})
