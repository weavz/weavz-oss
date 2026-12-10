import { afterEach, describe, expect, it, vi } from 'vitest'
import { Buffer } from 'node:buffer'
import { normalizeInlineFileInputs, resolveFileInput } from '@weavz/core/integrations'

const originalFetch = globalThis.fetch

afterEach(() => {
  vi.restoreAllMocks()
  globalThis.fetch = originalFetch
})

describe('normalizeInlineFileInputs', () => {
  it('converts browser base64 file values to ActivePieces-style file data', () => {
    const input = {
      image: {
        filename: 'sample.png',
        extension: 'png',
        base64: Buffer.from('hello').toString('base64'),
        size: 5,
        mimeType: 'image/png',
      },
    }

    const normalized = normalizeInlineFileInputs(input)

    const image = normalized.image as typeof normalized.image & { data: Buffer }
    expect(Buffer.isBuffer(image.data)).toBe(true)
    expect(image.data.toString('utf8')).toBe('hello')
    expect(normalized.image.base64).toBe(Buffer.from('hello').toString('base64'))
  })

  it('normalizes nested arrays and strips data URL prefixes', () => {
    const normalized = normalizeInlineFileInputs({
      attachments: [
        {
          filename: 'notes.txt',
          extension: 'txt',
          base64: `data:text/plain;base64,${Buffer.from('notes').toString('base64')}`,
        },
      ],
    })

    const file = normalized.attachments[0] as { base64: string; data: Buffer }
    expect(file.base64).toBe(Buffer.from('notes').toString('base64'))
    expect((file.data as Buffer).toString('utf8')).toBe('notes')
  })
})

describe('resolveFileInput', () => {
  it('resolves data URLs into bytes and metadata', async () => {
    const resolved = await resolveFileInput(`data:text/plain;base64,${Buffer.from('hello').toString('base64')}`, {
      defaultFilename: 'notes.txt',
    })

    expect(Buffer.from(resolved.bytes).toString('utf8')).toBe('hello')
    expect(resolved.base64).toBe(Buffer.from('hello').toString('base64'))
    expect(resolved.mimeType).toBe('text/plain')
    expect(resolved.filename).toBe('notes.txt')
    expect(resolved.extension).toBe('txt')
  })

  it('resolves signed file URLs using response metadata', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://files.weavz.test/download?token=abc')
      return new Response(Buffer.from('url-file'), {
        status: 200,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'content-disposition': 'attachment; filename="report.txt"',
        },
      })
    }) as typeof fetch

    const resolved = await resolveFileInput('https://files.weavz.test/download?token=abc')

    expect(Buffer.from(resolved.bytes).toString('utf8')).toBe('url-file')
    expect(resolved.base64).toBe(Buffer.from('url-file').toString('base64'))
    expect(resolved.mimeType).toBe('text/plain')
    expect(resolved.filename).toBe('report.txt')
    expect(resolved.extension).toBe('txt')
  })

  it('resolves raw base64 strings into bytes', async () => {
    const resolved = await resolveFileInput(Buffer.from('raw-file').toString('base64'), {
      defaultFilename: 'raw.txt',
      defaultMimeType: 'text/plain',
    })

    expect(Buffer.from(resolved.bytes).toString('utf8')).toBe('raw-file')
    expect(resolved.base64).toBe(Buffer.from('raw-file').toString('base64'))
    expect(resolved.mimeType).toBe('text/plain')
    expect(resolved.filename).toBe('raw.txt')
  })

  it('rejects local filesystem paths instead of decoding them as base64', async () => {
    await expect(resolveFileInput('/Users/example-user/Documents/sample.pdf', {
      defaultFilename: 'sample.pdf',
      defaultMimeType: 'application/pdf',
    })).rejects.toThrow('Local filesystem paths are not supported')
  })

  it('rejects relative file paths with extensions instead of decoding them as base64', async () => {
    await expect(resolveFileInput('documents/Example File With Spaces.pdf', {
      defaultFilename: 'sample.pdf',
      defaultMimeType: 'application/pdf',
    })).rejects.toThrow('Local filesystem paths are not supported')
  })

  it('rejects multi-segment relative file paths without extensions', async () => {
    await expect(resolveFileInput('output/pdf/deck', {
      defaultFilename: 'deck',
      defaultMimeType: 'application/pdf',
    })).rejects.toThrow('Local filesystem paths are not supported')
  })

  it('rejects invalid raw base64 file strings', async () => {
    await expect(resolveFileInput('not a base64 payload', {
      defaultFilename: 'notes.txt',
      defaultMimeType: 'text/plain',
    })).rejects.toThrow('valid base64')
  })
})
