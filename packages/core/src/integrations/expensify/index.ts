import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type ExpensifyAuth = {
  partnerUserId: string
  partnerUserSecret: string
}

const EXPENSIFY_ENDPOINT = 'https://integrations.expensify.com/Integration-Server/ExpensifyIntegrations'

const expensifyAuthMarkdown = `
## Expensify Integration Server credentials

Generate a Partner User ID and Partner User Secret in Expensify's integration tools, then add them here.

This integration submits official \`requestJobDescription\` jobs to the Expensify Integration Server. It does not add OAuth client credentials or manage Expensify connector apps.
`

export const expensifyAuth = PieceAuth.CustomAuth({
  required: true,
  description: expensifyAuthMarkdown,
  props: {
    partnerUserId: PieceAuth.SecretText({
      displayName: 'Partner User ID',
      description: 'Expensify partnerUserID from the Integration Server setup page.',
      required: true,
    }),
    partnerUserSecret: PieceAuth.SecretText({
      displayName: 'Partner User Secret',
      description: 'Expensify partnerUserSecret from the Integration Server setup page.',
      required: true,
    }),
  },
})

function getAuth(auth: unknown): ExpensifyAuth {
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: ExpensifyAuth }).props
    : auth as ExpensifyAuth | undefined
  if (!value?.partnerUserId || !value?.partnerUserSecret) {
    throw new Error('Expensify Partner User ID and Partner User Secret are required.')
  }
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function parseJsonObject(value: unknown, label: string, fallback: Record<string, unknown> = {}): Record<string, unknown> {
  if (!hasValue(value)) return fallback
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return fallback
    const parsed = JSON.parse(trimmed) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${label} must be a JSON object.`)
    }
    return parsed as Record<string, unknown>
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  throw new Error(`${label} must be a JSON object.`)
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

function addCredentials(auth: ExpensifyAuth, jobDescription: Record<string, unknown>): Record<string, unknown> {
  return {
    ...jobDescription,
    credentials: {
      ...(typeof jobDescription.credentials === 'object' && jobDescription.credentials !== null && !Array.isArray(jobDescription.credentials)
        ? jobDescription.credentials as Record<string, unknown>
        : {}),
      partnerUserID: auth.partnerUserId,
      partnerUserSecret: auth.partnerUserSecret,
    },
  }
}

async function submitExpensifyJob(
  auth: ExpensifyAuth,
  jobDescription: Record<string, unknown>,
  options: {
    template?: string
    formParams?: Record<string, unknown>
  } = {},
): Promise<unknown> {
  const form = new URLSearchParams()
  form.set('requestJobDescription', JSON.stringify(addCredentials(auth, jobDescription)))
  if (hasValue(options.template)) form.set('template', String(options.template))
  for (const [key, value] of Object.entries(options.formParams ?? {})) {
    if (!hasValue(value)) continue
    form.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }

  const response = await fetch(EXPENSIFY_ENDPOINT, {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Weavz/1.0',
    },
    body: form.toString(),
  })

  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Expensify Integration Server error (${response.status}): ${text || response.statusText}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function jsonProp(displayName: string, description: string, required = false): any {
  return Property.Json({ displayName, description, required })
}

function templateProp(): any {
  return Property.LongText({
    displayName: 'Template',
    description: 'Optional Freemarker template content passed as the Integration Server template parameter.',
    required: false,
  })
}

function confirmProp(label = 'Confirm Expensify Job'): any {
  return Property.Checkbox({
    displayName: label,
    description: 'Required for jobs that create, update, or otherwise mutate Expensify financial or policy data.',
    required: true,
    defaultValue: false,
  })
}

function requireConfirmation(value: unknown, label: string) {
  if (value !== true) throw new Error(`${label} requires confirmation.`)
}

function inputSettings(type: string, value: unknown): Record<string, unknown> {
  return cleanObject({
    type,
    ...parseJsonObject(value, 'Input Settings'),
  })
}

function onReceive(value: unknown): Record<string, unknown> | undefined {
  const parsed = parseJsonObject(value, 'On Receive')
  return Object.keys(parsed).length ? parsed : undefined
}

function createReadJobAction(config: {
  name: string
  displayName: string
  description: string
  props?: Record<string, any>
  buildJob: (props: Record<string, unknown>) => Record<string, unknown>
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props ?? {},
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      return submitExpensifyJob(getAuth(context.auth), config.buildJob(props))
    },
  })
}

function createMutatingJobAction(config: {
  name: string
  displayName: string
  description: string
  props: Record<string, any>
  buildJob: (props: Record<string, unknown>) => Record<string, unknown>
}) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: config.props,
    async run(context) {
      const props = context.propsValue as Record<string, unknown>
      requireConfirmation(props.confirmFinancialChange, config.displayName)
      return submitExpensifyJob(getAuth(context.auth), config.buildJob(props))
    },
  })
}

const exportReportsAction = createAction({
  name: 'export_reports',
  displayName: 'Export Reports',
  description: 'Run the official Expensify Report Exporter job.',
  requireAuth: true,
  props: {
    inputSettings: jsonProp('Input Settings', 'Exporter inputSettings from Expensify docs, for example report IDs or a date range.', true),
    outputSettings: jsonProp('Output Settings', 'Exporter outputSettings from Expensify docs.', true),
    onReceive: jsonProp('On Receive', 'Optional onReceive object from Expensify docs.', false),
    template: templateProp(),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return submitExpensifyJob(getAuth(context.auth), cleanObject({
      type: 'file',
      onReceive: onReceive(props.onReceive),
      inputSettings: parseJsonObject(props.inputSettings, 'Input Settings'),
      outputSettings: parseJsonObject(props.outputSettings, 'Output Settings'),
    }), { template: hasValue(props.template) ? String(props.template) : undefined })
  },
})

const exportCardReconciliationAction = createAction({
  name: 'export_card_reconciliation',
  displayName: 'Export Card Reconciliation',
  description: 'Run the official Expensify Reconciliation job.',
  requireAuth: true,
  props: {
    inputSettings: jsonProp('Input Settings', 'Reconciliation inputSettings from Expensify docs.', true),
    outputSettings: jsonProp('Output Settings', 'Reconciliation outputSettings from Expensify docs.', true),
    onReceive: jsonProp('On Receive', 'Optional onReceive object from Expensify docs.', false),
    template: templateProp(),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return submitExpensifyJob(getAuth(context.auth), cleanObject({
      type: 'reconciliation',
      onReceive: onReceive(props.onReceive),
      inputSettings: parseJsonObject(props.inputSettings, 'Input Settings'),
      outputSettings: parseJsonObject(props.outputSettings, 'Output Settings'),
    }), { template: hasValue(props.template) ? String(props.template) : undefined })
  },
})

const downloadFileAction = createReadJobAction({
  name: 'download_file',
  displayName: 'Download File',
  description: 'Download a file generated by the Expensify Report Exporter or Reconciliation job.',
  props: {
    fileName: Property.ShortText({
      displayName: 'File Name',
      description: 'Filename returned by an Expensify export or reconciliation job.',
      required: true,
    }),
    fileSystem: Property.StaticDropdown({
      displayName: 'File System',
      required: false,
      defaultValue: 'integrationServer',
      options: {
        options: [
          { label: 'Integration Server', value: 'integrationServer' },
          { label: 'Reconciliation', value: 'reconciliation' },
        ],
      },
    }),
  },
  buildJob: (props) => cleanObject({
    type: 'download',
    fileName: props.fileName,
    fileSystem: props.fileSystem,
  }),
})

const createReportAction = createMutatingJobAction({
  name: 'create_report',
  displayName: 'Create Report',
  description: 'Create an Expensify report with the official create/report job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Create report inputSettings excluding the type field.', true),
    confirmFinancialChange: confirmProp('Confirm Report Creation'),
  },
  buildJob: (props) => ({
    type: 'create',
    inputSettings: inputSettings('report', props.inputSettings),
  }),
})

const createExpensesAction = createMutatingJobAction({
  name: 'create_expenses',
  displayName: 'Create Expenses',
  description: 'Create Expensify expenses with the official create/expenses job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Create expenses inputSettings excluding the type field.', true),
    confirmFinancialChange: confirmProp('Confirm Expense Creation'),
  },
  buildJob: (props) => ({
    type: 'create',
    inputSettings: inputSettings('expenses', props.inputSettings),
  }),
})

const createPolicyAction = createMutatingJobAction({
  name: 'create_policy',
  displayName: 'Create Policy',
  description: 'Create an Expensify policy with the official create/policy job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Create policy inputSettings excluding the type field.', true),
    confirmFinancialChange: confirmProp('Confirm Policy Creation'),
  },
  buildJob: (props) => ({
    type: 'create',
    inputSettings: inputSettings('policy', props.inputSettings),
  }),
})

const createExpenseRulesAction = createMutatingJobAction({
  name: 'create_expense_rules',
  displayName: 'Create Expense Rules',
  description: 'Create Expensify expense rules with the official create/expenseRules job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Create expenseRules inputSettings excluding the type field.', true),
    confirmFinancialChange: confirmProp('Confirm Expense Rule Creation'),
  },
  buildJob: (props) => ({
    type: 'create',
    inputSettings: inputSettings('expenseRules', props.inputSettings),
  }),
})

const getPolicyAction = createReadJobAction({
  name: 'get_policy',
  displayName: 'Get Policy',
  description: 'Get an Expensify policy with the official get/policy job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Get policy inputSettings excluding the type field, such as policyID.', true),
  },
  buildJob: (props) => ({
    type: 'get',
    inputSettings: inputSettings('policy', props.inputSettings),
  }),
})

const getPolicyListAction = createReadJobAction({
  name: 'get_policy_list',
  displayName: 'Get Policy List',
  description: 'Get an Expensify policy summary list with the official get/policyList job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Optional get policyList inputSettings excluding the type field.', false),
  },
  buildJob: (props) => ({
    type: 'get',
    inputSettings: inputSettings('policyList', props.inputSettings),
  }),
})

const getDomainCardListAction = createReadJobAction({
  name: 'get_domain_card_list',
  displayName: 'Get Domain Card List',
  description: 'Get domain credit cards with the official get/domainCardList job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Get domainCardList inputSettings excluding the type field.', true),
  },
  buildJob: (props) => ({
    type: 'get',
    inputSettings: inputSettings('domainCardList', props.inputSettings),
  }),
})

const updatePolicyAction = createMutatingJobAction({
  name: 'update_policy',
  displayName: 'Update Policy',
  description: 'Update an Expensify policy with the official update/policy job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Update policy inputSettings excluding the type field.', true),
    confirmFinancialChange: confirmProp('Confirm Policy Update'),
  },
  buildJob: (props) => ({
    type: 'update',
    inputSettings: inputSettings('policy', props.inputSettings),
  }),
})

const updateReportStatusAction = createMutatingJobAction({
  name: 'update_report_status',
  displayName: 'Update Report Status',
  description: 'Update report status with the official update/reportStatus job.',
  props: {
    inputSettings: jsonProp('Input Settings', 'Update reportStatus inputSettings excluding the type field.', true),
    confirmFinancialChange: confirmProp('Confirm Report Status Update'),
  },
  buildJob: (props) => ({
    type: 'update',
    inputSettings: inputSettings('reportStatus', props.inputSettings),
  }),
})

const submitJobAction = createAction({
  name: 'submit_job',
  displayName: 'Submit Job',
  description: 'Submit a raw official Expensify requestJobDescription. Credentials are injected from the connection.',
  requireAuth: true,
  props: {
    jobDescription: jsonProp('Job Description', 'Full requestJobDescription object from Expensify docs. Do not include credentials; they are injected from auth.', true),
    template: templateProp(),
    formParams: jsonProp('Additional Form Parameters', 'Optional additional form fields as a JSON object. Values are URL-encoded.', false),
    confirmFinancialChange: confirmProp('Confirm Raw Job Submission'),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    requireConfirmation(props.confirmFinancialChange, 'Raw Expensify job submission')
    return submitExpensifyJob(
      getAuth(context.auth),
      parseJsonObject(props.jobDescription, 'Job Description'),
      {
        template: hasValue(props.template) ? String(props.template) : undefined,
        formParams: parseJsonObject(props.formParams, 'Additional Form Parameters'),
      },
    )
  },
})

export const expensify = createPiece({
  displayName: 'Expensify',
  description: 'Expense reports, exports, reconciliation jobs, policies, and expenses through the Expensify Integration Server.',
  logoUrl: 'https://weavz.io/integrations/expensify.svg',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.PRODUCTIVITY],
  auth: expensifyAuth,
  actions: [
    exportReportsAction,
    exportCardReconciliationAction,
    downloadFileAction,
    createReportAction,
    createExpensesAction,
    createPolicyAction,
    createExpenseRulesAction,
    getPolicyAction,
    getPolicyListAction,
    getDomainCardListAction,
    updatePolicyAction,
    updateReportStatusAction,
    submitJobAction,
  ],
  triggers: [],
})
