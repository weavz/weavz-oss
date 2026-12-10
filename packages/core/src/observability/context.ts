import { createTraceContext, formatTraceparent, type TraceContext } from './tracing'

export interface ObservabilityContext {
  requestId: string
  trace: TraceContext
  startedAt: number
}

const SAFE_REQUEST_ID_RE = /^[a-zA-Z0-9._:-]{8,128}$/

export function resolveRequestId(headers?: Headers): string {
  const incoming = headers?.get('x-request-id') || headers?.get('cf-ray') || undefined
  if (incoming && SAFE_REQUEST_ID_RE.test(incoming)) return incoming
  return crypto.randomUUID()
}

export function createObservabilityContext(headers?: Headers, sampled = false): ObservabilityContext {
  return {
    requestId: resolveRequestId(headers),
    trace: createTraceContext(headers?.get('traceparent'), sampled),
    startedAt: Date.now(),
  }
}

export function propagationHeaders(context: ObservabilityContext): Record<string, string> {
  return {
    'X-Request-ID': context.requestId,
    traceparent: formatTraceparent(context.trace),
  }
}

export function headersWithObservability(
  headers: HeadersInit | undefined,
  context: ObservabilityContext | undefined,
): Headers {
  const next = new Headers(headers)
  if (!context) return next
  for (const [key, value] of Object.entries(propagationHeaders(context))) {
    next.set(key, value)
  }
  return next
}
