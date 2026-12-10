import { describe, expect, it } from 'vitest'
import {
  browserFileToValue,
  formatFileSize,
  getFileExtension,
} from '../../../dashboard/src/lib/file-values'

describe('dashboard file values', () => {
  it('builds the JSON file shape expected by ActivePieces file inputs', async () => {
    const file = new File(['hello'], 'sample.PNG', { type: 'image/png' })

    const value = await browserFileToValue(file)

    expect(value).toMatchObject({
      filename: 'sample.PNG',
      extension: 'png',
      base64: 'aGVsbG8=',
      size: 5,
      mimeType: 'image/png',
    })
  })

  it('extracts extensions and formats sizes for the file field UI', () => {
    expect(getFileExtension('/tmp/report.final.pdf')).toBe('pdf')
    expect(getFileExtension('README')).toBe('')
    expect(formatFileSize(1536)).toBe('1.5 KB')
  })
})
