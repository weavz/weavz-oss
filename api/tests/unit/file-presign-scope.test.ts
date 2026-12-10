import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@weavz/core/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@weavz/core/storage')>()
  return {
    ...actual,
    getPresignedUrl: vi.fn(async (key: string) => `https://signed.example/${encodeURIComponent(key)}`),
  }
})

import { getPresignedUrl } from '@weavz/core/storage'
import { hashApiKeyForStorage } from '@weavz/core/auth'
import { createMockRuntime, createTestApp, VALID_ORG } from '../helpers'

const WORKSPACE_A = '550e8400-e29b-41d4-a716-4466554400a1'
const WORKSPACE_B = '550e8400-e29b-41d4-a716-4466554400b2'
const END_USER_A = '550e8400-e29b-41d4-a716-4466554400c3'
const END_USER_B = '550e8400-e29b-41d4-a716-4466554400d4'

function runtimeWithApiKey(permissions: Record<string, unknown> | null, options: { presign?: boolean } = { presign: true }) {
  const runtime = createMockRuntime({
    selectResult: [{
      id: 'api-key-1',
      orgId: VALID_ORG,
      expiresAt: null,
      permissions,
    }],
  })
  if (options.presign !== false) {
    runtime.config.storageAccountId = 'r2-account'
    runtime.config.storageAccessKeyId = 'r2-access-key'
    runtime.config.storageSecretAccessKey = 'r2-secret-key'
    runtime.config.storageBucketName = 'weavz-files'
  }
  return runtime
}

async function requestFile(key: string, permissions: Record<string, unknown> | null, workspaceId?: string) {
  const runtime = runtimeWithApiKey(permissions)
  const app = createTestApp(runtime)
  const params = new URLSearchParams({ key })
  if (workspaceId) params.set('workspaceId', workspaceId)
  return app.request(`/api/v1/files?${params.toString()}`, {
    headers: { Authorization: 'Bearer wvz_test_key' },
  })
}

async function requestFileDownload(key: string, permissions: Record<string, unknown> | null, workspaceId?: string) {
  const runtime = runtimeWithApiKey(permissions)
  const app = createTestApp(runtime)
  const params = new URLSearchParams({ key, download: '1' })
  if (workspaceId) params.set('workspaceId', workspaceId)
  return app.request(`/api/v1/files?${params.toString()}`, {
    headers: { Authorization: 'Bearer wvz_test_key' },
    redirect: 'manual',
  })
}

async function requestFileWithMcp(key: string, server: Record<string, unknown>, workspaceId?: string) {
  const token = 'mcp_file_scope_test_token'
  const runtime = createMockRuntime({
    selectResult: [{
      id: 'mcp-server-1',
      orgId: VALID_ORG,
      bearerTokenHash: await hashApiKeyForStorage(token),
      workspaceId: null,
      endUserId: null,
      suspendedAt: null,
      ...server,
    }],
  })
  runtime.config.storageAccountId = 'r2-account'
  runtime.config.storageAccessKeyId = 'r2-access-key'
  runtime.config.storageSecretAccessKey = 'r2-secret-key'
  runtime.config.storageBucketName = 'weavz-files'
  const app = createTestApp(runtime)
  const params = new URLSearchParams({ key })
  if (workspaceId) params.set('workspaceId', workspaceId)
  return app.request(`/api/v1/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
}

describe('file presign workspace scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('allows workspace-scoped API keys to presign temp files in their workspace', async () => {
    const key = `storage/${VALID_ORG}/temp/${WORKSPACE_A}/download.pdf`
    const res = await requestFile(key, { scope: 'workspace', workspaceIds: [WORKSPACE_A] })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ url: `https://signed.example/${encodeURIComponent(key)}` })
    expect(getPresignedUrl).toHaveBeenCalledWith(key, 3600, expect.any(Object))
  })

  it('redirects direct downloads after the same file scope checks pass', async () => {
    const key = `storage/${VALID_ORG}/temp/${WORKSPACE_A}/download.pdf`
    const res = await requestFileDownload(key, { scope: 'workspace', workspaceIds: [WORKSPACE_A] })

    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`https://signed.example/${encodeURIComponent(key)}`)
    expect(getPresignedUrl).toHaveBeenCalledWith(key, 3600, expect.objectContaining({
      endpoint: undefined,
      accountId: 'r2-account',
      bucketName: 'weavz-files',
    }))
  })

  it('rejects workspace-scoped API keys for another workspace file', async () => {
    const key = `storage/${VALID_ORG}/temp/${WORKSPACE_B}/download.pdf`
    const res = await requestFile(key, { scope: 'workspace', workspaceIds: [WORKSPACE_A] })

    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({
      code: 'SCOPE_DENIED',
      error: 'API key does not have access to this workspace',
    })
    expect(getPresignedUrl).not.toHaveBeenCalled()
  })

  it('rejects org and global storage keys for workspace-scoped API keys', async () => {
    const orgKey = `storage/${VALID_ORG}/org/report.pdf`
    const orgRes = await requestFile(orgKey, { scope: 'workspace', workspaceIds: [WORKSPACE_A] })
    expect(orgRes.status).toBe(403)

    const globalTempKey = `storage/${VALID_ORG}/temp/global/download.pdf`
    const globalRes = await requestFile(globalTempKey, { scope: 'workspace', workspaceIds: [WORKSPACE_A] })
    expect(globalRes.status).toBe(403)

    expect(getPresignedUrl).not.toHaveBeenCalled()
  })

  it('allows org-scoped API keys to presign org storage keys', async () => {
    const key = `storage/${VALID_ORG}/org/report.pdf`
    const res = await requestFile(key, { scope: 'org' })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ url: `https://signed.example/${encodeURIComponent(key)}` })
  })

  it('streams scoped downloads through the API when presign keys are not configured', async () => {
    const key = `storage/${VALID_ORG}/temp/${WORKSPACE_A}/download.pdf`
    const runtime = runtimeWithApiKey({ scope: 'workspace', workspaceIds: [WORKSPACE_A] }, { presign: false })
    await runtime.storage.put(key, new TextEncoder().encode('hello file').buffer, 'application/pdf')
    const app = createTestApp(runtime)
    const params = new URLSearchParams({ key, download: '1' })

    const res = await app.request(`/api/v1/files?${params.toString()}`, {
      headers: { Authorization: 'Bearer wvz_test_key' },
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/octet-stream')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="download.pdf"')
    expect(await res.text()).toBe('hello file')
    expect(getPresignedUrl).not.toHaveBeenCalled()
  })

  it('requires explicit workspace confirmation for external-scope storage keys', async () => {
    const key = `storage/${VALID_ORG}/ext/${WORKSPACE_A}/customer-123/report.pdf`
    const permissions = { scope: 'workspace', workspaceIds: [WORKSPACE_A] }

    const missingWorkspace = await requestFile(key, permissions)
    expect(missingWorkspace.status).toBe(403)

    const wrongWorkspace = await requestFile(key, permissions, WORKSPACE_B)
    expect(wrongWorkspace.status).toBe(403)

    const allowed = await requestFile(key, permissions, WORKSPACE_A)
    expect(allowed.status).toBe(200)
  })

  it('allows MCP bearer tokens to presign files inside their workspace and end-user scope', async () => {
    const key = `storage/${VALID_ORG}/temp/${WORKSPACE_A}/user/${END_USER_A}/download.pdf`
    const res = await requestFileWithMcp(key, { workspaceId: WORKSPACE_A, endUserId: END_USER_A })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ url: `https://signed.example/${encodeURIComponent(key)}` })
  })

  it('rejects MCP bearer file presign for another workspace', async () => {
    const key = `storage/${VALID_ORG}/temp/${WORKSPACE_B}/download.pdf`
    const res = await requestFileWithMcp(key, { workspaceId: WORKSPACE_A, endUserId: END_USER_A })

    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({
      code: 'SCOPE_DENIED',
      error: 'MCP server cannot access files outside its workspace',
    })
  })

  it('rejects MCP bearer file presign for another end user', async () => {
    const key = `storage/${VALID_ORG}/temp/${WORKSPACE_A}/user/${END_USER_B}/download.pdf`
    const res = await requestFileWithMcp(key, { workspaceId: WORKSPACE_A, endUserId: END_USER_A })

    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({
      code: 'SCOPE_DENIED',
      error: 'MCP server cannot access files for another end user',
    })
  })

  it('rejects end-user-scoped files for workspace-only MCP bearer tokens', async () => {
    const key = `storage/${VALID_ORG}/temp/${WORKSPACE_A}/user/${END_USER_A}/download.pdf`
    const res = await requestFileWithMcp(key, { workspaceId: WORKSPACE_A, endUserId: null })

    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({
      code: 'SCOPE_DENIED',
      error: 'MCP server cannot access end-user-scoped files',
    })
  })
})
