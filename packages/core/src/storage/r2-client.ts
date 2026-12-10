import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { StorageProvider } from '../providers/types'

export async function uploadFile(
  storage: StorageProvider,
  key: string,
  data: ArrayBuffer | Uint8Array | string,
  contentType: string = 'application/octet-stream'
): Promise<void> {
  await storage.put(key, data, contentType)
}

export async function downloadFile(
  storage: StorageProvider,
  key: string
): Promise<ArrayBuffer | null> {
  return storage.get(key)
}

export async function deleteFile(storage: StorageProvider, key: string): Promise<void> {
  await storage.delete(key)
}

export async function getPresignedUrl(
  key: string,
  expiresIn: number,
  r2Config: {
    accountId?: string
    endpoint?: string
    accessKeyId: string
    secretAccessKey: string
    bucketName: string
    region?: string
    forcePathStyle?: boolean
  }
): Promise<string> {
  const endpoint = r2Config.endpoint || (r2Config.accountId ? `https://${r2Config.accountId}.r2.cloudflarestorage.com` : undefined)
  if (!endpoint) throw new Error('Storage endpoint or R2 account ID is required for presigned URLs')
  if (!r2Config.accessKeyId || !r2Config.secretAccessKey) {
    throw new Error('Storage access keys are required for presigned URLs')
  }

  const client = new S3Client({
    region: r2Config.region || 'auto',
    endpoint,
    credentials: {
      accessKeyId: r2Config.accessKeyId,
      secretAccessKey: r2Config.secretAccessKey,
    },
    forcePathStyle: r2Config.forcePathStyle ?? true,
  })

  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: r2Config.bucketName,
      Key: key,
    }),
    { expiresIn }
  )
}

export function buildStorageKey(
  tenantId: string,
  contextId: string,
  executionId: string,
  fileName: string
): string {
  return `${tenantId}/${contextId}/${executionId}/${fileName}`
}
