import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type VaultAuth = {
  baseUrl: string
  token: string
}

async function vaultRequest(auth: VaultAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const baseUrl = auth.baseUrl.replace(/\/$/, '')
  const response = await fetch(`${baseUrl}/v1${path}`, {
    method,
    headers: {
      'X-Vault-Token': auth.token,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Vault API error (${response.status}): ${error}`)
  }
  return response.json()
}

const readSecretAction = createAction({
  name: 'read_secret',
  displayName: 'Read Secret',
  description: 'Read a secret from a KV secrets engine path',
  requireAuth: true,
  props: {
    mountPath: Property.ShortText({ displayName: 'Mount Path', description: 'Secrets engine mount path (e.g., secret)', required: true, defaultValue: 'secret' }),
    secretPath: Property.ShortText({ displayName: 'Secret Path', description: 'Path to the secret within the mount (e.g., myapp/config)', required: true }),
    kvVersion: Property.StaticDropdown({
      displayName: 'KV Version',
      required: false,
      defaultValue: '2',
      options: {
        options: [
          { label: 'KV v1', value: '1' },
          { label: 'KV v2', value: '2' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as VaultAuth
    const { mountPath, secretPath, kvVersion } = context.propsValue as unknown as { mountPath: string; secretPath: string; kvVersion?: string }
    const path = kvVersion === '1'
      ? `/${mountPath}/${secretPath}`
      : `/${mountPath}/data/${secretPath}`
    return vaultRequest(auth, path)
  },
})

const writeSecretAction = createAction({
  name: 'write_secret',
  displayName: 'Write Secret',
  description: 'Write a secret to a KV secrets engine path',
  requireAuth: true,
  props: {
    mountPath: Property.ShortText({ displayName: 'Mount Path', description: 'Secrets engine mount path (e.g., secret)', required: true, defaultValue: 'secret' }),
    secretPath: Property.ShortText({ displayName: 'Secret Path', description: 'Path to the secret within the mount (e.g., myapp/config)', required: true }),
    data: Property.LongText({ displayName: 'Data', description: 'JSON object with the secret data (e.g., {"username":"admin","password":"s3cr3t"})', required: true }),
    kvVersion: Property.StaticDropdown({
      displayName: 'KV Version',
      required: false,
      defaultValue: '2',
      options: {
        options: [
          { label: 'KV v1', value: '1' },
          { label: 'KV v2', value: '2' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as VaultAuth
    const { mountPath, secretPath, data, kvVersion } = context.propsValue as unknown as {
      mountPath: string; secretPath: string; data: string; kvVersion?: string
    }
    let parsedData: Record<string, unknown>
    try {
      parsedData = JSON.parse(data)
    } catch {
      throw new Error('Data must be valid JSON')
    }
    const path = kvVersion === '1'
      ? `/${mountPath}/${secretPath}`
      : `/${mountPath}/data/${secretPath}`
    const body = kvVersion === '1' ? parsedData : { data: parsedData }
    return vaultRequest(auth, path, 'POST', body)
  },
})

const listSecretsAction = createAction({
  name: 'list_secrets',
  displayName: 'List Secrets',
  description: 'List secret keys at a given path in a KV secrets engine',
  requireAuth: true,
  props: {
    mountPath: Property.ShortText({ displayName: 'Mount Path', description: 'Secrets engine mount path (e.g., secret)', required: true, defaultValue: 'secret' }),
    secretPath: Property.ShortText({ displayName: 'Secret Path', description: 'Path to list keys from (leave empty for root)', required: false }),
    kvVersion: Property.StaticDropdown({
      displayName: 'KV Version',
      required: false,
      defaultValue: '2',
      options: {
        options: [
          { label: 'KV v1', value: '1' },
          { label: 'KV v2', value: '2' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as VaultAuth
    const { mountPath, secretPath, kvVersion } = context.propsValue as unknown as { mountPath: string; secretPath?: string; kvVersion?: string }
    const subPath = secretPath ? `/${secretPath}` : ''
    const path = kvVersion === '1'
      ? `/${mountPath}${subPath}`
      : `/${mountPath}/metadata${subPath}`
    return vaultRequest(auth, `${path}?list=true`, 'GET')
  },
})

const getHealthAction = createAction({
  name: 'get_health',
  displayName: 'Get Health',
  description: 'Check the health and seal status of the Vault server',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as VaultAuth
    return vaultRequest(auth, '/sys/health')
  },
})

const deleteSecretAction = createAction({
  name: 'delete_secret',
  displayName: 'Delete Secret',
  description: 'Delete a secret at a given path in a KV secrets engine',
  requireAuth: true,
  props: {
    mountPath: Property.ShortText({ displayName: 'Mount Path', description: 'Secrets engine mount path (e.g., secret)', required: true, defaultValue: 'secret' }),
    secretPath: Property.ShortText({ displayName: 'Secret Path', description: 'Path to the secret to delete', required: true }),
    kvVersion: Property.StaticDropdown({
      displayName: 'KV Version',
      required: false,
      defaultValue: '2',
      options: {
        options: [
          { label: 'KV v1', value: '1' },
          { label: 'KV v2', value: '2' },
        ],
      },
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as VaultAuth
    const { mountPath, secretPath, kvVersion } = context.propsValue as unknown as { mountPath: string; secretPath: string; kvVersion?: string }
    const path = kvVersion === '1'
      ? `/${mountPath}/${secretPath}`
      : `/${mountPath}/data/${secretPath}`
    return vaultRequest(auth, path, 'DELETE')
  },
})

export const vault = createPiece({
  displayName: 'HashiCorp Vault',
  description: 'Secrets management and data protection platform for secure storage of sensitive data',
  logoUrl: 'https://cdn.activepieces.com/pieces/vault.png',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Vault server credentials',
    required: true,
    props: {
      baseUrl: Property.ShortText({
        displayName: 'Vault URL',
        description: 'Your Vault server URL (e.g., https://vault.example.com:8200)',
        required: true,
      }),
      token: PieceAuth.SecretText({
        displayName: 'Vault Token',
        description: 'Your Vault authentication token',
        required: true,
      }),
    },
  }),
  actions: [readSecretAction, writeSecretAction, listSecretsAction, getHealthAction, deleteSecretAction],
  triggers: [],
})
