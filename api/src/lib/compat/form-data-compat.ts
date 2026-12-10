/**
 * CF Workers-compatible drop-in replacement for the Node.js `form-data` package.
 *
 * Key fix: getHeaders() returns { 'content-type': undefined } which removes
 * the explicit Content-Type header, letting the Request constructor auto-generate
 * the correct Content-Type with boundary when encoding the native FormData body.
 */

const NativeFormData = (globalThis as any).FormData as typeof FormData

class FormDataCompat extends NativeFormData {
  private _boundary: string
  private _parts: Array<{ name: string; value: Buffer; filename?: string; contentType?: string }> = []

  constructor() {
    super()
    this._boundary = '----FormDataCompat' + Math.random().toString(36).slice(2) + Date.now().toString(36)
  }

  append(name: string, value: unknown, options?: string | { filename?: string; contentType?: string }): void {
    let buf: Buffer
    let filename: string | undefined
    let contentType: string | undefined

    if (typeof options === 'string') {
      filename = options
    } else if (options && typeof options === 'object') {
      filename = options.filename
      contentType = options.contentType
    }

    if (Buffer.isBuffer(value)) {
      buf = value
    } else if (value instanceof Uint8Array) {
      buf = Buffer.from(value)
    } else if (typeof value === 'string') {
      buf = Buffer.from(value, 'utf-8')
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      buf = Buffer.from(String(value), 'utf-8')
    } else if (value && typeof value === 'object' && 'data' in (value as any) && 'filename' in (value as any)) {
      const fileObj = value as { data: Buffer; filename: string }
      buf = Buffer.isBuffer(fileObj.data) ? fileObj.data : Buffer.from(fileObj.data)
      filename = filename || fileObj.filename
    } else {
      buf = Buffer.from(String(value), 'utf-8')
    }

    this._parts.push({ name, value: buf, filename, contentType })

    if (filename) {
      const blob = new Blob([buf], { type: contentType || 'application/octet-stream' })
      super.append(name, blob, filename)
    } else {
      super.append(name, buf.toString('utf-8'))
    }
  }

  getBoundary(): string { return this._boundary }

  getHeaders(): Record<string, any> {
    return { 'content-type': undefined }
  }

  getBuffer(): Buffer {
    const chunks: Buffer[] = []
    const CRLF = Buffer.from('\r\n')
    const DASH = Buffer.from('--')
    const boundary = Buffer.from(this._boundary)

    for (const part of this._parts) {
      chunks.push(DASH, boundary, CRLF)
      let disposition = `Content-Disposition: form-data; name="${part.name}"`
      if (part.filename) disposition += `; filename="${part.filename}"`
      chunks.push(Buffer.from(disposition), CRLF)
      if (part.contentType || part.filename) {
        chunks.push(Buffer.from(`Content-Type: ${part.contentType || 'application/octet-stream'}`), CRLF)
      }
      chunks.push(CRLF, part.value, CRLF)
    }

    chunks.push(DASH, boundary, DASH, CRLF)
    return Buffer.concat(chunks)
  }

  pipe<T extends NodeJS.WritableStream>(dest: T): T {
    dest.write(this.getBuffer())
    dest.end()
    return dest
  }
  on(): this { return this }
  once(): this { return this }
  emit(): boolean { return false }
  resume(): this { return this }

  getLength(callback: (err: Error | null, length: number) => void): void {
    callback(null, this.getBuffer().length)
  }

  getLengthSync(): number { return this.getBuffer().length }
}

export default FormDataCompat
