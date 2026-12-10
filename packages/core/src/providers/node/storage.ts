import type { StorageProvider, StorageFile } from '../types'
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3'

interface S3StorageConfig {
  endpoint: string
  region?: string
  accessKeyId: string
  secretAccessKey: string
  bucketName: string
}

export function createNodeStorageProvider(config: S3StorageConfig): StorageProvider {
  const client = new S3Client({
    region: config.region || 'auto',
    endpoint: config.endpoint,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    forcePathStyle: true,
  })

  return {
    async put(
      key: string,
      data: ArrayBuffer | Uint8Array | string,
      contentType?: string
    ): Promise<void> {
      const body = typeof data === 'string'
        ? Buffer.from(data, 'utf-8')
        : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data)
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucketName,
          Key: key,
          Body: body,
          ContentType: contentType || 'application/octet-stream',
        })
      )
    },

    async get(key: string): Promise<ArrayBuffer | null> {
      try {
        const result = await client.send(
          new GetObjectCommand({
            Bucket: config.bucketName,
            Key: key,
          })
        )
        if (!result.Body) return null
        const bytes = await result.Body.transformToByteArray()
        return bytes.buffer as ArrayBuffer
      } catch (error: unknown) {
        if ((error as { name?: string }).name === 'NoSuchKey') return null
        throw error
      }
    },

    async delete(key: string): Promise<void> {
      await client.send(
        new DeleteObjectCommand({
          Bucket: config.bucketName,
          Key: key,
        })
      )
    },

    async list(prefix: string): Promise<string[]> {
      const keys: string[] = []
      let continuationToken: string | undefined
      do {
        const result = await client.send(
          new ListObjectsV2Command({
            Bucket: config.bucketName,
            Prefix: prefix,
            ContinuationToken: continuationToken,
          })
        )
        if (result.Contents) {
          for (const obj of result.Contents) {
            if (obj.Key) keys.push(obj.Key)
          }
        }
        continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined
      } while (continuationToken)
      return keys
    },

    async listWithSizes(prefix: string): Promise<StorageFile[]> {
      const files: StorageFile[] = []
      let continuationToken: string | undefined
      do {
        const result = await client.send(
          new ListObjectsV2Command({
            Bucket: config.bucketName,
            Prefix: prefix,
            ContinuationToken: continuationToken,
          })
        )
        if (result.Contents) {
          for (const obj of result.Contents) {
            if (obj.Key) {
              files.push({
                key: obj.Key,
                size: obj.Size ?? 0,
                lastModified: obj.LastModified ?? new Date(0),
              })
            }
          }
        }
        continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined
      } while (continuationToken)
      return files
    },
  }
}
