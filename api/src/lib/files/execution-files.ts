import type { Runtime } from '@weavz/core/providers'
import { getPresignedUrl, sanitizePath } from '@weavz/core/storage'

export interface WriteExecutionFileParams {
  orgId: string
  workspaceId?: string | null
  endUserId?: string | null
  fileName: string
  data: ArrayBuffer | Uint8Array | string
  contentType?: string
}

function normalizeFileName(fileName: string): string {
  const sanitized = sanitizePath(fileName).replace(/^\/+/, '')
  return sanitized || 'file'
}

export function buildFileAccessUrl(
  runtime: Runtime,
  key: string,
  workspaceId?: string | null,
  options: { download?: boolean } = {},
): string {
  const query = new URLSearchParams({ key })
  if (workspaceId) query.set('workspaceId', workspaceId)
  if (options.download) query.set('download', '1')
  return `${runtime.config.publicUrl}/api/v1/files?${query.toString()}`
}

export async function createDownloadFileUrl(
  runtime: Runtime,
  key: string,
  workspaceId?: string | null,
  expiresIn = 3600,
): Promise<string> {
  const { config } = runtime
  if ((config.storageEndpoint || config.storageAccountId) && config.storageAccessKeyId && config.storageSecretAccessKey) {
    return getPresignedUrl(key, expiresIn, {
      endpoint: config.storageEndpoint,
      accountId: config.storageAccountId,
      accessKeyId: config.storageAccessKeyId,
      secretAccessKey: config.storageSecretAccessKey,
      bucketName: config.storageBucketName || 'weavz-files',
      region: config.storageRegion,
    })
  }

  return buildFileAccessUrl(runtime, key, workspaceId, { download: true })
}

export async function writeExecutionFile(
  runtime: Runtime,
  params: WriteExecutionFileParams,
): Promise<string> {
  const id = crypto.randomUUID()
  const fileName = normalizeFileName(params.fileName)
  const workspaceSegment = params.workspaceId || 'global'
  const userSegment = params.workspaceId && params.endUserId
    ? `/user/${sanitizePath(params.endUserId)}`
    : ''
  const key = `storage/${params.orgId}/temp/${workspaceSegment}${userSegment}/${id}_${fileName}`

  await runtime.storage.put(key, params.data, params.contentType)

  return createDownloadFileUrl(runtime, key, params.workspaceId)
}

export function base64ToBytes(value: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(value, 'base64')
  }

  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}
