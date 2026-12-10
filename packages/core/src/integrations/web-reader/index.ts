import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

// ============================================================================
// Web Reader — Fetch and extract content from web pages
// ============================================================================

const USER_AGENT = 'Weavz/1.0 (+https://weavz.io)'

function stripHtmlToText(html: string): string {
  // Remove script and style tags with content
  let text = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
  // Remove HTML comments
  text = text.replace(/<!--[\s\S]*?-->/g, '')
  // Replace <br> and <br/> with newlines
  text = text.replace(/<br\s*\/?>/gi, '\n')
  // Replace <p>, <div>, <tr> with double newlines
  text = text.replace(/<\/(p|div|tr|section|article|header|footer)>/gi, '\n\n')
  text = text.replace(/<(p|div|tr|section|article|header|footer)[^>]*>/gi, '')
  // Replace <li> with newline + dash
  text = text.replace(/<li[^>]*>/gi, '\n- ')
  text = text.replace(/<\/li>/gi, '')
  // Strip remaining tags
  text = text.replace(/<[^>]+>/g, '')
  // Decode common HTML entities
  text = text.replace(/&amp;/g, '&')
  text = text.replace(/&lt;/g, '<')
  text = text.replace(/&gt;/g, '>')
  text = text.replace(/&quot;/g, '"')
  text = text.replace(/&#39;/g, "'")
  text = text.replace(/&nbsp;/g, ' ')
  // Collapse multiple newlines
  text = text.replace(/\n{3,}/g, '\n\n')
  // Trim lines
  text = text.split('\n').map((l: string) => l.trim()).join('\n')
  return text.trim()
}

function htmlToMarkdown(html: string, options: { includeLinks: boolean; includeImages: boolean }): string {
  // Remove script and style tags
  let md = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
  md = md.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
  md = md.replace(/<!--[\s\S]*?-->/g, '')

  // Convert headings
  md = md.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
  md = md.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
  md = md.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
  md = md.replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '\n#### $1\n')
  md = md.replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, '\n##### $1\n')
  md = md.replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, '\n###### $1\n')

  // Convert bold and italic
  md = md.replace(/<(strong|b)>([\s\S]*?)<\/(strong|b)>/gi, '**$2**')
  md = md.replace(/<(em|i)>([\s\S]*?)<\/(em|i)>/gi, '*$2*')

  // Convert code blocks
  md = md.replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, '\n```\n$1\n```\n')
  md = md.replace(/<code>([\s\S]*?)<\/code>/gi, '`$1`')

  // Convert blockquotes
  md = md.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, content: string) => {
    return '\n' + content.trim().split('\n').map((l: string) => '> ' + l.trim()).join('\n') + '\n'
  })

  // Convert links
  if (options.includeLinks) {
    md = md.replace(/<a[^>]+href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
  } else {
    md = md.replace(/<a[^>]*>([\s\S]*?)<\/a>/gi, '$1')
  }

  // Convert images
  if (options.includeImages) {
    md = md.replace(/<img[^>]+src="([^"]*)"[^>]*alt="([^"]*)"[^>]*\/?>/gi, '![$2]($1)')
    md = md.replace(/<img[^>]+alt="([^"]*)"[^>]*src="([^"]*)"[^>]*\/?>/gi, '![$1]($2)')
    md = md.replace(/<img[^>]+src="([^"]*)"[^>]*\/?>/gi, '![]($1)')
  } else {
    md = md.replace(/<img[^>]*\/?>/gi, '')
  }

  // Convert lists
  md = md.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
  md = md.replace(/<\/?[uo]l[^>]*>/gi, '\n')

  // Convert <br> and paragraphs
  md = md.replace(/<br\s*\/?>/gi, '\n')
  md = md.replace(/<\/p>/gi, '\n\n')
  md = md.replace(/<p[^>]*>/gi, '')

  // Convert <hr>
  md = md.replace(/<hr\s*\/?>/gi, '\n---\n')

  // Strip remaining tags
  md = md.replace(/<[^>]+>/g, '')

  // Decode HTML entities
  md = md.replace(/&amp;/g, '&')
  md = md.replace(/&lt;/g, '<')
  md = md.replace(/&gt;/g, '>')
  md = md.replace(/&quot;/g, '"')
  md = md.replace(/&#39;/g, "'")
  md = md.replace(/&nbsp;/g, ' ')

  // Collapse multiple newlines
  md = md.replace(/\n{3,}/g, '\n\n')
  md = md.split('\n').map((l: string) => l.trim()).join('\n')
  return md.trim()
}

function extractAllLinks(html: string): Array<{ url: string; text: string }> {
  const links: Array<{ url: string; text: string }> = []
  const regex = /<a[^>]+href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi
  let match: RegExpExecArray | null
  while ((match = regex.exec(html)) !== null) {
    const url = match[1]
    const text = match[2].replace(/<[^>]+>/g, '').trim()
    if (url) links.push({ url, text })
  }
  return links
}

function extractStructuredData(html: string): {
  jsonLd: any[]
  metaTags: Record<string, string>
  openGraph: Record<string, string>
  title: string
} {
  // Extract title
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const title = titleMatch ? titleMatch[1].trim() : ''

  // Extract JSON-LD
  const jsonLd: any[] = []
  const jsonLdRegex = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi
  let jMatch: RegExpExecArray | null
  while ((jMatch = jsonLdRegex.exec(html)) !== null) {
    try {
      jsonLd.push(JSON.parse(jMatch[1].trim()))
    } catch {
      // Skip invalid JSON-LD
    }
  }

  // Extract meta tags
  const metaTags: Record<string, string> = {}
  const openGraph: Record<string, string> = {}
  const metaRegex = /<meta[^>]*>/gi
  let mMatch: RegExpExecArray | null
  while ((mMatch = metaRegex.exec(html)) !== null) {
    const tag = mMatch[0]
    const nameMatch = tag.match(/(?:name|property)="([^"]*)"/i)
    const contentMatch = tag.match(/content="([^"]*)"/i)
    if (nameMatch && contentMatch) {
      const name = nameMatch[1]
      const content = contentMatch[1]
      if (name.startsWith('og:')) {
        openGraph[name.substring(3)] = content
      } else {
        metaTags[name] = content
      }
    }
  }

  return { jsonLd, metaTags, openGraph, title }
}

async function fetchUrl(url: string): Promise<{ html: string; status: number; contentType: string }> {
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
  })
  const html = await response.text()
  const contentType = response.headers.get('content-type') || ''
  return { html, status: response.status, contentType }
}

function contentWarning(content: string, status: number): string | undefined {
  if (content.length > 0) return undefined
  if (status >= 200 && status < 300) {
    return 'Fetched successfully but extracted content is empty. Verify the page is not script-rendered, blocked, or binary content before using this as source material.'
  }
  return `Fetched with HTTP ${status} and extracted no content.`
}

function contentResult(url: string, status: number, content: string, format: 'markdown' | 'text') {
  const warning = contentWarning(content, status)
  return {
    url,
    status,
    content,
    format,
    contentLength: content.length,
    emptyContent: content.length === 0,
    ...(warning ? { warning } : {}),
  }
}

const fetchAsMarkdownAction = createAction({
  name: 'fetch_as_markdown',
  displayName: 'Fetch as Markdown',
  description: 'Fetch a URL and convert the HTML content to clean markdown.',
  requireAuth: false,
  props: {
    url: Property.ShortText({
      displayName: 'URL',
      description: 'The URL to fetch',
      required: true,
    }),
    includeLinks: Property.Checkbox({
      displayName: 'Include Links',
      description: 'Include hyperlinks in markdown output',
      required: false,
      defaultValue: true,
    }),
    includeImages: Property.Checkbox({
      displayName: 'Include Images',
      description: 'Include image references in markdown output',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const url = context.propsValue.url as string
    const includeLinks = context.propsValue.includeLinks !== false
    const includeImages = context.propsValue.includeImages === true

    const { html, status } = await fetchUrl(url)
    const markdown = htmlToMarkdown(html, { includeLinks, includeImages })
    return contentResult(url, status, markdown, 'markdown')
  },
})

const fetchAsTextAction = createAction({
  name: 'fetch_as_text',
  displayName: 'Fetch as Text',
  description: 'Fetch a URL and return plain text with all HTML stripped.',
  requireAuth: false,
  props: {
    url: Property.ShortText({
      displayName: 'URL',
      description: 'The URL to fetch',
      required: true,
    }),
  },
  async run(context) {
    const url = context.propsValue.url as string
    const { html, status } = await fetchUrl(url)
    const text = stripHtmlToText(html)
    return contentResult(url, status, text, 'text')
  },
})

const extractLinksAction = createAction({
  name: 'extract_links',
  displayName: 'Extract Links',
  description: 'Extract all links from a web page, optionally filtered by a regex pattern.',
  requireAuth: false,
  props: {
    url: Property.ShortText({
      displayName: 'URL',
      description: 'The URL to extract links from',
      required: true,
    }),
    filterPattern: Property.ShortText({
      displayName: 'Filter Pattern',
      description: 'Optional regex pattern to filter link URLs (e.g. "\\.pdf$" to find PDF links)',
      required: false,
    }),
  },
  async run(context) {
    const url = context.propsValue.url as string
    const filterPattern = context.propsValue.filterPattern as string | undefined

    const { html, status } = await fetchUrl(url)
    let links = extractAllLinks(html)

    if (filterPattern) {
      const regex = new RegExp(filterPattern, 'i')
      links = links.filter((l) => regex.test(l.url))
    }

    return { url, status, links, count: links.length }
  },
})

const extractStructuredDataAction = createAction({
  name: 'extract_structured_data',
  displayName: 'Extract Structured Data',
  description: 'Extract structured data from a page including JSON-LD, meta tags, and Open Graph data.',
  requireAuth: false,
  props: {
    url: Property.ShortText({
      displayName: 'URL',
      description: 'The URL to extract structured data from',
      required: true,
    }),
  },
  async run(context) {
    const url = context.propsValue.url as string
    const { html, status } = await fetchUrl(url)
    const data = extractStructuredData(html)
    return { url, status, ...data }
  },
})

const fetchMultipleAction = createAction({
  name: 'fetch_multiple',
  displayName: 'Fetch Multiple URLs',
  description: 'Fetch multiple URLs in parallel and return their content.',
  requireAuth: false,
  props: {
    urls: Property.Array({
      displayName: 'URLs',
      description: 'URLs to fetch, one URL string per item',
      required: true,
    }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      description: 'Output format for fetched content',
      required: false,
      defaultValue: 'text',
      options: {
        options: [
          { label: 'Plain Text', value: 'text' },
          { label: 'Markdown', value: 'markdown' },
        ],
      },
    }),
  },
  async run(context) {
    const urls = context.propsValue.urls as unknown as unknown[]
    const format = (context.propsValue.format as string) || 'text'

    if (!Array.isArray(urls)) throw new Error('urls must be an array of strings')
    const invalidIndex = urls.findIndex((url) => typeof url !== 'string' || url.trim().length === 0)
    if (invalidIndex >= 0) throw new Error(`urls[${invalidIndex}] must be a non-empty URL string`)

    const results = await Promise.all(
      urls.map(async (url) => {
        const sourceUrl = url as string
        try {
          const { html, status } = await fetchUrl(sourceUrl)
          const content = format === 'markdown'
            ? htmlToMarkdown(html, { includeLinks: true, includeImages: false })
            : stripHtmlToText(html)
          const warning = contentWarning(content, status)
          return {
            url: sourceUrl,
            status,
            content,
            contentLength: content.length,
            emptyContent: content.length === 0,
            error: null,
            ...(warning ? { warning } : {}),
          }
        } catch (err: any) {
          const message = err.message || 'Fetch failed'
          return {
            url: sourceUrl,
            status: 0,
            content: null,
            contentLength: 0,
            emptyContent: true,
            error: message,
            warning: message,
          }
        }
      })
    )

    return {
      results,
      count: results.length,
      emptyCount: results.filter((result) => result.emptyContent).length,
      warnings: results.flatMap((result) => result.warning ? [`${result.url}: ${result.warning}`] : []),
      format,
    }
  },
})

export const webReader = createPiece({
  displayName: 'Web Reader',
  description: 'Fetch and extract content from web pages. Convert HTML to markdown or plain text, extract links, and pull structured data from any URL.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/store.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [
    fetchAsMarkdownAction,
    fetchAsTextAction,
    extractLinksAction,
    extractStructuredDataAction,
    fetchMultipleAction,
  ],
  triggers: [],
})
