import type { StorageProvider, StorageFile } from '../types'

export function createCfStorageProvider(bucket: R2Bucket): StorageProvider {
  return {
    async put(
      key: string,
      data: ArrayBuffer | Uint8Array | string,
      contentType?: string
    ): Promise<void> {
      await bucket.put(key, data, {
        httpMetadata: { contentType: contentType || 'application/octet-stream' },
      })
    },

    async get(key: string): Promise<ArrayBuffer | null> {
      const obj = await bucket.get(key)
      if (!obj) return null
      return obj.arrayBuffer()
    },

    async delete(key: string): Promise<void> {
      await bucket.delete(key)
    },

    async list(prefix: string): Promise<string[]> {
      const keys: string[] = []
      let cursor: string | undefined
      do {
        const result = await bucket.list({ prefix, cursor })
        for (const obj of result.objects) {
          keys.push(obj.key)
        }
        cursor = result.truncated ? result.cursor : undefined
      } while (cursor)
      return keys
    },

    async listWithSizes(prefix: string): Promise<StorageFile[]> {
      const files: StorageFile[] = []
      let cursor: string | undefined
      do {
        const result = await bucket.list({ prefix, cursor })
        for (const obj of result.objects) {
          files.push({
            key: obj.key,
            size: obj.size,
            lastModified: obj.uploaded,
          })
        }
        cursor = result.truncated ? result.cursor : undefined
      } while (cursor)
      return files
    },
  }
}
