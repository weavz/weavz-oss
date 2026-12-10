export interface BrowserFileValue {
  filename: string
  extension: string
  base64: string
  size: number
  mimeType: string
}

export const MAX_INLINE_FILE_BYTES = 10 * 1024 * 1024

export const COMMON_FILE_ACCEPT =
  [
    'image/*',
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/json',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'audio/*',
    'video/*',
  ].join(',')

export function getFileExtension(fileName: string): string {
  const lastSegment = fileName.split(/[\\/]/).pop() ?? fileName
  const dotIndex = lastSegment.lastIndexOf('.')
  if (dotIndex <= 0 || dotIndex === lastSegment.length - 1) return ''
  return lastSegment.slice(dotIndex + 1).toLowerCase()
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb >= 10 ? 0 : 1)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export async function browserFileToValue(file: File): Promise<BrowserFileValue> {
  if (file.size > MAX_INLINE_FILE_BYTES) {
    throw new Error(`Files must be ${formatFileSize(MAX_INLINE_FILE_BYTES)} or smaller.`)
  }

  const base64 = arrayBufferToBase64(await file.arrayBuffer())
  return {
    filename: file.name,
    extension: getFileExtension(file.name),
    base64,
    size: file.size,
    mimeType: file.type || 'application/octet-stream',
  }
}
