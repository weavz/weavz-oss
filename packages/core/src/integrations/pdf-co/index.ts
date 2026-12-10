import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.pdf.co'
const BASE_ORIGIN = new URL(BASE_URL).origin
const ALLOWED_CUSTOM_PREFIXES = [
  '/v1/account/',
  '/v1/ai-invoice-parser',
  '/v1/barcode/',
  '/v1/email/',
  '/v1/file/',
  '/v1/job/',
  '/v1/pdf/',
  '/v1/templates/html',
  '/v1/xls/',
  '/v2/pdf/compress',
]

type JsonObject = Record<string, unknown>
type PollingStore = {
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<unknown>
  delete(key: string): Promise<unknown>
}

type RequestOptions = {
  query?: JsonObject
  body?: unknown
  rawBody?: BodyInit
  headers?: Record<string, string>
}

type SourceUrlActionConfig = {
  name: string
  displayName: string
  description: string
  path: string
  required?: Partial<Record<'pages' | 'password' | 'outputFormat', boolean>>
  extraProps?: Record<string, ReturnType<typeof Property.ShortText>>
  extraBodyKeys?: string[]
  baseBody?: JsonObject
}

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (!hasValue(value)) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
    result[key] = value
  }
  return result
}

function parseJson(value: unknown, label: string): unknown {
  if (!hasValue(value)) return undefined
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

function jsonObject(value: unknown, label: string): JsonObject {
  const parsed = parseJson(value, label)
  if (parsed === undefined) return {}
  if (!isObject(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function appendQuery(path: string, query?: JsonObject): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(clean(query ?? {}))) {
    if (Array.isArray(value)) value.forEach(item => params.append(key, String(item)))
    else params.set(key, String(value))
  }
  const suffix = params.toString()
  return suffix ? `${path}${path.includes('?') ? '&' : '?'}${suffix}` : path
}

function normalizePath(path: string): string {
  const text = String(path || '').trim()
  if (!text) throw new Error('PDF.co path is required.')
  if (/^https?:\/\//i.test(text) || text.startsWith('//')) throw new Error('PDF.co path must be relative.')
  const normalized = text.startsWith('/') ? text : `/${text}`
  if (/%(?:2e|2f|5c)/i.test(normalized)) throw new Error('PDF.co path must not contain encoded dot, slash, or backslash characters.')
  return normalized
}

function encodeSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text || text === '.' || text === '..' || /[/?#\\\0]/.test(text)) throw new Error(`${label} must be a single path segment.`)
  return encodeURIComponent(text)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function readResponse(response: Response): Promise<unknown> {
  if (response.status === 204) return { success: true, status: response.status }
  const contentType = response.headers.get('content-type') || ''
  if (contentType && !contentType.includes('json') && !contentType.startsWith('text/') && !contentType.includes('xml') && !contentType.includes('html')) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    return {
      success: response.ok,
      status: response.status,
      contentType,
      base64: bytesToBase64(bytes),
    }
  }
  const text = await response.text()
  if (!text) return { success: response.ok, status: response.status }
  if (contentType.includes('json') || /^[\[{]/.test(text.trim())) {
    try {
      return JSON.parse(text)
    } catch {
      // Fall through to text response.
    }
  }
  return { body: text, status: response.status, contentType }
}

function errorText(payload: unknown): string {
  if (isObject(payload)) {
    if (typeof payload.message === 'string') return payload.message
    if (typeof payload.Message === 'string') return payload.Message
    if (typeof payload.error === 'string') return payload.error
    if (typeof payload.body === 'string') return payload.body
  }
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

async function pdfCoRequest(auth: unknown, path: string, method = 'GET', options: RequestOptions = {}) {
  const normalizedPath = normalizePath(path)
  const url = new URL(`${BASE_URL}${appendQuery(normalizedPath, options.query)}`)
  if (url.origin !== BASE_ORIGIN) throw new Error('PDF.co path escaped the configured host.')
  const hasBody = options.rawBody !== undefined || (options.body !== undefined && !['GET', 'HEAD'].includes(method))
  const response = await fetch(url.toString(), {
    method,
    headers: {
      'x-api-key': secretTextValue(auth, 'PDF.co API key'),
      Accept: 'application/json',
      ...(options.rawBody === undefined && options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
    ...(hasBody ? { body: options.rawBody ?? JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) throw new Error(`PDF.co API error (${response.status}): ${errorText(payload)}`)
  if (isObject(payload) && payload.error === true) throw new Error(`PDF.co API error: ${errorText(payload)}`)
  return payload
}

function webhookBody(context: { payload: unknown }): unknown {
  const payload = context.payload
  if (isObject(payload) && 'body' in payload) return payload.body
  return payload
}

const sourceUrlProp = Property.LongText({ displayName: 'Source File URL', required: true })
const outputNameProp = Property.ShortText({ displayName: 'Output File Name', required: false })
const passwordProp = Property.ShortText({ displayName: 'PDF Password', required: false })
const httpUsernameProp = Property.ShortText({ displayName: 'Source HTTP Username', required: false })
const httpPasswordProp = Property.ShortText({ displayName: 'Source HTTP Password', required: false })
const callbackProp = Property.LongText({ displayName: 'Callback URL', description: 'PDF.co calls this URL when async=true. Use the PDF.co callback trigger URL when you want Weavz to receive completion payloads.', required: false })
const asyncProp = Property.Checkbox({ displayName: 'Async', required: false, defaultValue: false })
const inlineProp = Property.Checkbox({ displayName: 'Inline Result', required: false })
const expirationProp = Property.Number({ displayName: 'Output Link Expiration Minutes', required: false })
const profilesProp = Property.Json({ displayName: 'Profiles JSON', required: false })
const bodyProp = Property.Json({ displayName: 'Additional Parameters JSON', required: false })
const queryProp = Property.Json({ displayName: 'Query Parameters JSON', required: false })
const outputFormatProp = Property.StaticDropdown({
  displayName: 'Output Format',
  required: false,
  options: {
    options: [
      { label: 'JSON', value: 'JSON' },
      { label: 'CSV', value: 'CSV' },
      { label: 'XML', value: 'XML' },
      { label: 'Text', value: 'TEXT' },
    ],
  },
})

function commonProcessingBody(props: JsonObject): JsonObject {
  return clean({
    pages: props.pages,
    password: props.password,
    httpusername: props.httpusername,
    httppassword: props.httppassword,
    async: props.async,
    callback: props.callback,
    inline: props.inline,
    name: props.name,
    expiration: props.expiration,
    profiles: jsonObject(props.profiles, 'Profiles JSON'),
  })
}

function mergedBody(base: JsonObject, extra: unknown): JsonObject {
  return clean({
    ...jsonObject(extra, 'Additional Parameters JSON'),
    ...base,
  })
}

function sourceBody(props: JsonObject, base: JsonObject = {}): JsonObject {
  return mergedBody({
    url: props.url,
    ...base,
    ...commonProcessingBody(props),
  }, props.body)
}

function pickBodyKeys(props: JsonObject, keys: string[] | undefined): JsonObject {
  const result: JsonObject = {}
  for (const key of keys ?? []) result[key] = props[key]
  return clean(result)
}

function createSourceUrlAction(config: SourceUrlActionConfig) {
  return createAction({
    name: config.name,
    displayName: config.displayName,
    description: config.description,
    requireAuth: true,
    props: {
      url: sourceUrlProp,
      pages: Property.ShortText({ displayName: 'Pages', required: Boolean(config.required?.pages) }),
      password: Property.ShortText({ displayName: 'PDF Password', required: Boolean(config.required?.password) }),
      httpusername: httpUsernameProp,
      httppassword: httpPasswordProp,
      outputFormat: Property.ShortText({ displayName: 'Output Format', required: Boolean(config.required?.outputFormat) }),
      async: asyncProp,
      callback: callbackProp,
      inline: inlineProp,
      name: outputNameProp,
      expiration: expirationProp,
      profiles: profilesProp,
      body: bodyProp,
      ...(config.extraProps ?? {}),
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      return pdfCoRequest(context.auth, config.path, 'POST', {
        body: sourceBody(props, clean({ outputFormat: props.outputFormat, ...pickBodyKeys(props, config.extraBodyKeys), ...(config.baseBody ?? {}) })),
      })
    },
  })
}

const htmlToPdfAction = createAction({
  name: 'html_to_pdf',
  displayName: 'HTML to PDF',
  description: 'Convert HTML content or a web page URL to PDF.',
  requireAuth: true,
  props: {
    html: Property.LongText({ displayName: 'HTML Content', description: 'Use this or URL, not both.', required: false }),
    url: Property.LongText({ displayName: 'URL', description: 'Web page URL to render. Use this or HTML, not both.', required: false }),
    templateId: Property.Number({ displayName: 'HTML Template ID', required: false }),
    templateData: Property.LongText({ displayName: 'Template Data', description: 'JSON or CSV string for PDF.co HTML template rendering.', required: false }),
    name: outputNameProp,
    margins: Property.ShortText({ displayName: 'Margins', required: false }),
    paperSize: Property.StaticDropdown({
      displayName: 'Paper Size',
      required: false,
      options: { options: [{ label: 'Letter', value: 'Letter' }, { label: 'A4', value: 'A4' }, { label: 'A3', value: 'A3' }, { label: 'Legal', value: 'Legal' }] },
    }),
    orientation: Property.StaticDropdown({
      displayName: 'Orientation',
      required: false,
      options: { options: [{ label: 'Portrait', value: 'Portrait' }, { label: 'Landscape', value: 'Landscape' }] },
    }),
    header: Property.LongText({ displayName: 'Header HTML', required: false }),
    footer: Property.LongText({ displayName: 'Footer HTML', required: false }),
    async: asyncProp,
    callback: callbackProp,
    inline: inlineProp,
    expiration: expirationProp,
    profiles: profilesProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/pdf/convert/from/html', 'POST', {
      body: mergedBody(clean({
        html: props.html,
        url: props.url,
        templateId: props.templateId,
        templateData: props.templateData,
        name: props.name,
        margins: props.margins,
        paperSize: props.paperSize,
        orientation: props.orientation,
        header: props.header,
        footer: props.footer,
        ...commonProcessingBody(props),
      }), props.body),
    })
  },
})

const urlToPdfAction = createSourceUrlAction({
  name: 'url_to_pdf',
  displayName: 'URL to PDF',
  description: 'Render a web page URL into a PDF document.',
  path: '/v1/pdf/convert/from/url',
})

const docToPdfAction = createSourceUrlAction({
  name: 'document_to_pdf',
  displayName: 'Document to PDF',
  description: 'Convert DOC, DOCX, RTF, TXT, XPS, PPT, or PPTX files to PDF.',
  path: '/v1/pdf/convert/from/doc',
})

const csvToPdfAction = createSourceUrlAction({
  name: 'csv_to_pdf',
  displayName: 'CSV to PDF',
  description: 'Convert a CSV file to PDF.',
  path: '/v1/pdf/convert/from/csv',
})

const imageToPdfAction = createSourceUrlAction({
  name: 'image_to_pdf',
  displayName: 'Image to PDF',
  description: 'Convert JPG, PNG, or TIFF images into a PDF document.',
  path: '/v1/pdf/convert/from/image',
})

const emailToPdfAction = createSourceUrlAction({
  name: 'email_to_pdf',
  displayName: 'Email to PDF',
  description: 'Convert EML or MSG email files to PDF and optionally include attachments.',
  path: '/v1/pdf/convert/from/email',
})

const mergePdfsAction = createAction({
  name: 'merge_pdfs',
  displayName: 'Merge PDFs',
  description: 'Merge multiple PDF file URLs into a single PDF.',
  requireAuth: true,
  props: {
    urls: Property.Array({ displayName: 'PDF URLs', description: 'PDF.co expects URLs in merge order.', required: true }),
    name: outputNameProp,
    async: asyncProp,
    callback: callbackProp,
    inline: inlineProp,
    expiration: expirationProp,
    profiles: profilesProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const urls = Array.isArray(props.urls) ? props.urls.map(String) : []
    return pdfCoRequest(context.auth, '/v1/pdf/merge', 'POST', {
      body: mergedBody(clean({
        url: urls.join(','),
        ...commonProcessingBody(props),
      }), props.body),
    })
  },
})

const mergeVariousDocumentsAction = createAction({
  name: 'merge_various_documents',
  displayName: 'Merge Various Documents',
  description: 'Merge PDFs, Office files, images, emails, or ZIP inputs into a single PDF.',
  requireAuth: true,
  props: {
    urls: Property.Array({ displayName: 'File URLs', required: true }),
    name: outputNameProp,
    async: asyncProp,
    callback: callbackProp,
    inline: inlineProp,
    expiration: expirationProp,
    profiles: profilesProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const urls = Array.isArray(props.urls) ? props.urls.map(String) : []
    return pdfCoRequest(context.auth, '/v1/pdf/merge2', 'POST', {
      body: mergedBody(clean({
        url: urls.join(','),
        ...commonProcessingBody(props),
      }), props.body),
    })
  },
})

const extractTextAction = createSourceUrlAction({
  name: 'extract_text',
  displayName: 'Extract Text',
  description: 'Extract text from PDF documents with OCR/layout processing.',
  path: '/v1/pdf/convert/to/text',
})

const pdfToTextSimpleAction = createSourceUrlAction({
  name: 'pdf_to_text_simple',
  displayName: 'PDF to Text Simple',
  description: 'Extract plain text from a PDF with the fast non-OCR text endpoint.',
  path: '/v1/pdf/convert/to/text-simple',
})

const pdfToCsvAction = createSourceUrlAction({ name: 'pdf_to_csv', displayName: 'PDF to CSV', description: 'Convert PDF or scanned tables to CSV.', path: '/v1/pdf/convert/to/csv' })
const pdfToXlsAction = createSourceUrlAction({ name: 'pdf_to_xls', displayName: 'PDF to XLS', description: 'Convert PDF to XLS spreadsheet format.', path: '/v1/pdf/convert/to/xls' })
const pdfToXlsxAction = createSourceUrlAction({ name: 'pdf_to_xlsx', displayName: 'PDF to XLSX', description: 'Convert PDF to XLSX spreadsheet format.', path: '/v1/pdf/convert/to/xlsx' })
const pdfToJsonAction = createSourceUrlAction({ name: 'pdf_to_json', displayName: 'PDF to JSON', description: 'Convert PDF to structured JSON with metadata.', path: '/v1/pdf/convert/to/json-meta' })
const pdfToJsonAiAction = createSourceUrlAction({ name: 'pdf_to_json_ai', displayName: 'PDF to JSON with AI', description: 'Convert PDF and scanned images to JSON using PDF.co AI extraction.', path: '/v1/pdf/convert/to/json2' })
const pdfToXmlAction = createSourceUrlAction({ name: 'pdf_to_xml', displayName: 'PDF to XML', description: 'Convert PDF to XML with text, tables, fonts, images, and positions.', path: '/v1/pdf/convert/to/xml' })
const pdfToHtmlAction = createSourceUrlAction({ name: 'pdf_to_html', displayName: 'PDF to HTML', description: 'Convert PDF to HTML with formatting preserved.', path: '/v1/pdf/convert/to/html' })
const pdfToJpgAction = createSourceUrlAction({ name: 'pdf_to_jpg', displayName: 'PDF to JPG', description: 'Convert PDF pages to JPG images.', path: '/v1/pdf/convert/to/jpg' })
const pdfToPngAction = createSourceUrlAction({ name: 'pdf_to_png', displayName: 'PDF to PNG', description: 'Convert PDF pages to PNG images.', path: '/v1/pdf/convert/to/png' })
const pdfToTiffAction = createSourceUrlAction({ name: 'pdf_to_tiff', displayName: 'PDF to TIFF', description: 'Convert PDF pages to TIFF images.', path: '/v1/pdf/convert/to/tiff' })
const pdfToWebpAction = createSourceUrlAction({ name: 'pdf_to_webp', displayName: 'PDF to WEBP', description: 'Convert PDF pages to WEBP images.', path: '/v1/pdf/convert/to/webp' })

const excelToPdfAction = createSourceUrlAction({ name: 'excel_to_pdf', displayName: 'Excel to PDF', description: 'Convert XLS, XLSX, or CSV files to PDF.', path: '/v1/xls/convert/to/pdf' })
const excelToCsvAction = createSourceUrlAction({ name: 'excel_to_csv', displayName: 'Excel to CSV', description: 'Convert XLS or XLSX files to CSV.', path: '/v1/xls/convert/to/csv' })
const excelToHtmlAction = createSourceUrlAction({ name: 'excel_to_html', displayName: 'Excel to HTML', description: 'Convert XLS, XLSX, or CSV files to HTML.', path: '/v1/xls/convert/to/html' })
const excelToJsonAction = createSourceUrlAction({ name: 'excel_to_json', displayName: 'Excel to JSON', description: 'Convert XLS, XLSX, or CSV files to JSON.', path: '/v1/xls/convert/to/json' })
const excelToTextAction = createSourceUrlAction({ name: 'excel_to_text', displayName: 'Excel to Text', description: 'Convert XLS, XLSX, or CSV files to text.', path: '/v1/xls/convert/to/txt' })
const excelToXmlAction = createSourceUrlAction({ name: 'excel_to_xml', displayName: 'Excel to XML', description: 'Convert XLS, XLSX, or CSV files to XML.', path: '/v1/xls/convert/to/xml' })

const getPdfInfoAction = createSourceUrlAction({ name: 'get_pdf_info', displayName: 'Get PDF Info', description: 'Read PDF document metadata, security permissions, and page information.', path: '/v1/pdf/info' })
const getPdfFormFieldsAction = createSourceUrlAction({ name: 'get_pdf_form_fields', displayName: 'Get PDF Form Fields', description: 'List fillable form fields inside a PDF.', path: '/v1/pdf/info/fields' })
const extractPdfAttachmentsAction = createSourceUrlAction({ name: 'extract_pdf_attachments', displayName: 'Extract PDF Attachments', description: 'Extract embedded attachments from a PDF file.', path: '/v1/pdf/attachments/extract' })
const splitPdfAction = createSourceUrlAction({ name: 'split_pdf', displayName: 'Split PDF', description: 'Split a PDF into multiple files by page numbers or ranges.', path: '/v1/pdf/split', required: { pages: true } })
const splitPdfByTextOrBarcodeAction = createSourceUrlAction({ name: 'split_pdf_by_text_or_barcode', displayName: 'Split PDF by Text or Barcode', description: 'Split a PDF at pages matching text search or barcode patterns.', path: '/v1/pdf/split2' })
const compressPdfAction = createSourceUrlAction({ name: 'compress_pdf', displayName: 'Compress PDF', description: 'Compress a PDF to reduce file size.', path: '/v2/pdf/compress' })
const makePdfSearchableAction = createSourceUrlAction({ name: 'make_pdf_searchable', displayName: 'Make PDF Searchable', description: 'Run OCR and add an invisible searchable text layer to a scanned PDF.', path: '/v1/pdf/makesearchable' })
const makePdfUnsearchableAction = createSourceUrlAction({ name: 'make_pdf_unsearchable', displayName: 'Make PDF Unsearchable', description: 'Rasterize a PDF into a flat image-only version.', path: '/v1/pdf/makeunsearchable' })
const rotatePdfPagesAction = createSourceUrlAction({ name: 'rotate_pdf_pages', displayName: 'Rotate PDF Pages', description: 'Rotate selected pages in a PDF.', path: '/v1/pdf/edit/rotate' })
const autoRotatePdfPagesAction = createSourceUrlAction({ name: 'auto_rotate_pdf_pages', displayName: 'Auto-rotate PDF Pages', description: 'Detect and fix page rotation in scanned PDFs using OCR.', path: '/v1/pdf/edit/rotate/auto' })
const deletePdfPagesAction = createSourceUrlAction({ name: 'delete_pdf_pages', displayName: 'Delete PDF Pages', description: 'Delete selected pages from a PDF.', path: '/v1/pdf/edit/delete-pages', required: { pages: true } })
const addPasswordToPdfAction = createSourceUrlAction({ name: 'add_password_to_pdf', displayName: 'Add Password to PDF', description: 'Add password protection and security restrictions to a PDF.', path: '/v1/pdf/security/add' })
const removePasswordFromPdfAction = createSourceUrlAction({ name: 'remove_password_from_pdf', displayName: 'Remove Password from PDF', description: 'Remove password protection or security restrictions from a PDF.', path: '/v1/pdf/security/remove', required: { password: true } })
const addToPdfAction = createSourceUrlAction({ name: 'add_to_pdf', displayName: 'Add Text Images or Fields to PDF', description: 'Add text, images, forms, links, or external PDF elements to a PDF. Provide PDF.co edit arrays in Additional Parameters JSON.', path: '/v1/pdf/edit/add' })
const findTextAction = createSourceUrlAction({ name: 'find_text', displayName: 'Find Text', description: 'Find text or regular expressions in a PDF and return coordinates.', path: '/v1/pdf/find' })
const findTableAiAction = createSourceUrlAction({ name: 'find_table_ai', displayName: 'Find Table with AI', description: 'Detect tables in PDFs and scanned documents using AI.', path: '/v1/pdf/find/table' })
const deleteTextAction = createSourceUrlAction({ name: 'delete_text', displayName: 'Delete Text', description: 'Search for text and remove it from a PDF.', path: '/v1/pdf/edit/delete-text' })
const replaceTextAction = createSourceUrlAction({ name: 'replace_text', displayName: 'Replace Text', description: 'Search for text in a PDF and replace it with new text.', path: '/v1/pdf/edit/replace-text' })
const replaceTextWithImageAction = createSourceUrlAction({ name: 'replace_text_with_image', displayName: 'Replace Text with Image', description: 'Search for text in a PDF and replace it with an image.', path: '/v1/pdf/edit/replace-text-with-image' })

const aiInvoiceParserAction = createAction({
  name: 'ai_invoice_parser',
  displayName: 'AI Invoice Parser',
  description: 'Extract structured JSON data from invoices using PDF.co AI parsing.',
  requireAuth: true,
  props: {
    url: sourceUrlProp,
    customField: Property.ShortText({ displayName: 'Custom Fields CSV', required: false }),
    lineItemStructure: Property.Json({ displayName: 'Line Item Structure JSON', required: false }),
    async: asyncProp,
    callback: callbackProp,
    inline: inlineProp,
    expiration: expirationProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/ai-invoice-parser', 'POST', {
      body: mergedBody(clean({
        url: props.url,
        customField: props.customField,
        lineItemStructure: jsonObject(props.lineItemStructure, 'Line Item Structure JSON'),
        async: props.async,
        callback: props.callback,
        inline: props.inline,
        expiration: props.expiration,
      }), props.body),
    })
  },
})

const documentClassifierAction = createSourceUrlAction({
  name: 'document_classifier',
  displayName: 'Document Classifier',
  description: 'Classify incoming PDFs or images using keyword rules or built-in AI.',
  path: '/v1/pdf/classifier',
})

const parseDocumentAction = createAction({
  name: 'parse_document',
  displayName: 'Parse Document',
  description: 'Extract fields, tables, values, and barcodes using PDF.co Document Parser templates.',
  requireAuth: true,
  props: {
    url: sourceUrlProp,
    templateId: Property.Number({ displayName: 'Template ID', required: false }),
    template: Property.LongText({ displayName: 'Template JSON or Text', required: false }),
    outputFormat: outputFormatProp,
    password: passwordProp,
    async: asyncProp,
    callback: callbackProp,
    inline: inlineProp,
    expiration: expirationProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/pdf/documentparser', 'POST', {
      body: mergedBody(clean({
        url: props.url,
        templateId: props.templateId,
        template: props.template,
        outputFormat: props.outputFormat,
        password: props.password,
        async: props.async,
        callback: props.callback,
        inline: props.inline,
        expiration: props.expiration,
      }), props.body),
    })
  },
})

const listDocumentParserTemplatesAction = createAction({
  name: 'list_document_parser_templates',
  displayName: 'List Document Parser Templates',
  description: 'List PDF.co Document Parser templates available to the account.',
  requireAuth: true,
  props: { query: queryProp },
  async run(context) {
    return pdfCoRequest(context.auth, '/v1/pdf/documentparser/templates', 'GET', { query: jsonObject((context.propsValue as JsonObject).query, 'Query Parameters JSON') })
  },
})

const getDocumentParserTemplateAction = createAction({
  name: 'get_document_parser_template',
  displayName: 'Get Document Parser Template',
  description: 'Retrieve a PDF.co Document Parser template by ID.',
  requireAuth: true,
  props: { templateId: Property.ShortText({ displayName: 'Template ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, `/v1/pdf/documentparser/templates/${encodeSegment(props.templateId, 'Template ID')}`)
  },
})

const listHtmlTemplatesAction = createAction({
  name: 'list_html_templates',
  displayName: 'List HTML Templates',
  description: 'List HTML templates available for HTML-to-PDF rendering.',
  requireAuth: true,
  props: { query: queryProp },
  async run(context) {
    return pdfCoRequest(context.auth, '/v1/templates/html', 'GET', { query: jsonObject((context.propsValue as JsonObject).query, 'Query Parameters JSON') })
  },
})

const getHtmlTemplateAction = createAction({
  name: 'get_html_template',
  displayName: 'Get HTML Template',
  description: 'Retrieve a PDF.co HTML template by ID.',
  requireAuth: true,
  props: { templateId: Property.ShortText({ displayName: 'Template ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, `/v1/templates/html/${encodeSegment(props.templateId, 'Template ID')}`)
  },
})

const barcodeGenerateAction = createAction({
  name: 'barcode_generate',
  displayName: 'Generate Barcode',
  description: 'Generate QR Code, DataMatrix, Code 39, Code 128, PDF417, and other barcode images.',
  requireAuth: true,
  props: {
    value: Property.LongText({ displayName: 'Barcode Value', required: true }),
    type: Property.ShortText({ displayName: 'Barcode Type', required: true, defaultValue: 'QRCode' }),
    format: Property.StaticDropdown({
      displayName: 'Output Format',
      required: false,
      options: { options: [{ label: 'PNG', value: 'PNG' }, { label: 'JPG', value: 'JPG' }, { label: 'PDF', value: 'PDF' }] },
    }),
    name: outputNameProp,
    async: asyncProp,
    callback: callbackProp,
    expiration: expirationProp,
    profiles: profilesProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/barcode/generate', 'POST', {
      body: mergedBody(clean({
        value: props.value,
        type: props.type,
        format: props.format,
        name: props.name,
        async: props.async,
        callback: props.callback,
        expiration: props.expiration,
        profiles: jsonObject(props.profiles, 'Profiles JSON'),
      }), props.body),
    })
  },
})

const barcodeReadAction = createSourceUrlAction({
  name: 'barcode_read',
  displayName: 'Read Barcode',
  description: 'Read barcodes from images, TIFF files, PDFs, and scanned documents.',
  path: '/v1/barcode/read/from/url',
  extraBodyKeys: ['type'],
  extraProps: {
    type: Property.ShortText({ displayName: 'Barcode Type', required: false, defaultValue: 'QRCode' }),
  },
})

const emailDecodeAction = createSourceUrlAction({ name: 'email_decode', displayName: 'Decode Email File', description: 'Decode an EML or MSG email file into headers, body, and parts.', path: '/v1/email/decode' })
const emailExtractAttachmentsAction = createSourceUrlAction({ name: 'email_extract_attachments', displayName: 'Extract Email Attachments', description: 'Extract attachments from an EML or MSG email file.', path: '/v1/email/extract-attachments' })

const sendEmailWithFileAction = createAction({
  name: 'send_email_with_file',
  displayName: 'Send Email with File',
  description: 'Send an email through PDF.co with optional file attachments.',
  requireAuth: true,
  props: {
    to: Property.ShortText({ displayName: 'To', required: true }),
    subject: Property.ShortText({ displayName: 'Subject', required: true }),
    bodyText: Property.LongText({ displayName: 'Text Body', required: false }),
    bodyHtml: Property.LongText({ displayName: 'HTML Body', required: false }),
    from: Property.ShortText({ displayName: 'From', required: false }),
    url: Property.LongText({ displayName: 'Attachment URL', required: false }),
    async: asyncProp,
    callback: callbackProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/email/send', 'POST', {
      body: mergedBody(clean({
        to: props.to,
        subject: props.subject,
        body: props.bodyHtml || props.bodyText,
        htmlbody: props.bodyHtml,
        from: props.from,
        url: props.url,
        async: props.async,
        callback: props.callback,
      }), props.body),
    })
  },
})

const getAccountBalanceAction = createAction({
  name: 'get_account_balance',
  displayName: 'Get Account Balance',
  description: 'Get remaining PDF.co account credits.',
  requireAuth: true,
  props: {},
  async run(context) {
    return pdfCoRequest(context.auth, '/v1/account/credit/balance')
  },
})

const checkJobAction = createAction({
  name: 'check_job',
  displayName: 'Check Job',
  description: 'Check the status of a background job created by an async PDF.co API call.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    force: Property.Checkbox({ displayName: 'Force Check', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/job/check', 'POST', {
      body: clean({ jobid: props.jobId, force: props.force }),
    })
  },
})

const generatePresignedUploadUrlAction = createAction({
  name: 'generate_presigned_upload_url',
  displayName: 'Generate Presigned Upload URL',
  description: 'Generate a PDF.co presigned URL for uploading larger files.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'File Name', required: true }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false, defaultValue: 'application/octet-stream' }),
    encrypt: Property.Checkbox({ displayName: 'Encrypt', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/file/upload/get-presigned-url', 'GET', {
      query: clean({ name: props.name, contenttype: props.contentType, encrypt: props.encrypt }),
    })
  },
})

const uploadSmallFileAction = createAction({
  name: 'upload_small_file',
  displayName: 'Upload Small File',
  description: 'Upload a small local file to PDF.co temporary storage.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'pdfco-file') })
    const form = new FormData()
    form.append('file', new Blob([bytesToArrayBuffer(resolved.bytes)], { type: resolved.mimeType }), String(props.filename || resolved.filename || 'pdfco-file'))
    return pdfCoRequest(context.auth, '/v1/file/upload', 'POST', { rawBody: form })
  },
})

const uploadFileBase64Action = createAction({
  name: 'upload_file_base64',
  displayName: 'Upload File Base64',
  description: 'Upload a file to PDF.co temporary storage using a base64 payload.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    expiration: expirationProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'pdfco-file') })
    return pdfCoRequest(context.auth, '/v1/file/upload/base64', 'POST', {
      body: clean({ file: resolved.base64, name: props.filename || resolved.filename, expiration: props.expiration }),
    })
  },
})

const uploadFileFromUrlAction = createAction({
  name: 'upload_file_from_url',
  displayName: 'Upload File from URL',
  description: 'Download a source URL into PDF.co temporary file storage.',
  requireAuth: true,
  props: {
    url: sourceUrlProp,
    name: Property.ShortText({ displayName: 'File Name', required: false }),
    expiration: expirationProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/file/upload/url', 'POST', {
      body: clean({ url: props.url, name: props.name, expiration: props.expiration }),
    })
  },
})

const uploadToPresignedUrlAction = createAction({
  name: 'upload_to_presigned_url',
  displayName: 'Upload to Presigned URL',
  description: 'PUT a file to a PDF.co presigned upload URL returned by Generate Presigned Upload URL.',
  requireAuth: false,
  props: {
    presignedUrl: Property.LongText({ displayName: 'Presigned URL', required: true }),
    file: Property.File({ displayName: 'File', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    contentType: Property.ShortText({ displayName: 'Content Type', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const url = new URL(String(props.presignedUrl))
    if (url.protocol !== 'https:') throw new Error('Presigned URL must use HTTPS.')
    const resolved = await resolveFileInput(props.file, { defaultFilename: String(props.filename || 'pdfco-file'), defaultMimeType: String(props.contentType || 'application/octet-stream') })
    const response = await fetch(url.toString(), {
      method: 'PUT',
      headers: { 'Content-Type': String(props.contentType || resolved.mimeType || 'application/octet-stream') },
      body: new Blob([bytesToArrayBuffer(resolved.bytes)], { type: String(props.contentType || resolved.mimeType || 'application/octet-stream') }),
    })
    const payload = await readResponse(response)
    if (!response.ok) throw new Error(`Presigned upload failed (${response.status}): ${errorText(payload)}`)
    return { success: true, status: response.status, filename: props.filename || resolved.filename }
  },
})

const deleteTemporaryFileAction = createAction({
  name: 'delete_temporary_file',
  displayName: 'Delete Temporary File',
  description: 'Delete a temporary PDF.co file by URL.',
  requireAuth: true,
  props: { url: Property.LongText({ displayName: 'Temporary File URL', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/file/delete', 'POST', { body: { url: props.url } })
  },
})

const getFileMd5HashAction = createAction({
  name: 'get_file_md5_hash',
  displayName: 'Get File MD5 Hash',
  description: 'Calculate the MD5 hash for a source file URL.',
  requireAuth: true,
  props: { url: sourceUrlProp },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, '/v1/file/hash', 'POST', { body: { url: props.url } })
  },
})

const downloadFileByTokenAction = createAction({
  name: 'download_file_by_token',
  displayName: 'Download File by Token',
  description: 'Download a PDF.co stored file by file token and return base64 bytes when the response is binary.',
  requireAuth: true,
  props: { fileToken: Property.ShortText({ displayName: 'File Token', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    return pdfCoRequest(context.auth, `/v1/file/download/${encodeSegment(props.fileToken, 'File Token')}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded custom API call to documented PDF.co endpoints.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative PDF.co path such as /v1/pdf/merge.', required: true }),
    query: queryProp,
    body: bodyProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const path = normalizePath(String(props.path || ''))
    if (!ALLOWED_CUSTOM_PREFIXES.some(prefix => path === prefix || path.startsWith(`${prefix.replace(/\/$/, '')}/`) || path.startsWith(prefix))) {
      throw new Error(`PDF.co custom path must start with one of: ${ALLOWED_CUSTOM_PREFIXES.join(', ')}.`)
    }
    return pdfCoRequest(context.auth, path, String(props.method || 'GET'), {
      query: jsonObject(props.query, 'Query Parameters JSON'),
      body: jsonObject(props.body, 'Body JSON'),
    })
  },
})

const jobCallbackReceivedTrigger = createTrigger({
  name: 'job_callback_received',
  displayName: 'Job Callback Received',
  description: 'Receive parsed PDF.co callback payloads from async jobs. PDF.co does not document a webhook signature scheme, so this trigger does not verify signatures.',
  type: TriggerStrategy.WEBHOOK,
  requireAuth: false,
  props: {},
  sampleData: { status: 'success', jobId: 'job-id', url: 'https://pdf-temp-files.example/result.pdf' },
  async onEnable(context) {
    await context.store.put('pdfco:callbackUrl', context.webhookUrl)
  },
  async onDisable(context) {
    await context.store.delete('pdfco:callbackUrl')
  },
  async run(context) {
    return [webhookBody(context)]
  },
})

const asyncJobCompletedPollingTrigger = createTrigger({
  name: 'async_job_completed_polling',
  displayName: 'Async Job Completed Polling',
  description: 'Poll one PDF.co async job and emit once when it reaches a terminal status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    force: Property.Checkbox({ displayName: 'Force Check', required: false }),
  },
  sampleData: { status: 'success', jobId: 'job-id', url: 'https://pdf-temp-files.example/result.pdf' },
  async onEnable() {},
  async onDisable(context) {
    await (context.store as PollingStore).delete(`pdfco:async:${(context.propsValue as JsonObject).jobId}`)
  },
  async test(context) {
    const props = context.propsValue as JsonObject
    return [await pdfCoRequest(context.auth, '/v1/job/check', 'POST', { body: clean({ jobid: props.jobId, force: props.force }) })]
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const key = `pdfco:async:${props.jobId}`
    const store = context.store as PollingStore
    const alreadyEmitted = await store.get(key)
    const result = await pdfCoRequest(context.auth, '/v1/job/check', 'POST', { body: clean({ jobid: props.jobId, force: props.force }) })
    if (isObject(result) && String(result.status || '').toLowerCase() === 'working') return []
    if (alreadyEmitted) return []
    await store.put(key, true)
    return [result]
  },
})

export const pdfCo = createPiece({
  displayName: 'PDF.co',
  description: 'Generate, convert, edit, extract, parse, barcode, email, and automate PDF documents with PDF.co.',
  logoUrl: 'https://weavz.io/integrations/pdf-co.svg',
  authors: ['weavz'],
  categories: [PieceCategory.CONTENT_AND_FILES, PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your PDF.co API key. Find it in your PDF.co account dashboard.',
    required: true,
  }),
  actions: [
    htmlToPdfAction,
    urlToPdfAction,
    docToPdfAction,
    csvToPdfAction,
    imageToPdfAction,
    emailToPdfAction,
    mergePdfsAction,
    mergeVariousDocumentsAction,
    extractTextAction,
    pdfToTextSimpleAction,
    pdfToCsvAction,
    pdfToXlsAction,
    pdfToXlsxAction,
    pdfToJsonAction,
    pdfToJsonAiAction,
    pdfToXmlAction,
    pdfToHtmlAction,
    pdfToJpgAction,
    pdfToPngAction,
    pdfToTiffAction,
    pdfToWebpAction,
    excelToPdfAction,
    excelToCsvAction,
    excelToHtmlAction,
    excelToJsonAction,
    excelToTextAction,
    excelToXmlAction,
    getPdfInfoAction,
    getPdfFormFieldsAction,
    extractPdfAttachmentsAction,
    splitPdfAction,
    splitPdfByTextOrBarcodeAction,
    compressPdfAction,
    makePdfSearchableAction,
    makePdfUnsearchableAction,
    rotatePdfPagesAction,
    autoRotatePdfPagesAction,
    deletePdfPagesAction,
    addPasswordToPdfAction,
    removePasswordFromPdfAction,
    addToPdfAction,
    findTextAction,
    findTableAiAction,
    deleteTextAction,
    replaceTextAction,
    replaceTextWithImageAction,
    aiInvoiceParserAction,
    documentClassifierAction,
    parseDocumentAction,
    listDocumentParserTemplatesAction,
    getDocumentParserTemplateAction,
    listHtmlTemplatesAction,
    getHtmlTemplateAction,
    barcodeGenerateAction,
    barcodeReadAction,
    emailDecodeAction,
    emailExtractAttachmentsAction,
    sendEmailWithFileAction,
    getAccountBalanceAction,
    checkJobAction,
    generatePresignedUploadUrlAction,
    uploadSmallFileAction,
    uploadFileBase64Action,
    uploadFileFromUrlAction,
    uploadToPresignedUrlAction,
    deleteTemporaryFileAction,
    getFileMd5HashAction,
    downloadFileByTokenAction,
    customApiCallAction,
  ],
  triggers: [jobCallbackReceivedTrigger, asyncJobCompletedPollingTrigger],
})
