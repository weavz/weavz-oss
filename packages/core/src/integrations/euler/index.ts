import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type EulerAuth = {
  accessToken: string
  mcpUrl?: string
  manifestUrl?: string
}

type EulerContext = {
  auth?: unknown
  propsValue: Record<string, unknown>
  store?: {
    get(key: string): Promise<unknown>
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
  }
}

type ToolParamType = 'string' | 'integer' | 'number' | 'boolean' | 'array' | 'array | string'

type ToolParam = {
  name: string
  type: ToolParamType
  required?: boolean
  description?: string
}

const MCP_URL = 'https://mcp.eulerapp.com/mcp'
const MANIFEST_URL = 'https://mcp.eulerapp.com/public/docs.json'

const authMarkdown = `
## EULER setup

EULER publishes an official remote MCP server for partner relationship management at \`https://mcp.eulerapp.com/mcp\`.

Connect EULER through its OAuth 2.1 with PKCE flow, approve the customer/partner accounts that Claude or Weavz may use, then provide the resulting bearer access token here.

The official source of truth for tool coverage is the EULER MCP connector reference and JSON manifest. Weavz calls the MCP server directly and does not depend on private EULER application APIs.
`

export const eulerAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    accessToken: PieceAuth.SecretText({
      displayName: 'Access Token',
      description: 'OAuth bearer token from the official EULER MCP consent flow.',
      required: true,
    }),
    mcpUrl: Property.ShortText({
      displayName: 'MCP URL',
      description: 'Defaults to https://mcp.eulerapp.com/mcp.',
      required: false,
    }),
    manifestUrl: Property.ShortText({
      displayName: 'Manifest URL',
      description: 'Defaults to https://mcp.eulerapp.com/public/docs.json.',
      required: false,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await mcpRequest(getAuth(auth), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate EULER MCP credentials: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): EulerAuth {
  if (typeof auth === 'string') return { accessToken: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: EulerAuth }).props
    : auth as EulerAuth | undefined
  if (!value?.accessToken) throw new Error('EULER access token is required.')
  return value
}

function mcpUrl(auth: EulerAuth): string {
  return (auth.mcpUrl || MCP_URL).replace(/\/+$/, '')
}

function manifestUrl(auth: EulerAuth): string {
  return auth.manifestUrl || MANIFEST_URL
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return undefined
}

function cleanObject(values: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    cleaned[key] = value
  }
  return cleaned
}

function sseJson(text: string): Record<string, unknown> {
  const dataLines = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
  const data = dataLines.join('\n').trim()
  if (!data) throw new Error('EULER MCP response did not include a data event.')
  const parsed = JSON.parse(data)
  if (!objectValue(parsed)) throw new Error('EULER MCP response was not a JSON object.')
  return parsed as Record<string, unknown>
}

function parseJsonObject(text: string): Record<string, unknown> {
  if (!text.trim()) return {}
  const parsed = JSON.parse(text)
  return objectValue(parsed) ?? {}
}

function unwrapMcpResult(message: Record<string, unknown>) {
  const error = objectValue(message.error)
  if (error) throw new Error(`EULER MCP error: ${String(error.message ?? JSON.stringify(error))}`)
  const result = objectValue(message.result)
  const content = Array.isArray(result?.content) ? result.content : undefined
  if (content?.length === 1) {
    const item = objectValue(content[0])
    if (item?.type === 'text' && typeof item.text === 'string') {
      try {
        return JSON.parse(item.text)
      } catch {
        return { text: item.text }
      }
    }
  }
  return result ?? message
}

async function mcpRequest(auth: EulerAuth, payload: Record<string, unknown>) {
  const response = await fetch(mcpUrl(auth), {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`EULER MCP error (${response.status}): ${text}`)
  const contentType = response.headers.get('content-type') ?? ''
  const message = contentType.includes('text/event-stream') ? sseJson(text) : parseJsonObject(text)
  return unwrapMcpResult(message)
}

async function callTool(auth: EulerAuth, name: string, args: Record<string, unknown>) {
  return mcpRequest(auth, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name,
      arguments: args,
    },
  })
}

function labelFor(value: string): string {
  return value
    .split(/[_-]/)
    .map((part) => part ? `${part[0].toUpperCase()}${part.slice(1)}` : part)
    .join(' ')
}

function dropdownOptions(values: string[]) {
  return { options: values.map((value) => ({ label: labelFor(value), value })) }
}

function paramProperty(param: ToolParam) {
  const displayName = labelFor(param.name)
  const description = param.description
  const required = param.required === true
  if (param.name === 'action' && param.description) {
    return Property.ShortText({ displayName, description, required })
  }
  switch (param.type) {
    case 'boolean':
      return Property.Checkbox({ displayName, description, required })
    case 'integer':
    case 'number':
      return Property.Number({ displayName, description, required })
    case 'array':
      return Property.Array({ displayName, description, required })
    case 'array | string':
      return Property.Json({ displayName, description, required })
    case 'string':
    default:
      if (param.name === 'html' || param.name === 'description' || param.name === 'details') {
        return Property.LongText({ displayName, description, required })
      }
      return Property.ShortText({ displayName, description, required })
  }
}

function toolProps(params: ToolParam[], actions?: string[], destructive = false) {
  const props: Record<string, any> = {}
  for (const param of params) {
    if (param.name === 'action' && actions?.length) {
      props.action = Property.StaticDropdown({
        displayName: 'Action',
        required: true,
        options: dropdownOptions(actions),
      })
    } else {
      props[param.name] = paramProperty(param)
    }
  }
  if (destructive) {
    props.confirmDestructiveAction = Property.Checkbox({
      displayName: 'Confirm Destructive Action',
      description: 'Required for tools that can send external email, delete records, publish/archive flows, or change assignments.',
      required: false,
    })
  }
  return props
}

function argsFromProps(props: Record<string, unknown>, params: ToolParam[]): Record<string, unknown> {
  const args: Record<string, unknown> = {}
  for (const param of params) args[param.name] = props[param.name]
  return cleanObject(args)
}

function mcpToolAction(
  name: string,
  displayName: string,
  description: string,
  params: ToolParam[],
  actions?: string[],
  destructive = false,
) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: toolProps(params, actions, destructive),
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      if (destructive && props.confirmDestructiveAction !== true) {
        throw new Error(`EULER ${displayName} requires confirmDestructiveAction=true.`)
      }
      if (name === 'communications_manage' && props.action === 'send_broadcast' && props.confirm !== true) {
        throw new Error('EULER send_broadcast requires confirm=true after previewing the broadcast.')
      }
      return callTool(getAuth(context.auth), name, argsFromProps(props, params))
    },
  })
}

const listAccountsAction = mcpToolAction(
  'list_accounts',
  'List Authorized Accounts',
  'List customer and partner accounts approved during the official EULER MCP consent screen',
  [],
)

const partnersAction = mcpToolAction(
  'partners',
  'Query Partners',
  'List partners, pending partners, or company-wide partner status summary from EULER',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'filter_name', type: 'string' },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
  ['list', 'pending', 'summary'],
)

const partnerDirectorySearchAction = mcpToolAction(
  'partner_directory_search',
  'Search Partner Directory',
  'Search the EULER Partner Directory by partner profile fields, saved filters, or history',
  [
    { name: 'entity_key', type: 'string', required: true },
    { name: 'name', type: 'string' },
    { name: 'status', type: 'string' },
    { name: 'featured', type: 'boolean' },
    { name: 'incomplete', type: 'boolean' },
    { name: 'tier', type: 'string' },
    { name: 'profile_id', type: 'string' },
    { name: 'type', type: 'string' },
    { name: 'email', type: 'string' },
    { name: 'desc', type: 'string' },
    { name: 'language', type: 'string' },
    { name: 'website', type: 'string' },
    { name: 'version_description', type: 'string' },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
)

const partnerArtifactsAction = mcpToolAction(
  'partner_artifacts',
  'Get Partner Artifacts',
  'Read agreements, tracking links, deals, charges, or invoices linked to an EULER partner',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'partner_id', type: 'string', required: true },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
  ['agreements', 'tracking_links', 'deals', 'charges', 'invoices'],
)

const referralsAction = mcpToolAction(
  'referrals',
  'Query Referrals',
  'Search referrals, list partner referrals, fetch referral forms, or inspect referral answers',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'partner_id', type: 'string' },
    { name: 'approval_id', type: 'string' },
    { name: 'start_date', type: 'string' },
    { name: 'end_date', type: 'string' },
    { name: 'filter_status', type: 'string' },
    { name: 'os_referral_type', type: 'string' },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
  ['search', 'for_partner', 'get_form_for_partner', 'get_answers'],
)

const submitReferralAction = mcpToolAction(
  'submit_referral',
  'Submit Referral',
  'Submit a referral or deal registration through the official EULER MCP flow after form validation',
  [
    { name: 'partner_id', type: 'string', required: true },
    { name: 'form_id', type: 'string', required: true },
    { name: 'answers', type: 'array | string', required: true },
  ],
)

const getSearchDealsAction = mcpToolAction(
  'get_search_deals',
  'Search Deal by Name',
  'Search EULER partner or company deals by deal name',
  [
    { name: 'deal_name', type: 'string', required: true },
    { name: 'partner_id', type: 'string' },
  ],
)

const listPartnerContactsAction = mcpToolAction(
  'list_partner_contacts',
  'List Partner Contacts',
  'List contacts associated with an EULER partner',
  [{ name: 'partner_id', type: 'string', required: true }],
)

const createPartnerContactAction = mcpToolAction(
  'create_partner_contact',
  'Create Partner Contact',
  'Create an idempotent partner contact for an EULER partner',
  [
    { name: 'partner_id', type: 'string', required: true },
    { name: 'email', type: 'string', required: true },
    { name: 'first_name', type: 'string' },
    { name: 'last_name', type: 'string' },
  ],
)

const invitePartnersToPortalAction = mcpToolAction(
  'invite_partners_to_portal',
  'Invite Partner Contacts to Portal',
  'Invite existing EULER partner contacts to the partner portal',
  [
    { name: 'partner_id', type: 'string', required: true },
    { name: 'partner_contacts', type: 'array', required: true },
    { name: 'agreement_id', type: 'string' },
    { name: 'restrict_access', type: 'boolean' },
    { name: 'tags', type: 'array' },
  ],
)

const companyInvoicesAction = mcpToolAction(
  'company_invoices',
  'Query Company Invoices',
  'List or summarize company-level EULER invoices',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'partner_id', type: 'string' },
    { name: 'status', type: 'string' },
    { name: 'sort_by', type: 'string' },
    { name: 'descending', type: 'string' },
    { name: 'currency', type: 'string' },
    { name: 'start_date', type: 'string' },
    { name: 'end_date', type: 'string' },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
  ['list', 'summary'],
)

const chargesLookupAction = mcpToolAction(
  'charges_lookup',
  'Charges Lookup',
  'Inspect EULER charges by deal ID or charge ID',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'deal_id', type: 'string' },
    { name: 'charge_id', type: 'string' },
  ],
  ['for_deal', 'by_id'],
)

const flowLifecycleAction = mcpToolAction(
  'flow_lifecycle',
  'Manage Flow Lifecycle',
  'Create or edit EULER onboarding, training, or certification flows',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'flow_id', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'description', type: 'string' },
    { name: 'type', type: 'string' },
    { name: 'enable_due_date', type: 'boolean' },
    { name: 'due_date_days', type: 'integer' },
    { name: 'flow_status', type: 'string' },
    { name: 'final_order', type: 'array' },
  ],
  ['create', 'edit'],
)

const flowDetailsAction = mcpToolAction(
  'flow_details',
  'Get Flow Details',
  'Get EULER flow or flow-step details',
  [
    { name: 'flow_id', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'flow_step_id', type: 'string' },
  ],
)

const partnerFlowDetailsAction = mcpToolAction(
  'partner_flow_details',
  'Get My Flow Details',
  'Get assigned EULER flow details for a partner account',
  [
    { name: 'partner_id', type: 'string', required: true },
    { name: 'flow_id', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'flow_step_id', type: 'string' },
  ],
)

const partnerFlowProgressAction = mcpToolAction(
  'partner_flow_progress',
  'Get My Flow Progress',
  'Get completion progress for an assigned EULER partner flow',
  [
    { name: 'partner_id', type: 'string', required: true },
    { name: 'flow_id', type: 'string', required: true },
  ],
)

const flowStepsAction = mcpToolAction(
  'flow_steps',
  'Manage Flow Steps',
  'Create, edit, deactivate, or reactivate EULER flow steps',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'flow_id', type: 'string' },
    { name: 'flow_step_id', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'description', type: 'string' },
    { name: 'os_flow_step_type', type: 'string' },
    { name: 'accepted_file_types', type: 'string' },
    { name: 'due_in_days', type: 'integer' },
    { name: 'order', type: 'integer' },
    { name: 'order_temp', type: 'integer' },
    { name: 'agreement_term_id', type: 'string' },
    { name: 'content_id', type: 'string' },
    { name: 'quiz_from_schema_id', type: 'string' },
    { name: 'scorm_pack_id', type: 'string' },
    { name: 'step_status', type: 'string' },
    { name: 'flow_status', type: 'string' },
    { name: 'entity_key', type: 'string' },
  ],
  ['create_or_edit', 'deactivate'],
  true,
)

const flowAttachableResourcesAction = mcpToolAction(
  'flow_attachable_resources',
  'List Flow Attachable Resources',
  'List content, agreement, or quiz resources that can be attached to EULER flow steps',
  [
    { name: 'entity_key', type: 'string', required: true },
    { name: 'file_type', type: 'string' },
  ],
)

const flowAssignmentAction = mcpToolAction(
  'flow_assignment',
  'Assign or Unassign Flow',
  'Assign or unassign EULER flows to partners or users',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'flow_id', type: 'string' },
    { name: 'assign_to_option', type: 'string' },
    { name: 'partners_id_list', type: 'array' },
    { name: 'partners_id', type: 'array' },
    { name: 'users_id', type: 'array' },
    { name: 'entity_key', type: 'string' },
  ],
  ['assign', 'unassign'],
  true,
)

const flowAssignmentCandidatesAction = mcpToolAction(
  'flow_assignment_candidates',
  'List Flow Assignment Candidates',
  'List partners and users eligible for an EULER flow assignment',
  [
    { name: 'partner_id', type: 'string', required: true },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
)

const incentivesSummaryAction = mcpToolAction(
  'incentives_summary',
  'Incentives Summary',
  'Summarize EULER incentive programs and participant counts',
  [],
)

const contentSearchAction = mcpToolAction(
  'content_search',
  'Search Shared Partner Content',
  'Semantically search inside EULER partner-shared content',
  [
    { name: 'query', type: 'string', required: true },
    { name: 'partner_id', type: 'string', required: true },
  ],
)

const eulerHelpAction = mcpToolAction(
  'euler_help',
  'EULER Help and Support',
  'Search official EULER product help and support articles',
  [{ name: 'query', type: 'string', required: true }],
)

const contentListAction = mcpToolAction(
  'content_list',
  'List Partner Content',
  'List EULER partner-shared files, links, and content library entries',
  [
    { name: 'partner_id', type: 'string', required: true },
    { name: 'query', type: 'string' },
  ],
)

const commissionsAction = mcpToolAction(
  'commissions',
  'Commissions Calculation',
  'Calculate EULER partner or company commission payouts over a date range',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'partner_id', type: 'string' },
    { name: 'start_date', type: 'string', required: true },
    { name: 'end_date', type: 'string', required: true },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
  ['partner', 'company'],
)

const performanceAction = mcpToolAction(
  'performance',
  'Partner Performance',
  'Query EULER partner, company, or overall partner-ranking performance metrics',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'partner_id', type: 'string' },
    { name: 'start_date', type: 'string' },
    { name: 'end_date', type: 'string' },
    { name: 'status', type: 'string' },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
    { name: 'entity_key', type: 'string' },
  ],
  ['partner', 'company', 'overall'],
)

const influencedSourcedDealsAction = mcpToolAction(
  'influenced_sourced_deals',
  'Deal Attribution Influenced and Sourced',
  'Query EULER sourced vs influenced deal attribution over a date range',
  [
    { name: 'partner_id', type: 'string' },
    { name: 'start_date', type: 'string' },
    { name: 'end_date', type: 'string' },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
)

const submitFeedbackAction = mcpToolAction(
  'submit_feedback',
  'Submit MCP Feedback',
  'Send EULER MCP feedback to the EULER engineering team',
  [
    { name: 'type', type: 'string', required: true },
    { name: 'summary', type: 'string', required: true },
    { name: 'details', type: 'string', required: true },
    { name: 'affected_tool', type: 'string' },
    { name: 'user_intent', type: 'string' },
  ],
)

const communicationsAction = mcpToolAction(
  'communications',
  'Communications Hub Read',
  'Read EULER Communications Hub audiences, templates, emails, and previews',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'audience_id', type: 'string' },
    { name: 'template_id', type: 'string' },
    { name: 'broadcast_id', type: 'string' },
    { name: 'sample_contact_id', type: 'string' },
    { name: 'page', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
  ['list_audiences', 'list_templates', 'list_sent_emails', 'emails_by_broadcast', 'preview_broadcast', 'preview_template'],
)

const communicationsManageAction = mcpToolAction(
  'communications_manage',
  'Communications Hub Manage',
  'Create EULER communication audiences/templates, add contacts, or send broadcasts',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'name', type: 'string' },
    { name: 'html', type: 'string' },
    { name: 'description', type: 'string' },
    { name: 'preview_text', type: 'string' },
    { name: 'audience_id', type: 'string' },
    { name: 'partner_ids', type: 'array' },
    { name: 'template_id', type: 'string' },
    { name: 'subject', type: 'string' },
    { name: 'confirm', type: 'boolean' },
  ],
  ['create_audience', 'create_template', 'add_contacts', 'send_broadcast'],
  true,
)

const siServiceProjectsAction = mcpToolAction(
  'si_service_projects',
  'SI Service Projects Read',
  'Read EULER SI partner service projects, scope forms, and service catalogs',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'project_id', type: 'string' },
    { name: 'partner_id', type: 'string' },
    { name: 'offset', type: 'integer' },
    { name: 'limit', type: 'integer' },
  ],
  ['list', 'get', 'scope_form', 'list_services'],
)

const siManageServiceProjectAction = mcpToolAction(
  'si_manage_service_project',
  'Manage SI Service Project',
  'Create, update, delete, answer, or update progress for EULER SI service projects',
  [
    { name: 'action', type: 'string', required: true },
    { name: 'project_id', type: 'string' },
    { name: 'project_name', type: 'string' },
    { name: 'description', type: 'string' },
    { name: 'start_date', type: 'string' },
    { name: 'end_date', type: 'string' },
    { name: 'partner_id', type: 'string' },
    { name: 'deal_id', type: 'string' },
    { name: 'service_type_ids', type: 'array' },
    { name: 'deletion_note', type: 'string' },
    { name: 'answers', type: 'array' },
    { name: 'checkbox_id', type: 'string' },
    { name: 'percentage', type: 'number' },
  ],
  ['create', 'update', 'delete', 'submit_answers', 'set_progress'],
  true,
)

const initializeMcpSessionAction = createAction({
  name: 'initialize_mcp_session',
  displayName: 'Initialize MCP Session',
  description: 'Send an MCP initialize request to the official EULER MCP server',
  requireAuth: true,
  props: {
    protocolVersion: Property.ShortText({ displayName: 'Protocol Version', required: false, defaultValue: '2024-11-05' }),
    clientName: Property.ShortText({ displayName: 'Client Name', required: false, defaultValue: 'Weavz' }),
    clientVersion: Property.ShortText({ displayName: 'Client Version', required: false, defaultValue: '1.0.0' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { protocolVersion?: string; clientName?: string; clientVersion?: string }
    return mcpRequest(getAuth(context.auth), {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: props.protocolVersion || '2024-11-05',
        capabilities: {},
        clientInfo: {
          name: props.clientName || 'Weavz',
          version: props.clientVersion || '1.0.0',
        },
      },
    })
  },
})

const listMcpToolsAction = createAction({
  name: 'list_mcp_tools',
  displayName: 'List MCP Tools',
  description: 'List tools exposed by the official EULER MCP server',
  requireAuth: true,
  props: {},
  async run(context) {
    return mcpRequest(getAuth(context.auth), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  },
})

function toolsArray(result: unknown): Record<string, unknown>[] {
  const object = objectValue(result)
  const tools = Array.isArray(object?.tools) ? object.tools : Array.isArray(result) ? result : []
  return tools.filter((tool): tool is Record<string, unknown> => Boolean(objectValue(tool)))
}

function textIncludes(value: unknown, query: string): boolean {
  return typeof value === 'string' && value.toLowerCase().includes(query)
}

const searchMcpToolsAction = createAction({
  name: 'search_mcp_tools',
  displayName: 'Search MCP Tools',
  description: 'Search EULER MCP tools by name, title, or description',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', required: true }),
  },
  async run(context) {
    const { query } = context.propsValue as unknown as { query: string }
    const normalized = query.toLowerCase()
    const tools = toolsArray(await mcpRequest(getAuth(context.auth), { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
    return {
      tools: tools.filter((tool) => (
        textIncludes(tool.name, normalized)
        || textIncludes(tool.title, normalized)
        || textIncludes(tool.description, normalized)
      )),
    }
  },
})

const callMcpToolAction = createAction({
  name: 'call_mcp_tool',
  displayName: 'Call MCP Tool',
  description: 'Call any official EULER MCP tool with JSON arguments',
  requireAuth: true,
  props: {
    toolName: Property.ShortText({ displayName: 'Tool Name', required: true }),
    arguments: Property.Json({ displayName: 'Arguments', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { toolName: string; arguments?: Record<string, unknown> }
    return callTool(getAuth(context.auth), props.toolName, objectValue(props.arguments) ?? {})
  },
})

const customMcpRequestAction = createAction({
  name: 'custom_mcp_request',
  displayName: 'Custom MCP Request',
  description: 'Send a custom JSON-RPC request to the official EULER MCP server',
  requireAuth: true,
  props: {
    method: Property.ShortText({ displayName: 'Method', required: true }),
    params: Property.Json({ displayName: 'Params', required: false }),
    id: Property.ShortText({ displayName: 'Request ID', required: false, defaultValue: '1' }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; params?: Record<string, unknown>; id?: string }
    return mcpRequest(getAuth(context.auth), {
      jsonrpc: '2.0',
      id: props.id || '1',
      method: props.method,
      params: objectValue(props.params) ?? {},
    })
  },
})

const getConnectorManifestAction = createAction({
  name: 'get_connector_manifest',
  displayName: 'Get Connector Manifest',
  description: 'Fetch the official public EULER MCP connector JSON manifest for tool coverage discovery',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = getAuth(context.auth)
    const response = await fetch(manifestUrl(auth), { headers: { Accept: 'application/json' } })
    const text = await response.text()
    if (!response.ok) throw new Error(`EULER manifest error (${response.status}): ${text}`)
    return parseJsonObject(text)
  },
})

function nestedRecords(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  const object = objectValue(value)
  if (!object) return []
  for (const nestedKey of ['response', 'result', 'data']) {
    const nested = object[nestedKey]
    if (nested && nested !== value) {
      const records = nestedRecords(nested)
      if (records.length) return records
    }
  }
  for (const key of [
    'items',
    'results',
    'records',
    'rows',
    'accounts',
    'partners',
    'profiles',
    'referrals',
    'deals',
    'charges',
    'invoices',
    'agreements',
    'tracking_links',
    'contents',
    'content',
    'files',
    'contacts',
    'audiences',
    'templates',
    'emails',
    'projects',
    'services',
  ]) {
    const candidate = object[key]
    if (Array.isArray(candidate)) return candidate.filter((item): item is Record<string, unknown> => Boolean(objectValue(item)))
  }
  return [object]
}

function recordId(record: Record<string, unknown>, fallback: string): string {
  return String(
    record.id
    ?? record._id
    ?? record.partner_id
    ?? record.profile_id
    ?? record.approval_id
    ?? record.deal_id
    ?? record.charge_id
    ?? record.invoice_id
    ?? record.agreement_id
    ?? record.content_id
    ?? record.file_id
    ?? record.project_id
    ?? record.email_id
    ?? record.name
    ?? record.title
    ?? fallback,
  )
}

function recordVersion(record: Record<string, unknown>): string {
  const timestamp = record.updated_at
    ?? record.updatedAt
    ?? record.modified_at
    ?? record.modifiedAt
    ?? record.created_at
    ?? record.createdAt
    ?? record.date
  const marker = record.status
    ?? record.stage
    ?? record.amount
    ?? record.total
    ?? record.name
    ?? record.title
    ?? record.subject
  return [timestamp, marker].filter(hasValue).map(String).join(':') || JSON.stringify(record)
}

async function pollMcpTool(context: EulerContext, storeKey: string, toolName: string, args: Record<string, unknown>) {
  if (!context.store) throw new Error('Polling store is unavailable.')
  const data = await callTool(getAuth(context.auth), toolName, args)
  const records = nestedRecords(data)
  const previous = objectValue(await context.store.get(storeKey)) ?? {}
  const nextState: Record<string, string> = { ...(previous as Record<string, string>) }
  const changed: Record<string, unknown>[] = []
  for (const [index, record] of records.entries()) {
    const id = recordId(record, String(index))
    const version = recordVersion(record)
    const prior = previous[id]
    nextState[id] = version
    if (!hasValue(prior) || prior !== version) {
      changed.push({
        ...record,
        _change_type: hasValue(prior) ? 'updated' : 'created',
        _dedupe_key: `euler:${storeKey}:${id}:${version || 'unknown'}`,
      })
    }
  }
  await context.store.put(storeKey, nextState)
  if (!Object.keys(previous).length) return []
  return changed
}

function pollingTrigger(name: string, displayName: string, description: string, props: Record<string, any>, toolName: string, argsBuilder: (props: Record<string, unknown>) => Record<string, unknown>, sampleData: Record<string, unknown>) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props,
    sampleData,
    async onEnable(context) {
      await context.store.put(`${name}State`, {})
    },
    async onDisable(context) {
      await context.store.delete(`${name}State`)
    },
    async run(context) {
      const values = (context as unknown as EulerContext).propsValue
      return pollMcpTool(context as unknown as EulerContext, `${name}State`, toolName, argsBuilder(values))
    },
  })
}

const partnerChangedTrigger = pollingTrigger(
  'partner_changed',
  'Partner Changed',
  'Poll EULER partner list results and emit partners whose marker changed after the initial baseline',
  {
    filter_name: Property.ShortText({ displayName: 'Filter Name', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  'partners',
  (props) => cleanObject({ action: 'list', filter_name: props.filter_name, page: props.page, limit: props.limit }),
  { partner_id: 'partner_123', name: 'Acme Partner', status: 'Active', _change_type: 'updated' },
)

const referralChangedTrigger = pollingTrigger(
  'referral_changed',
  'Referral Changed',
  'Poll EULER referrals or deal registrations and emit changed records after the initial baseline',
  {
    action: Property.StaticDropdown({ displayName: 'Action', required: true, defaultValue: 'for_partner', options: dropdownOptions(['for_partner', 'search']) }),
    partner_id: Property.ShortText({ displayName: 'Partner Id', required: false }),
    os_referral_type: Property.ShortText({ displayName: 'Referral Type', required: false }),
    filter_status: Property.ShortText({ displayName: 'Filter Status', required: false }),
    start_date: Property.ShortText({ displayName: 'Start Date', required: false }),
    end_date: Property.ShortText({ displayName: 'End Date', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  'referrals',
  (props) => cleanObject({
    action: props.action || 'for_partner',
    partner_id: props.partner_id,
    os_referral_type: props.os_referral_type,
    filter_status: props.filter_status,
    start_date: props.start_date,
    end_date: props.end_date,
    page: props.page,
    limit: props.limit,
  }),
  { approval_id: 'ref_123', status: 'Approved', _change_type: 'updated' },
)

const partnerArtifactChangedTrigger = pollingTrigger(
  'partner_artifact_changed',
  'Partner Artifact Changed',
  'Poll EULER partner artifacts such as deals, charges, invoices, agreements, or tracking links',
  {
    action: Property.StaticDropdown({ displayName: 'Artifact Type', required: true, options: dropdownOptions(['agreements', 'tracking_links', 'deals', 'charges', 'invoices']) }),
    partner_id: Property.ShortText({ displayName: 'Partner Id', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  'partner_artifacts',
  (props) => cleanObject({ action: props.action, partner_id: props.partner_id, page: props.page, limit: props.limit }),
  { deal_id: 'deal_123', stage: 'Closed Won', amount: 50000, _change_type: 'updated' },
)

const contentChangedTrigger = pollingTrigger(
  'content_changed',
  'Partner Content Changed',
  'Poll EULER partner-shared content library entries and emit new or changed content after the initial baseline',
  {
    partner_id: Property.ShortText({ displayName: 'Partner Id', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: false }),
  },
  'content_list',
  (props) => cleanObject({ partner_id: props.partner_id, query: props.query }),
  { content_id: 'content_123', name: 'Partner Deck.pdf', _change_type: 'created' },
)

export const euler = createPiece({
  displayName: 'EULER',
  description: 'Manage EULER partner programs, Partner Data Lake records, referrals, commissions, flows, content, and communications through the official EULER MCP server',
  logoUrl: 'https://cdn.activepieces.com/pieces/euler.png',
  authors: [],
  categories: [PieceCategory.SALES_AND_CRM, PieceCategory.PRODUCTIVITY],
  auth: eulerAuth,
  actions: [
    listAccountsAction,
    partnersAction,
    partnerDirectorySearchAction,
    partnerArtifactsAction,
    referralsAction,
    submitReferralAction,
    getSearchDealsAction,
    listPartnerContactsAction,
    createPartnerContactAction,
    invitePartnersToPortalAction,
    companyInvoicesAction,
    chargesLookupAction,
    flowLifecycleAction,
    flowDetailsAction,
    partnerFlowDetailsAction,
    partnerFlowProgressAction,
    flowStepsAction,
    flowAttachableResourcesAction,
    flowAssignmentAction,
    flowAssignmentCandidatesAction,
    incentivesSummaryAction,
    contentSearchAction,
    eulerHelpAction,
    contentListAction,
    commissionsAction,
    performanceAction,
    influencedSourcedDealsAction,
    submitFeedbackAction,
    communicationsAction,
    communicationsManageAction,
    siServiceProjectsAction,
    siManageServiceProjectAction,
    initializeMcpSessionAction,
    listMcpToolsAction,
    searchMcpToolsAction,
    callMcpToolAction,
    customMcpRequestAction,
    getConnectorManifestAction,
  ],
  triggers: [
    partnerChangedTrigger,
    referralChangedTrigger,
    partnerArtifactChangedTrigger,
    contentChangedTrigger,
  ],
})
