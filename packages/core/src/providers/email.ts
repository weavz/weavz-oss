/** Structured, portable email contract. Provider bindings stay in runtime setup. */
export interface ProductEmailMessage {
  to: string
  from: string
  replyTo: string
  subject: string
  html: string
  text: string
  headers?: Record<string, string>
}

export interface EmailProvider {
  name: 'cloudflare' | 'resend'
  send(message: ProductEmailMessage, idempotencyKey: string): Promise<{ messageId: string | null }>
}

/** Only an explicit rejection can be retried safely without provider idempotency. */
export class EmailDeliveryError extends Error {
  constructor(public disposition: 'retry' | 'failed' | 'uncertain', public code: string, public retryAfterMs?: number) {
    super(`Email delivery: ${code}`)
  }
}

export interface CloudflareEmailBinding {
  send(message: ProductEmailMessage): Promise<{ messageId: string }>
}

export function cloudflareEmailProvider(binding: CloudflareEmailBinding): EmailProvider {
  return {
    name: 'cloudflare',
    async send(message) {
      try {
        let timer: ReturnType<typeof setTimeout> | undefined
        const receipt = await Promise.race([binding.send(message), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new EmailDeliveryError('uncertain', 'send_timeout')), 20_000) })]).finally(() => clearTimeout(timer))
        if (!receipt?.messageId) throw new EmailDeliveryError('uncertain', 'missing_receipt')
        return receipt
      } catch (error) {
        if (error instanceof EmailDeliveryError) throw error
        // Unknown/network errors can occur after acceptance. Never blind-retry.
        const code = String((error as { code?: unknown })?.code ?? 'unknown').toLowerCase().replace(/^e_/, '')
        if (code === 'daily_limit_exceeded') throw new EmailDeliveryError('retry', code, 86_400_000)
        if (['rate_limited', 'rate_limit_exceeded', 'too_many_requests'].includes(code))
          throw new EmailDeliveryError('retry', 'rate_limited')
        if (['recipient_suppressed', 'suppressed_recipient', 'invalid_recipient', 'invalid_sender', 'sender_not_verified', 'recipient_not_verified', 'recipient_not_allowed', 'validation_error', 'field_missing', 'too_many_recipients', 'too_many_attachments', 'account_suspended', 'content_too_large', 'header_not_allowed', 'header_use_api_field', 'header_value_invalid', 'header_value_too_long', 'header_name_invalid', 'headers_too_large', 'headers_too_many'].includes(code))
          throw new EmailDeliveryError('failed', code)
        throw new EmailDeliveryError('uncertain', 'provider_error')
      }
    },
  }
}

/** Cloudflare REST transport for Node/self-hosted installations. No provider
 * message ID is invented when REST reports recipient delivery/queue status. */
export function cloudflareRestEmailProvider(accountId: string, apiToken: string): EmailProvider {
  if (!/^[a-f0-9]{32}$/.test(accountId)) throw new Error('Invalid Cloudflare email account')
  return {
    name: 'cloudflare',
    async send(message) {
      const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(message), signal: AbortSignal.timeout(20_000),
      })
      if (!response.ok) throw new EmailDeliveryError(response.status === 429 ? 'retry' : response.status < 500 ? 'failed' : 'uncertain', `http_${response.status}`)
      const receipt = await response.json() as { success?: boolean; result?: { delivered?: string[]; queued?: string[]; permanent_bounces?: string[] } }
      if (!receipt.success) throw new EmailDeliveryError('uncertain', 'invalid_receipt')
      if (receipt.result?.permanent_bounces?.includes(message.to)) throw new EmailDeliveryError('failed', 'permanent_bounce')
      if (!receipt.result?.delivered?.includes(message.to) && !receipt.result?.queued?.includes(message.to)) throw new EmailDeliveryError('uncertain', 'missing_recipient_receipt')
      return { messageId: null }
    },
  }
}

/** Opt-in campaigns only. Transactional mail never falls back to this transport.
 * Provider idempotency expires after 24h; ambiguous delivery remains terminal
 * in our durable outbox instead of relying on an eventual retry. */
export function resendEmailProvider(apiKey: string): EmailProvider {
  return {
    name: 'resend',
    async send(message, idempotencyKey) {
      let response: Response
      try {
        response = await fetch('https://api.resend.com/emails', {
          method: 'POST', signal: AbortSignal.timeout(20_000),
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify({ from: message.from, to: [message.to], reply_to: message.replyTo, subject: message.subject, html: message.html, text: message.text, headers: message.headers }),
        })
      } catch { throw new EmailDeliveryError('uncertain', 'send_interrupted') }
      if (!response.ok) {
        // Never persist a raw provider body: it can contain recipient data.
        const retryAfter = Number(response.headers.get('retry-after'))
        if (response.status === 429) throw new EmailDeliveryError('retry', 'rate_limited', Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(86_400_000, retryAfter * 1000) : 86_400_000)
        throw new EmailDeliveryError(response.status < 500 && response.status !== 409 ? 'failed' : 'uncertain', `http_${response.status}`)
      }
      const receipt = await response.json().catch(() => null) as { id?: unknown } | null
      if (typeof receipt?.id !== 'string' || !receipt.id) throw new EmailDeliveryError('uncertain', 'missing_receipt')
      return { messageId: receipt.id }
    },
  }
}
