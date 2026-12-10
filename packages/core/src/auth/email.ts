import type { EmailProvider } from '../providers/email'
interface SendEmailParams {
  to: string
  subject: string
  html: string
  text?: string
}

interface SendEmailOptions {
  from?: string
  requireConfigured?: boolean
  replyTo?: string
}

/** A usable verification link for local development without an email provider. */
export function logLocalVerificationUrl(url: string, baseUrl: string, emailConfigured: boolean): void {
  if (emailConfigured) return
  try {
    const verification = new URL(url)
    const base = new URL(baseUrl)
    if (!['http:', 'https:'].includes(base.protocol)) return
    if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) return
    if (verification.origin !== base.origin || verification.pathname !== '/api/auth/verify-email') return
    console.log(`[Email] Local verification link: ${verification.toString()}`)
  } catch {
    // Preview failure must not interfere with the actual verification flow.
  }
}

export function emailPlainText(html: string): string {
  return html.replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<br\s*\/?>|<\/(?:p|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, value => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' })[value]!)
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n/g, '\n\n').trim()
}

export async function sendEmail(
  provider: EmailProvider | undefined,
  params: SendEmailParams,
  options: SendEmailOptions = {},
): Promise<void> {
  if (!provider) {
    if (options.requireConfigured !== false) throw new Error('Email delivery is not configured')
    console.log('[Email] Delivery is not configured; local preview only')
    return
  }
  await provider.send({
    ...params,
    from: options.from || 'Weavz <notifications@notify.weavz.io>',
    replyTo: options.replyTo || 'hello@weavz.io',
    text: params.text || emailPlainText(params.html),
  }, crypto.randomUUID())
}

export function allowsLocalEmailPreview(baseUrl: string): boolean {
  try { const url = new URL(baseUrl); return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) } catch { return false }
}
