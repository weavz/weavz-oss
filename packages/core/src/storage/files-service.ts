import { uploadFile, getPresignedUrl, buildStorageKey } from './r2-client'
import type { StorageProvider } from '../providers/types'

export function createFilesService(
  storage: StorageProvider,
  tenantId: string,
  contextId: string,
  executionId: string,
  r2Config?: {
    accountId: string
    accessKeyId: string
    secretAccessKey: string
    bucketName: string
  }
) {
  return {
    write: async (params: { fileName: string; data: ArrayBuffer | Uint8Array | string }): Promise<string> => {
      const key = buildStorageKey(tenantId, contextId, executionId, params.fileName)
      await uploadFile(storage, key, params.data)
      if (r2Config) {
        return getPresignedUrl(key, 3600, r2Config)
      }
      return key
    },
  }
}
