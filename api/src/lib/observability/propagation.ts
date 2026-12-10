import {
  createObservabilityContext,
  formatTraceparent,
  headersWithObservability,
  type ObservabilityContext,
} from '@weavz/core/observability'

const payloadContextCache = new WeakMap<object, ObservabilityContext>()

export function cacheObservabilityContextForPayload(
  metadata: { requestId?: string; traceparent?: string } | undefined,
  context: ObservabilityContext,
): void {
  if (metadata) payloadContextCache.set(metadata, context)
}

export function outboundHeadersWithObservability(
  headers: HeadersInit | undefined,
  context?: ObservabilityContext,
): Headers {
  return headersWithObservability(headers, context)
}

export function outboundHeaderRecordWithObservability(
  headers: HeadersInit | undefined,
  context?: ObservabilityContext,
): Record<string, string> {
  const result: Record<string, string> = {}
  outboundHeadersWithObservability(headers, context).forEach((value, key) => {
    result[key] = value
  })
  return result
}

export function observabilityPayload(context?: ObservabilityContext): {
  requestId?: string
  traceparent?: string
  parentSpanId?: string
} | undefined {
  if (!context) return undefined
  return {
    requestId: context.requestId,
    traceparent: formatTraceparent(context.trace),
    parentSpanId: context.trace.spanId,
  }
}

export function observabilityContextFromPayload(metadata?: {
  requestId?: string
  traceparent?: string
}): ObservabilityContext | undefined {
  if (!metadata?.requestId && !metadata?.traceparent) return undefined
  const cached = payloadContextCache.get(metadata)
  if (cached) return cached

  const headers = new Headers()
  if (metadata.requestId) headers.set('X-Request-ID', metadata.requestId)
  if (metadata.traceparent) headers.set('traceparent', metadata.traceparent)
  const context = createObservabilityContext(headers, true)
  payloadContextCache.set(metadata, context)
  return context
}
