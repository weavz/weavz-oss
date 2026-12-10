import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.qrserver.com/v1'

async function qrApiCall(path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`QR Server API error (${response.status}): ${error}`)
  }
  return response.json()
}

const generateQrCodeAction = createAction({
  name: 'generate_qr_code',
  displayName: 'Generate QR Code',
  description: 'Generate a QR code image URL for given data',
  requireAuth: false,
  props: {
    data: Property.ShortText({
      displayName: 'Data',
      description: 'The text or URL to encode in the QR code',
      required: true,
    }),
    size: Property.ShortText({
      displayName: 'Size',
      description: 'Width x height in pixels (e.g. "200x200")',
      required: false,
      defaultValue: '200x200',
    }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      description: 'Output image format',
      required: false,
      options: {
        options: [
          { label: 'PNG', value: 'png' },
          { label: 'SVG', value: 'svg' },
          { label: 'EPS', value: 'eps' },
        ],
      },
      defaultValue: 'png',
    }),
    color: Property.ShortText({
      displayName: 'Foreground Color',
      description: 'Foreground color in hex without # (e.g. "000000" for black)',
      required: false,
      defaultValue: '000000',
    }),
    bgcolor: Property.ShortText({
      displayName: 'Background Color',
      description: 'Background color in hex without # (e.g. "ffffff" for white)',
      required: false,
      defaultValue: 'ffffff',
    }),
    margin: Property.Number({
      displayName: 'Margin',
      description: 'Margin around the QR code (in pixels)',
      required: false,
      defaultValue: 10,
    }),
    errorCorrectionLevel: Property.StaticDropdown({
      displayName: 'Error Correction Level',
      description: 'QR code error correction level',
      required: false,
      options: {
        options: [
          { label: 'L (Low ~7%)', value: 'L' },
          { label: 'M (Medium ~15%)', value: 'M' },
          { label: 'Q (Quartile ~25%)', value: 'Q' },
          { label: 'H (High ~30%)', value: 'H' },
        ],
      },
      defaultValue: 'M',
    }),
  },
  async run(context) {
    const { data, size, format, color, bgcolor, margin, errorCorrectionLevel } = context.propsValue as unknown as {
      data: string
      size?: string
      format?: string
      color?: string
      bgcolor?: string
      margin?: number
      errorCorrectionLevel?: string
    }
    const params = new URLSearchParams()
    params.set('data', data)
    params.set('size', size ?? '200x200')
    params.set('format', format ?? 'png')
    params.set('color', color ?? '000000')
    params.set('bgcolor', bgcolor ?? 'ffffff')
    params.set('margin', String(margin ?? 10))
    params.set('ecc', errorCorrectionLevel ?? 'M')

    const url = `${BASE_URL}/create-qr-code/?${params.toString()}`
    return { url, params: Object.fromEntries(params.entries()) }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the QR Server',
  requireAuth: false,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as {
      method: string
      path: string
      body?: Record<string, unknown>
    }
    return qrApiCall(path, method, body ?? undefined)
  },
})

export const qrCode = createPiece({
  displayName: 'QR Code',
  description: 'Generate QR codes using the free QR Server API',
  logoUrl: 'https://weavz.io/integrations/qr-code.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [generateQrCodeAction, customApiCallAction],
  triggers: [],
})
