type JsonRecord = Record<string, unknown>
type BufferLikeConstructor = {
  from(value: string, encoding: 'base64'): Uint8Array
}

export interface ResolvedFileInput {
  bytes: Uint8Array
  base64: string
  mimeType: string
  filename: string
  extension?: string
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function looksLikeInlineFile(value: JsonRecord): boolean {
  return typeof value.base64 === 'string' &&
    (typeof value.filename === 'string' || typeof value.extension === 'string' || typeof value.mimeType === 'string')
}

export function stripDataUrlPrefix(base64: string): string {
  const commaIndex = base64.indexOf(',')
  if (base64.startsWith('data:') && commaIndex >= 0) return base64.slice(commaIndex + 1)
  return base64
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function getBufferConstructor(): BufferLikeConstructor | undefined {
  const candidate = (globalThis as unknown as { Buffer?: BufferLikeConstructor }).Buffer
  return candidate && typeof candidate.from === 'function' ? candidate : undefined
}

function base64ToBytes(base64: string): Uint8Array {
  const clean = normalizeBase64Payload(stripDataUrlPrefix(base64))
  const BufferCtor = getBufferConstructor()
  if (BufferCtor) return BufferCtor.from(clean, 'base64')
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function normalizeBase64Payload(value: string): string {
  const clean = value.replace(/\s/g, '')
  if (!clean) throw new Error('File base64 content cannot be empty.')
  const standard = /^[A-Za-z0-9+/]*={0,2}$/.test(clean)
  const urlSafe = /^[A-Za-z0-9_-]*={0,2}$/.test(clean)
  if (!standard && !urlSafe) {
    throw new Error('File data must be a data URL, HTTP(S) URL, or valid base64 content. Local filesystem paths are not supported.')
  }
  const normalized = urlSafe && !standard
    ? clean.replace(/-/g, '+').replace(/_/g, '/')
    : clean
  const withoutPadding = normalized.replace(/=+$/, '')
  if (withoutPadding.length % 4 === 1 || /=(?=.*=*[A-Za-z0-9+/])/.test(normalized)) {
    throw new Error('File data must be valid base64 content.')
  }
  return withoutPadding + '='.repeat((4 - (withoutPadding.length % 4)) % 4)
}

function looksLikeLocalPath(value: string): boolean {
  if (/^file:\/\//i.test(value)) return true
  if (/^(?:[A-Za-z]:[\\/]|\\\\)/.test(value)) return true
  if (/^(?:~|\.{1,2})(?:\/|\\)/.test(value)) return true
  if (/^\/(?:Users|home|tmp|var|private|Volumes|mnt|workspace|app|opt|etc|root)\//.test(value)) return true
  if (!/[\\/]/.test(value)) return false
  const segments = value.split(/[\\/]+/).filter(Boolean)
  const last = segments[segments.length - 1] || ''
  if (segments.length >= 2 && /\.[A-Za-z0-9]{1,12}$/.test(last)) return true
  return segments.length >= 3 && !/[+=]/.test(value)
}

function rejectLocalPathInput(value: string): void {
  if (looksLikeLocalPath(value)) {
    throw new Error('Local filesystem paths are not supported for file inputs. Provide a data URL, valid base64 content, an inline file object, or an HTTP(S) download URL.')
  }
}

function parseDataUrl(value: string): { mimeType?: string; bytes: Uint8Array; base64: string } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/is.exec(value)
  if (!match) return null
  const mimeType = match[1] || undefined
  const isBase64 = Boolean(match[2])
  const payload = match[3] || ''
  const bytes = isBase64
    ? base64ToBytes(payload)
    : new TextEncoder().encode(decodeURIComponent(payload))
  return { mimeType, bytes, base64: bytesToBase64(bytes) }
}

function maybeUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

function extensionFromName(name: string | undefined): string | undefined {
  const clean = name?.split('?')[0]?.split('#')[0]?.split('/').pop() || ''
  const extension = clean.includes('.') ? clean.split('.').pop()?.toLowerCase() : undefined
  return extension || undefined
}

function filenameFromUrl(url: URL): string | undefined {
  const decoded = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '')
  return decoded || undefined
}

function filenameFromContentDisposition(value: string | null): string | undefined {
  if (!value) return undefined
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(value)
  if (utf8Match?.[1]) return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ''))
  const match = /filename=([^;]+)/i.exec(value)
  return match?.[1]?.trim().replace(/^"|"$/g, '') || undefined
}

function mimeFromExtension(extension: string | undefined, fallback = 'application/octet-stream'): string {
  const clean = String(extension ?? '').replace(/^\./, '').toLowerCase()
  const types: Record<string, string> = {
    txt: 'text/plain',
    text: 'text/plain',
    json: 'application/json',
    csv: 'text/csv',
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    mp4: 'video/mp4',
    webm: 'video/webm',
  }
  return types[clean] ?? fallback
}

function cleanMimeType(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const mimeType = value.split(';', 1)[0].trim().toLowerCase()
  return mimeType || undefined
}

async function fetchUrlFile(url: URL): Promise<ResolvedFileInput> {
  const response = await fetch(url)
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`Failed to fetch file URL (${response.status}): ${text || response.statusText}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const filename = filenameFromContentDisposition(response.headers.get('content-disposition')) || filenameFromUrl(url) || 'file'
  const extension = extensionFromName(filename)
  const mimeType = cleanMimeType(response.headers.get('content-type')) || mimeFromExtension(extension)
  return { bytes, base64: bytesToBase64(bytes), mimeType, filename, extension }
}

export async function resolveFileInput(
  file: unknown,
  options: { defaultFilename?: string; defaultMimeType?: string } = {},
): Promise<ResolvedFileInput> {
  const defaultFilename = options.defaultFilename || 'file'
  const defaultMimeType = options.defaultMimeType || 'application/octet-stream'

  if (file instanceof Blob) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const blobName = (file as unknown as { name?: unknown }).name
    const filename = typeof blobName === 'string'
      ? blobName
      : defaultFilename
    return {
      bytes,
      base64: bytesToBase64(bytes),
      mimeType: cleanMimeType(file.type) || defaultMimeType,
      filename,
      extension: extensionFromName(filename),
    }
  }
  if (file instanceof ArrayBuffer) {
    const bytes = new Uint8Array(file)
    return { bytes, base64: bytesToBase64(bytes), mimeType: defaultMimeType, filename: defaultFilename, extension: extensionFromName(defaultFilename) }
  }
  if (ArrayBuffer.isView(file)) {
    const view = file as ArrayBufferView
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
    return { bytes, base64: bytesToBase64(bytes), mimeType: defaultMimeType, filename: defaultFilename, extension: extensionFromName(defaultFilename) }
  }
  if (typeof file === 'string') {
    const value = file.trim()
    const dataUrl = parseDataUrl(value)
    if (dataUrl) {
      const extension = extensionFromName(defaultFilename)
      return {
        bytes: dataUrl.bytes,
        base64: dataUrl.base64,
        mimeType: dataUrl.mimeType || mimeFromExtension(extension, defaultMimeType),
        filename: defaultFilename,
        extension,
      }
    }
    const url = maybeUrl(value)
    if (url) return fetchUrlFile(url)
    rejectLocalPathInput(value)
    const bytes = base64ToBytes(value)
    return { bytes, base64: bytesToBase64(bytes), mimeType: defaultMimeType, filename: defaultFilename, extension: extensionFromName(defaultFilename) }
  }

  if (isRecord(file)) {
    const explicitFilename = typeof file.filename === 'string' ? file.filename : undefined
    const filename = explicitFilename || defaultFilename
    const explicitExtension = typeof file.extension === 'string' ? file.extension.replace(/^\./, '') : undefined
    const extension = explicitExtension || extensionFromName(filename)
    const explicitMimeType = cleanMimeType(file.mimeType) || cleanMimeType(file.contentType)
    const mimeType = explicitMimeType || mimeFromExtension(extension, defaultMimeType)
    if (typeof file.base64 === 'string') {
      const dataUrl = parseDataUrl(file.base64)
      const bytes = dataUrl?.bytes ?? base64ToBytes(file.base64)
      return { bytes, base64: bytesToBase64(bytes), mimeType: dataUrl?.mimeType || mimeType, filename, extension }
    }
    if (file.data !== undefined) {
      const resolved = await resolveFileInput(file.data, { defaultFilename: filename, defaultMimeType: mimeType })
      return { ...resolved, filename, extension, mimeType }
    }
    if (file.content !== undefined) {
      const resolved = await resolveFileInput(file.content, { defaultFilename: filename, defaultMimeType: mimeType })
      return { ...resolved, filename, extension, mimeType }
    }
    if (typeof file.url === 'string') {
      const url = maybeUrl(file.url)
      if (!url) throw new Error('File URL must be an http or https URL.')
      const resolved = await fetchUrlFile(url)
      const urlExtension = explicitExtension || (explicitFilename ? extensionFromName(explicitFilename) : undefined)
      return {
        ...resolved,
        filename: explicitFilename || resolved.filename,
        extension: urlExtension || resolved.extension,
        mimeType: explicitMimeType || (urlExtension ? mimeFromExtension(urlExtension, resolved.mimeType) : resolved.mimeType),
      }
    }
  }

  throw new Error('File data is required.')
}

/**
 * Browser file inputs arrive as JSON with a base64 payload. ActivePieces actions
 * expect ApFile-like objects where `data` is a Buffer and `base64` is available.
 */
export function normalizeInlineFileInputs<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => normalizeInlineFileInputs(item)) as T
  }

  if (!isRecord(value)) return value

  const normalized: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    normalized[key] = normalizeInlineFileInputs(item)
  }

  if (looksLikeInlineFile(normalized)) {
    const base64 = stripDataUrlPrefix(normalized.base64 as string)
    normalized.base64 = base64
    normalized.data = base64ToBytes(base64)
  }

  return normalized as T
}
