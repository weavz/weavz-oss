import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type BrexAuth = {
  bearerToken: string
}

const BREX_API_BASE_URL = 'https://api.brex.com'

// Built against the official Brex API docs on 2026-06-19:
// Authentication guide, Team API 1.0, Transactions API 1.0, Expenses API 0.1, and Budgets API 1.0.
const authMarkdown = `
## Brex API setup

Create a Brex user token with the API scopes needed for the read-only Team, Transactions, Expenses, and Budgets APIs.

This integration sends the token as \`Authorization: Bearer <token>\` to \`https://api.brex.com\`. It does not create or manage a Brex OAuth app.
`

export const brexAuth = PieceAuth.CustomAuth({
  required: true,
  description: authMarkdown,
  props: {
    bearerToken: PieceAuth.SecretText({
      displayName: 'Bearer Token',
      description: 'Brex user token. It is sent only as Authorization: Bearer <token>.',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await brexRequest(getAuth(auth), '/v2/users/me')
      return { valid: true }
    } catch (error) {
      return {
        valid: false,
        error: `Failed to validate Brex token: ${error instanceof Error ? error.message : 'Unknown error'}`,
      }
    }
  },
})

function getAuth(auth: unknown): BrexAuth {
  if (typeof auth === 'string') return { bearerToken: auth }
  const value = auth && typeof auth === 'object' && 'props' in auth
    ? (auth as { props?: BrexAuth }).props
    : auth as BrexAuth | undefined
  if (!value?.bearerToken) throw new Error('Brex bearer token is required.')
  return value
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function encodeSegment(value: string | number): string {
  const segment = String(value).trim()
  if (!segment || segment === '.' || segment === '..' || /[\/\\?#\0]/.test(segment)) {
    throw new Error('Brex ID values must be single path segments.')
  }
  return encodeURIComponent(segment)
}

function appendQuery(path: string, queryParams?: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (hasValue(item)) query.append(key, String(item))
      }
    } else if (typeof value === 'object') {
      query.set(key, JSON.stringify(value))
    } else {
      query.set(key, String(value))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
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

function mergeQuery(...values: Array<Record<string, unknown> | undefined>): Record<string, unknown> {
  return cleanObject(Object.assign({}, ...values))
}

function optionalArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const values = value.map((item) => String(item)).filter(Boolean)
  return values.length ? values : undefined
}

function assertBrexPath(path: string): string {
  const normalized = path.trim()
  if (!/^\/v[12]\//.test(normalized)) {
    throw new Error('Brex API path must start with /v1/ or /v2/.')
  }
  if (/%(?:2e|2f|5c)/i.test(normalized) || normalized.includes('\\') || normalized.includes('?') || normalized.includes('#')) {
    throw new Error('Brex API path must not contain encoded traversal, backslashes, query strings, or fragments.')
  }
  if (normalized.split('/').includes('..')) {
    throw new Error('Brex API path must not contain dot segments.')
  }
  const pathOnly = normalized.split(/[?#]/)[0]
  if (/^\/v2\/cards\/[^/]+\/(?:pan|secure_email|lock|unlock|terminate)$/.test(pathOnly)) {
    throw new Error('This Brex integration intentionally does not expose card PAN, secure-email, lock, unlock, or terminate card endpoints.')
  }
  return normalized
}

async function brexRequest(auth: BrexAuth, path: string, queryParams?: Record<string, unknown>) {
  const response = await fetch(`${BREX_API_BASE_URL}${appendQuery(assertBrexPath(path), queryParams)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${auth.bearerToken}`,
    },
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Brex API error (${response.status}): ${text || response.statusText}`)
  }
  if (!text) return { success: true }
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

function idProp(displayName = 'ID') {
  return Property.ShortText({ displayName, required: true })
}

function cursorLimitProps(extra: Record<string, any> = {}) {
  return {
    ...extra,
    cursor: Property.ShortText({
      displayName: 'Cursor',
      description: 'Brex pagination cursor returned by the previous response.',
      required: false,
    }),
    limit: Property.Number({
      displayName: 'Limit',
      description: 'Maximum number of results Brex should return.',
      required: false,
    }),
  }
}

function pageQuery(props: Record<string, unknown>) {
  return cleanObject({ cursor: props.cursor, limit: props.limit })
}

function readAction(
  name: string,
  displayName: string,
  description: string,
  pathBuilder: (props: Record<string, unknown>) => string,
  props: Record<string, any> = {},
  queryBuilder?: (props: Record<string, unknown>) => Record<string, unknown> | undefined,
) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props,
    async run(context) {
      const values = context.propsValue as Record<string, unknown>
      return brexRequest(getAuth(context.auth), pathBuilder(values), queryBuilder?.(values))
    },
  })
}

function userExpansionQuery(props: Record<string, unknown>) {
  return mergeQuery({
    cursor: props.cursor,
    limit: props.limit,
    email: props.email,
    remote_display_id: props.remoteDisplayId,
    'expand[]': optionalArray(props.expand),
  })
}

function expensesQuery(props: Record<string, unknown>, includeExpenseTypes = true) {
  return mergeQuery({
    'expand[]': optionalArray(props.expand),
    'user_id[]': optionalArray(props.userIds),
    'parent_expense_id[]': optionalArray(props.parentExpenseIds),
    'budget_id[]': optionalArray(props.budgetIds),
    'spending_entity_id[]': optionalArray(props.spendingEntityIds),
    ...(includeExpenseTypes ? { 'expense_type[]': optionalArray(props.expenseTypes) } : {}),
    'status[]': optionalArray(props.statuses),
    'payment_status[]': optionalArray(props.paymentStatuses),
    purchased_at_start: props.purchasedAtStart,
    purchased_at_end: props.purchasedAtEnd,
    updated_at_start: props.updatedAtStart,
    updated_at_end: props.updatedAtEnd,
    payment_posted_at_start: props.paymentPostedAtStart,
    payment_posted_at_end: props.paymentPostedAtEnd,
    load_custom_fields: props.loadCustomFields,
    cursor: props.cursor,
    limit: props.limit,
  })
}

const getCurrentUserAction = readAction(
  'get_current_user',
  'Get Current User',
  'Team API 1.0: validate the token and get the current Brex user with GET /v2/users/me.',
  () => '/v2/users/me',
)

const getCompanyAction = readAction(
  'get_company',
  'Get Company',
  'Team API 1.0: get the Brex company profile with GET /v2/company.',
  () => '/v2/company',
)

const listUsersAction = readAction(
  'list_users',
  'List Users',
  'Team API 1.0: list Brex users with cursor pagination and official filters.',
  () => '/v2/users',
  cursorLimitProps({
    email: Property.ShortText({ displayName: 'Email', required: false }),
    remoteDisplayId: Property.ShortText({ displayName: 'Remote Display ID', required: false }),
    expand: Property.Array({ displayName: 'Expand', description: 'Values for the official expand[] query parameter.', required: false }),
  }),
  userExpansionQuery,
)

const getUserAction = readAction(
  'get_user',
  'Get User',
  'Team API 1.0: get a Brex user by ID with GET /v2/users/{id}.',
  (props) => `/v2/users/${encodeSegment(String(props.id))}`,
  { id: idProp('User ID') },
)

const listDepartmentsAction = readAction(
  'list_departments',
  'List Departments',
  'Team API 1.0: list Brex departments with GET /v2/departments.',
  () => '/v2/departments',
  cursorLimitProps({ name: Property.ShortText({ displayName: 'Name', required: false }) }),
  (props) => cleanObject({ ...pageQuery(props), name: props.name }),
)

const getDepartmentAction = readAction(
  'get_department',
  'Get Department',
  'Team API 1.0: get a Brex department by ID with GET /v2/departments/{id}.',
  (props) => `/v2/departments/${encodeSegment(String(props.id))}`,
  { id: idProp('Department ID') },
)

const listLocationsAction = readAction(
  'list_locations',
  'List Locations',
  'Team API 1.0: list Brex locations with GET /v2/locations.',
  () => '/v2/locations',
  cursorLimitProps({ name: Property.ShortText({ displayName: 'Name', required: false }) }),
  (props) => cleanObject({ ...pageQuery(props), name: props.name }),
)

const getLocationAction = readAction(
  'get_location',
  'Get Location',
  'Team API 1.0: get a Brex location by ID with GET /v2/locations/{id}.',
  (props) => `/v2/locations/${encodeSegment(String(props.id))}`,
  { id: idProp('Location ID') },
)

const listTitlesAction = readAction(
  'list_titles',
  'List Titles',
  'Team API 1.0: list Brex titles with GET /v2/titles.',
  () => '/v2/titles',
  cursorLimitProps({ name: Property.ShortText({ displayName: 'Name', required: false }) }),
  (props) => cleanObject({ ...pageQuery(props), name: props.name }),
)

const getTitleAction = readAction(
  'get_title',
  'Get Title',
  'Team API 1.0: get a Brex title by ID with GET /v2/titles/{id}.',
  (props) => `/v2/titles/${encodeSegment(String(props.id))}`,
  { id: idProp('Title ID') },
)

const listLegalEntitiesAction = readAction(
  'list_legal_entities',
  'List Legal Entities',
  'Team API 1.0: list Brex legal entities with GET /v2/legal_entities.',
  () => '/v2/legal_entities',
  cursorLimitProps(),
  pageQuery,
)

const getLegalEntityAction = readAction(
  'get_legal_entity',
  'Get Legal Entity',
  'Team API 1.0: get a Brex legal entity by ID with GET /v2/legal_entities/{id}.',
  (props) => `/v2/legal_entities/${encodeSegment(String(props.id))}`,
  { id: idProp('Legal Entity ID') },
)

const listCardAccountsAction = readAction(
  'list_card_accounts',
  'List Card Accounts',
  'Transactions API 1.0: list Brex card accounts with GET /v2/accounts/card.',
  () => '/v2/accounts/card',
)

const listCardsAction = readAction(
  'list_cards',
  'List Cards',
  'Team API 1.0: list Brex cards with GET /v2/cards. This action does not retrieve card PAN data.',
  () => '/v2/cards',
  cursorLimitProps({ userId: Property.ShortText({ displayName: 'User ID', required: false }) }),
  (props) => cleanObject({ ...pageQuery(props), user_id: props.userId }),
)

const getCardAction = readAction(
  'get_card',
  'Get Card',
  'Team API 1.0: get Brex card metadata with GET /v2/cards/{id}. This action does not retrieve card PAN data.',
  (props) => `/v2/cards/${encodeSegment(String(props.id))}`,
  { id: idProp('Card ID') },
)

const listCashAccountsAction = readAction(
  'list_cash_accounts',
  'List Cash Accounts',
  'Transactions API 1.0: list Brex cash accounts with GET /v2/accounts/cash.',
  () => '/v2/accounts/cash',
)

const getPrimaryCashAccountAction = readAction(
  'get_primary_cash_account',
  'Get Primary Cash Account',
  'Transactions API 1.0: get the primary Brex cash account with GET /v2/accounts/cash/primary.',
  () => '/v2/accounts/cash/primary',
)

const getCashAccountAction = readAction(
  'get_cash_account',
  'Get Cash Account',
  'Transactions API 1.0: get a Brex cash account by ID with GET /v2/accounts/cash/{id}.',
  (props) => `/v2/accounts/cash/${encodeSegment(String(props.id))}`,
  { id: idProp('Cash Account ID') },
)

const listCardTransactionsAction = readAction(
  'list_card_transactions',
  'List Card Transactions',
  'Transactions API 1.0: list transactions for all Brex card accounts with GET /v2/transactions/card/primary.',
  () => '/v2/transactions/card/primary',
  cursorLimitProps({
    userIds: Property.Array({ displayName: 'User IDs', description: 'Values for the official user_ids query parameter.', required: false }),
    postedAtStart: Property.DateTime({ displayName: 'Posted At Start', required: false }),
    expand: Property.Array({ displayName: 'Expand', description: 'Values for the official expand[] query parameter.', required: false }),
  }),
  (props) => cleanObject({
    ...pageQuery(props),
    user_ids: optionalArray(props.userIds),
    posted_at_start: props.postedAtStart,
    'expand[]': optionalArray(props.expand),
  }),
)

const listCashTransactionsAction = readAction(
  'list_cash_transactions',
  'List Cash Transactions',
  'Transactions API 1.0: list transactions for a Brex cash account with GET /v2/transactions/cash/{id}.',
  (props) => `/v2/transactions/cash/${encodeSegment(String(props.id))}`,
  cursorLimitProps({
    id: idProp('Cash Account ID'),
    postedAtStart: Property.DateTime({ displayName: 'Posted At Start', required: false }),
  }),
  (props) => cleanObject({ ...pageQuery(props), posted_at_start: props.postedAtStart }),
)

const listCardStatementsAction = readAction(
  'list_card_statements',
  'List Card Statements',
  'Transactions API 1.0: list primary card account statements with GET /v2/accounts/card/primary/statements.',
  () => '/v2/accounts/card/primary/statements',
  cursorLimitProps(),
  pageQuery,
)

const listCashStatementsAction = readAction(
  'list_cash_statements',
  'List Cash Statements',
  'Transactions API 1.0: list statements for a Brex cash account with GET /v2/accounts/cash/{id}/statements.',
  (props) => `/v2/accounts/cash/${encodeSegment(String(props.id))}/statements`,
  cursorLimitProps({ id: idProp('Cash Account ID') }),
  pageQuery,
)

const listExpensesAction = readAction(
  'list_expenses',
  'List Expenses',
  'Expenses API 0.1: list Brex expenses with GET /v1/expenses.',
  () => '/v1/expenses',
  cursorLimitProps({
    expand: Property.Array({ displayName: 'Expand', required: false }),
    userIds: Property.Array({ displayName: 'User IDs', required: false }),
    parentExpenseIds: Property.Array({ displayName: 'Parent Expense IDs', required: false }),
    budgetIds: Property.Array({ displayName: 'Budget IDs', required: false }),
    spendingEntityIds: Property.Array({ displayName: 'Spending Entity IDs', required: false }),
    expenseTypes: Property.Array({ displayName: 'Expense Types', required: false }),
    statuses: Property.Array({ displayName: 'Statuses', required: false }),
    paymentStatuses: Property.Array({ displayName: 'Payment Statuses', required: false }),
    purchasedAtStart: Property.DateTime({ displayName: 'Purchased At Start', required: false }),
    purchasedAtEnd: Property.DateTime({ displayName: 'Purchased At End', required: false }),
    updatedAtStart: Property.DateTime({ displayName: 'Updated At Start', required: false }),
    updatedAtEnd: Property.DateTime({ displayName: 'Updated At End', required: false }),
    paymentPostedAtStart: Property.DateTime({ displayName: 'Payment Posted At Start', required: false }),
    paymentPostedAtEnd: Property.DateTime({ displayName: 'Payment Posted At End', required: false }),
    loadCustomFields: Property.Checkbox({ displayName: 'Load Custom Fields', required: false }),
  }),
  expensesQuery,
)

const getExpenseAction = readAction(
  'get_expense',
  'Get Expense',
  'Expenses API 0.1: get a Brex expense with GET /v1/expenses/{id}.',
  (props) => `/v1/expenses/${encodeSegment(String(props.id))}`,
  {
    id: idProp('Expense ID'),
    expand: Property.Array({ displayName: 'Expand', required: false }),
    loadCustomFields: Property.Checkbox({ displayName: 'Load Custom Fields', required: false }),
  },
  (props) => cleanObject({ 'expand[]': optionalArray(props.expand), load_custom_fields: props.loadCustomFields }),
)

const listCardExpensesAction = readAction(
  'list_card_expenses',
  'List Card Expenses',
  'Expenses API 0.1: list Brex card expenses with GET /v1/expenses/card.',
  () => '/v1/expenses/card',
  cursorLimitProps({
    expand: Property.Array({ displayName: 'Expand', required: false }),
    userIds: Property.Array({ displayName: 'User IDs', required: false }),
    parentExpenseIds: Property.Array({ displayName: 'Parent Expense IDs', required: false }),
    budgetIds: Property.Array({ displayName: 'Budget IDs', required: false }),
    spendingEntityIds: Property.Array({ displayName: 'Spending Entity IDs', required: false }),
    statuses: Property.Array({ displayName: 'Statuses', required: false }),
    paymentStatuses: Property.Array({ displayName: 'Payment Statuses', required: false }),
    purchasedAtStart: Property.DateTime({ displayName: 'Purchased At Start', required: false }),
    purchasedAtEnd: Property.DateTime({ displayName: 'Purchased At End', required: false }),
    updatedAtStart: Property.DateTime({ displayName: 'Updated At Start', required: false }),
    updatedAtEnd: Property.DateTime({ displayName: 'Updated At End', required: false }),
    paymentPostedAtStart: Property.DateTime({ displayName: 'Payment Posted At Start', required: false }),
    paymentPostedAtEnd: Property.DateTime({ displayName: 'Payment Posted At End', required: false }),
    loadCustomFields: Property.Checkbox({ displayName: 'Load Custom Fields', required: false }),
  }),
  (props) => expensesQuery(props, false),
)

const getCardExpenseAction = readAction(
  'get_card_expense',
  'Get Card Expense',
  'Expenses API 0.1: get a Brex card expense with GET /v1/expenses/card/{expense_id}.',
  (props) => `/v1/expenses/card/${encodeSegment(String(props.expenseId))}`,
  {
    expenseId: idProp('Card Expense ID'),
    expand: Property.Array({ displayName: 'Expand', required: false }),
    loadCustomFields: Property.Checkbox({ displayName: 'Load Custom Fields', required: false }),
  },
  (props) => cleanObject({ 'expand[]': optionalArray(props.expand), load_custom_fields: props.loadCustomFields }),
)

const listBudgetProgramsAction = readAction(
  'list_budget_programs',
  'List Budget Programs',
  'Budgets API 1.0: list Brex budget programs with GET /v1/budget_programs.',
  () => '/v1/budget_programs',
  cursorLimitProps(),
  pageQuery,
)

const getBudgetProgramAction = readAction(
  'get_budget_program',
  'Get Budget Program',
  'Budgets API 1.0: get a Brex budget program with GET /v1/budget_programs/{id}.',
  (props) => `/v1/budget_programs/${encodeSegment(String(props.id))}`,
  { id: idProp('Budget Program ID') },
)

const listBudgetsAction = readAction(
  'list_budgets',
  'List Budgets',
  'Budgets API 1.0: list Brex budgets with GET /v2/budgets.',
  () => '/v2/budgets',
  cursorLimitProps(),
  pageQuery,
)

const getBudgetAction = readAction(
  'get_budget',
  'Get Budget',
  'Budgets API 1.0: get a Brex budget with GET /v2/budgets/{id}.',
  (props) => `/v2/budgets/${encodeSegment(String(props.id))}`,
  { id: idProp('Budget ID') },
)

const listSpendLimitsAction = readAction(
  'list_spend_limits',
  'List Spend Limits',
  'Budgets API 1.0: list Brex spend limits with GET /v2/spend_limits.',
  () => '/v2/spend_limits',
  cursorLimitProps({
    memberUserIds: Property.Array({ displayName: 'Member User IDs', description: 'Values for the official member_user_id[] query parameter.', required: false }),
  }),
  (props) => cleanObject({ ...pageQuery(props), 'member_user_id[]': optionalArray(props.memberUserIds) }),
)

const getSpendLimitAction = readAction(
  'get_spend_limit',
  'Get Spend Limit',
  'Budgets API 1.0: get a Brex spend limit with GET /v2/spend_limits/{id}.',
  (props) => `/v2/spend_limits/${encodeSegment(String(props.id))}`,
  { id: idProp('Spend Limit ID') },
)

export const brex = createPiece({
  displayName: 'Brex',
  description: 'Read-only Brex Team API 1.0, Transactions API 1.0, Expenses API 0.1, and Budgets API 1.0.',
  logoUrl: 'https://www.brex.com/logo.png',
  authors: [],
  categories: [PieceCategory.ACCOUNTING, PieceCategory.PAYMENT_PROCESSING, PieceCategory.COMMERCE],
  auth: brexAuth,
  actions: [
    getCurrentUserAction,
    getCompanyAction,
    listUsersAction,
    getUserAction,
    listDepartmentsAction,
    getDepartmentAction,
    listLocationsAction,
    getLocationAction,
    listTitlesAction,
    getTitleAction,
    listLegalEntitiesAction,
    getLegalEntityAction,
    listCardAccountsAction,
    listCardsAction,
    getCardAction,
    listCashAccountsAction,
    getPrimaryCashAccountAction,
    getCashAccountAction,
    listCardTransactionsAction,
    listCashTransactionsAction,
    listCardStatementsAction,
    listCashStatementsAction,
    listExpensesAction,
    getExpenseAction,
    listCardExpensesAction,
    getCardExpenseAction,
    listBudgetProgramsAction,
    getBudgetProgramAction,
    listBudgetsAction,
    getBudgetAction,
    listSpendLimitsAction,
    getSpendLimitAction,
  ],
  triggers: [],
})
