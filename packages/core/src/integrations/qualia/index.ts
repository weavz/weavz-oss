import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type QualiaAuth = {
  username: string
  password: string
  baseUrl: string
}

type JsonObject = Record<string, unknown>

function qualiaAuth(auth: unknown): Required<QualiaAuth> {
  const props = customAuthProps<QualiaAuth>(auth, 'Qualia API authentication')
  const username = props.username?.trim()
  const password = props.password?.trim()
  if (!username || !password) throw new Error('Qualia username and password are required.')
  return {
    username,
    password,
    baseUrl: normalizePublicHttpsServiceUrl(props.baseUrl, 'Qualia GraphQL API URL'),
  }
}

async function readResponse(response: Response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function qualiaGraphqlRequest(auth: unknown, query: string, variables?: JsonObject, operationName?: string) {
  const credentials = qualiaAuth(auth)
  const response = await fetch(credentials.baseUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${credentials.username}:${credentials.password}`)}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      ...(variables ? { variables } : {}),
      ...(operationName ? { operationName } : {}),
    }),
  })
  const data = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Qualia API error (${response.status}): ${typeof data === 'string' ? data : JSON.stringify(data)}`)
  }
  return data
}

function graphqlAction(name: string, displayName: string, description: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      document: Property.LongText({
        displayName: 'GraphQL Document',
        description: 'Qualia GraphQL query or mutation document.',
        required: true,
      }),
      variables: Property.Json({ displayName: 'Variables', description: 'Optional GraphQL variables object.', required: false }),
      operationName: Property.ShortText({ displayName: 'Operation Name', required: false }),
    },
    async run(context) {
      const { document, variables, operationName } = context.propsValue as {
        document: string
        variables?: JsonObject
        operationName?: string
      }
      const trimmed = document.trim()
      if (!trimmed) throw new Error('GraphQL Document is required.')
      return qualiaGraphqlRequest(
        context.auth,
        trimmed,
        variables && typeof variables === 'object' && !Array.isArray(variables) ? variables : undefined,
        operationName?.trim() || undefined,
      )
    },
  })
}

export const qualia = createPiece({
  displayName: 'Qualia',
  description: 'Run authorized Qualia title, escrow, order, message, document, and reporting GraphQL operations.',
  logoUrl: 'https://weavz.io/integrations/qualia.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY],
  auth: PieceAuth.CustomAuth({
    displayName: 'Qualia Basic Auth',
    description: 'Connect to the Qualia GraphQL API using the organization credentials and endpoint issued by Qualia.',
    required: true,
    props: {
      baseUrl: Property.ShortText({
        displayName: 'GraphQL API URL',
        description: 'Full Qualia GraphQL HTTPS endpoint URL supplied for your organization.',
        required: true,
      }),
      username: Property.ShortText({ displayName: 'Username', required: true }),
      password: PieceAuth.SecretText({ displayName: 'Password', required: true }),
    },
  }),
  actions: [
    graphqlAction('run_query', 'Run Query', 'Run an authorized Qualia GraphQL read query.'),
    graphqlAction('run_mutation', 'Run Mutation', 'Run an authorized Qualia GraphQL write mutation such as placing title orders or sending messages/documents.'),
  ],
  triggers: [],
})
