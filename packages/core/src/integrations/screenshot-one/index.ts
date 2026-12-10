import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.screenshotone.com'

async function screenshotOneRequest(accessKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}access_key=${encodeURIComponent(accessKey)}`
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`ScreenshotOne API error (${response.status}): ${error}`)
  }
  return response.json()
}

function buildScreenshotUrl(accessKey: string, params: Record<string, string | number | boolean | undefined>): string {
  const query = new URLSearchParams({ access_key: accessKey })
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      query.set(key, String(value))
    }
  }
  return `${BASE_URL}/take?${query}`
}

const takeScreenshotAction = createAction({
  name: 'take_screenshot',
  displayName: 'Take Screenshot',
  description: 'Take a screenshot of a webpage and return the image URL',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', description: 'The webpage URL to screenshot', required: true }),
    format: Property.StaticDropdown({
      displayName: 'Format', required: false,
      options: { options: [{ label: 'PNG', value: 'png' }, { label: 'JPEG', value: 'jpg' }, { label: 'WebP', value: 'webp' }, { label: 'PDF', value: 'pdf' }] },
    }),
    viewportWidth: Property.Number({ displayName: 'Viewport Width', description: 'Browser viewport width in pixels (default: 1920)', required: false, defaultValue: 1920 }),
    viewportHeight: Property.Number({ displayName: 'Viewport Height', description: 'Browser viewport height in pixels (default: 1080)', required: false, defaultValue: 1080 }),
    deviceScaleFactor: Property.Number({ displayName: 'Device Scale Factor', description: 'Device scale factor / pixel density (1 or 2)', required: false }),
    fullPage: Property.Checkbox({ displayName: 'Full Page', description: 'Capture the full scrollable page', required: false }),
    delay: Property.Number({ displayName: 'Delay (ms)', description: 'Delay in milliseconds before taking the screenshot', required: false }),
    blockAds: Property.Checkbox({ displayName: 'Block Ads', description: 'Block ads on the page', required: false }),
    darkMode: Property.Checkbox({ displayName: 'Dark Mode', description: 'Enable dark mode for the screenshot', required: false }),
    cache: Property.Checkbox({ displayName: 'Cache', description: 'Cache the screenshot result', required: false }),
  },
  async run(context) {
    const { url, format, viewportWidth, viewportHeight, deviceScaleFactor, fullPage, delay, blockAds, darkMode, cache } = context.propsValue as unknown as {
      url: string; format?: string; viewportWidth?: number; viewportHeight?: number;
      deviceScaleFactor?: number; fullPage?: boolean; delay?: number;
      blockAds?: boolean; darkMode?: boolean; cache?: boolean
    }
    const screenshotUrl = buildScreenshotUrl(context.auth as unknown as string, {
      url,
      format: format ?? 'png',
      viewport_width: viewportWidth ?? 1920,
      viewport_height: viewportHeight ?? 1080,
      ...(deviceScaleFactor !== undefined && { device_scale_factor: deviceScaleFactor }),
      ...(fullPage !== undefined && { full_page: fullPage }),
      ...(delay !== undefined && { delay }),
      ...(blockAds !== undefined && { block_ads: blockAds }),
      ...(darkMode !== undefined && { dark_mode: darkMode }),
      ...(cache !== undefined && { cache }),
    })
    return { screenshotUrl, instructions: 'Use the screenshotUrl to fetch or display the image.' }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the ScreenshotOne API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /take)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return screenshotOneRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const screenshotOne = createPiece({
  displayName: 'ScreenshotOne',
  description: 'Screenshot API for developers to capture webpages as images or PDFs',
  logoUrl: 'https://weavz.io/integrations/screenshot-one.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'Access Key',
    description: 'Your ScreenshotOne API access key. Find it in your ScreenshotOne dashboard.',
    required: true,
  }),
  actions: [takeScreenshotAction, customApiCallAction],
  triggers: [],
})
