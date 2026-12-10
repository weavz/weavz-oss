import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
// Buffer is available globally in Node.js, declared via @types/node
declare const Buffer: typeof import('buffer').Buffer

// ============================================================================
// Hash & Encode — Hashing, encoding, decoding, and UUID generation
// ============================================================================

// Helper: Convert ArrayBuffer to hex string
function bufferToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// Helper: Convert ArrayBuffer to base64
function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  // Use btoa in browsers, Buffer in Node.js
  if (typeof btoa !== 'undefined') {
    return btoa(binary)
  } else {
    return Buffer.from(bytes).toString('base64')
  }
}

const hashAction = createAction({
  name: 'hash',
  displayName: 'Hash',
  description: 'Generate a cryptographic hash of text using SHA-256 or SHA-1 with hex or base64 encoding.',
  requireAuth: false,
  props: {
    text: Property.LongText({
      displayName: 'Text',
      description: 'Text to hash',
      required: true,
    }),
    algorithm: Property.StaticDropdown({
      displayName: 'Algorithm',
      description: 'Hashing algorithm',
      required: true,
      options: {
        options: [
          { label: 'SHA-256', value: 'sha256' },
          { label: 'SHA-1', value: 'sha1' },
        ],
      },
      defaultValue: 'sha256',
    }),
    encoding: Property.StaticDropdown({
      displayName: 'Encoding',
      description: 'Output encoding',
      required: true,
      options: {
        options: [
          { label: 'Hex', value: 'hex' },
          { label: 'Base64', value: 'base64' },
        ],
      },
      defaultValue: 'hex',
    }),
  },
  async run(context) {
    const text = context.propsValue.text as string
    const algorithm = context.propsValue.algorithm as string
    const encoding = context.propsValue.encoding as string

    const encoder = new TextEncoder()
    const data = encoder.encode(text)

    // Map algorithm names to Web Crypto API names
    const algoMap: Record<string, string> = {
      sha256: 'SHA-256',
      sha1: 'SHA-1',
    }

    const algoName = algoMap[algorithm]
    if (!algoName) {
      return { success: false, error: `Unknown algorithm: ${algorithm}` }
    }

    try {
      const hashBuffer = await crypto.subtle.digest(algoName, data)

      let hash: string
      if (encoding === 'hex') {
        hash = bufferToHex(hashBuffer)
      } else if (encoding === 'base64') {
        hash = bufferToBase64(hashBuffer)
      } else {
        return { success: false, error: `Unknown encoding: ${encoding}` }
      }

      return { success: true, hash, algorithm, encoding }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      return { success: false, error: message }
    }
  },
})

const encodeAction = createAction({
  name: 'encode',
  displayName: 'Encode',
  description: 'Encode text to base64, URL-safe base64, or hex.',
  requireAuth: false,
  props: {
    text: Property.LongText({
      displayName: 'Text',
      description: 'Text to encode',
      required: true,
    }),
    encoding: Property.StaticDropdown({
      displayName: 'Encoding',
      description: 'Output encoding',
      required: true,
      options: {
        options: [
          { label: 'Base64', value: 'base64' },
          { label: 'URL-safe Base64', value: 'url' },
          { label: 'Hex', value: 'hex' },
        ],
      },
      defaultValue: 'base64',
    }),
  },
  async run(context) {
    const text = context.propsValue.text as string
    const encoding = context.propsValue.encoding as string

    const encoder = new TextEncoder()
    const data = encoder.encode(text)

    let encoded: string

    if (encoding === 'base64') {
      encoded = bufferToBase64(data.buffer as ArrayBuffer)
    } else if (encoding === 'url') {
      const base64 = bufferToBase64(data.buffer as ArrayBuffer)
      encoded = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    } else if (encoding === 'hex') {
      encoded = bufferToHex(data.buffer as ArrayBuffer)
    } else {
      return { success: false, error: `Unknown encoding: ${encoding}` }
    }

    return { success: true, encoded, encoding }
  },
})

const decodeAction = createAction({
  name: 'decode',
  displayName: 'Decode',
  description: 'Decode base64, URL-safe base64, or hex to text.',
  requireAuth: false,
  props: {
    encoded: Property.ShortText({
      displayName: 'Encoded Text',
      description: 'Encoded text to decode',
      required: true,
    }),
    encoding: Property.StaticDropdown({
      displayName: 'Encoding',
      description: 'Input encoding',
      required: true,
      options: {
        options: [
          { label: 'Base64', value: 'base64' },
          { label: 'URL-safe Base64', value: 'url' },
          { label: 'Hex', value: 'hex' },
        ],
      },
      defaultValue: 'base64',
    }),
  },
  async run(context) {
    const encoded = context.propsValue.encoded as string
    const encoding = context.propsValue.encoding as string

    try {
      let bytes: Uint8Array

      if (encoding === 'base64') {
        // Use atob in browsers, Buffer in Node.js
        let binary: string
        if (typeof atob !== 'undefined') {
          binary = atob(encoded)
        } else {
          binary = Buffer.from(encoded, 'base64').toString('binary')
        }
        bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i)
        }
      } else if (encoding === 'url') {
        // Convert URL-safe base64 to standard base64
        let base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
        // Add padding if needed
        while (base64.length % 4) {
          base64 += '='
        }
        let binary: string
        if (typeof atob !== 'undefined') {
          binary = atob(base64)
        } else {
          binary = Buffer.from(base64, 'base64').toString('binary')
        }
        bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i)
        }
      } else if (encoding === 'hex') {
        if (encoded.length % 2 !== 0) {
          return { success: false, error: 'Invalid hex string (odd length)' }
        }
        bytes = new Uint8Array(encoded.length / 2)
        for (let i = 0; i < encoded.length; i += 2) {
          bytes[i / 2] = parseInt(encoded.slice(i, i + 2), 16)
        }
      } else {
        return { success: false, error: `Unknown encoding: ${encoding}` }
      }

      const decoder = new TextDecoder()
      const decoded = decoder.decode(bytes)

      return { success: true, decoded, encoding }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      return { success: false, error: message }
    }
  },
})

const generateUuidAction = createAction({
  name: 'generate_uuid',
  displayName: 'Generate UUID',
  description: 'Generate one or more UUID v4 (random) values.',
  requireAuth: false,
  props: {
    count: Property.Number({
      displayName: 'Count',
      description: 'Number of UUIDs to generate (1-100, default: 1)',
      required: false,
      defaultValue: 1,
    }),
  },
  async run(context) {
    const count = (context.propsValue.count as number) || 1

    if (count < 1 || count > 100) {
      return { success: false, error: 'Count must be between 1 and 100' }
    }

    const uuids: string[] = []
    for (let i = 0; i < count; i++) {
      uuids.push(crypto.randomUUID())
    }

    if (count === 1) {
      return { success: true, uuid: uuids[0] }
    } else {
      return { success: true, uuids, count }
    }
  },
})

export const hashEncode = createPiece({
  displayName: 'Hash & Encode',
  description: 'Cryptographic hashing (SHA-256, SHA-1), encoding/decoding (base64, URL-safe, hex), and UUID generation.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/lock.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [hashAction, encodeAction, decodeAction, generateUuidAction],
  triggers: [],
})
