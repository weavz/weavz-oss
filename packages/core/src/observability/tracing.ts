export interface TraceContext {
  traceId: string
  spanId: string
  parentSpanId?: string
  sampled: boolean
}

export interface TraceSpan {
  name: string
  traceId: string
  spanId: string
  parentSpanId?: string
  startTimeUnixNano: string
  endTimeUnixNano?: string
  kind?: number
  statusCode?: number
  statusMessage?: string
  attributes?: Record<string, unknown>
}

const TRACE_ID_RE = /^[0-9a-f]{32}$/
const SPAN_ID_RE = /^[0-9a-f]{16}$/
const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/

function randomHex(bytes: number): string {
  const values = new Uint8Array(bytes)
  crypto.getRandomValues(values)
  return Array.from(values, byte => byte.toString(16).padStart(2, '0')).join('')
}

function nonZeroRandomHex(bytes: number): string {
  let value = randomHex(bytes)
  while (/^0+$/.test(value)) value = randomHex(bytes)
  return value
}

export function createTraceId(): string {
  return nonZeroRandomHex(16)
}

export function createSpanId(): string {
  return nonZeroRandomHex(8)
}

export function parseTraceparent(value: string | null | undefined): TraceContext | null {
  if (!value) return null
  const match = value.trim().match(TRACEPARENT_RE)
  if (!match) return null
  const [, traceId, spanId, flags] = match
  if (!TRACE_ID_RE.test(traceId) || !SPAN_ID_RE.test(spanId)) return null
  if (/^0+$/.test(traceId) || /^0+$/.test(spanId)) return null
  return {
    traceId,
    parentSpanId: spanId,
    spanId: createSpanId(),
    sampled: (parseInt(flags, 16) & 1) === 1,
  }
}

export function createTraceContext(traceparent?: string | null, sampled = false): TraceContext {
  const parent = parseTraceparent(traceparent)
  if (parent) return parent
  return {
    traceId: createTraceId(),
    spanId: createSpanId(),
    sampled,
  }
}

export function formatTraceparent(trace: TraceContext): string {
  const flags = trace.sampled ? '01' : '00'
  return `00-${trace.traceId}-${trace.spanId}-${flags}`
}

function msToUnixNano(ms: number): string {
  return (BigInt(ms) * 1_000_000n).toString()
}

export function createSpan(
  trace: TraceContext,
  name: string,
  attributes: Record<string, unknown> = {},
  startedAt = Date.now(),
  kind = 1,
): TraceSpan {
  return {
    name,
    traceId: trace.traceId,
    spanId: trace.spanId,
    parentSpanId: trace.parentSpanId,
    startTimeUnixNano: msToUnixNano(startedAt),
    kind,
    attributes,
  }
}

export function createChildSpan(
  trace: TraceContext,
  name: string,
  attributes: Record<string, unknown> = {},
  startedAt = Date.now(),
  kind = 1,
): TraceSpan {
  return {
    name,
    traceId: trace.traceId,
    spanId: createSpanId(),
    parentSpanId: trace.spanId,
    startTimeUnixNano: msToUnixNano(startedAt),
    kind,
    attributes,
  }
}

export function finishSpan(
  span: TraceSpan,
  statusCode = 0,
  statusMessage?: string,
  endedAt = Date.now(),
): TraceSpan {
  return {
    ...span,
    endTimeUnixNano: msToUnixNano(endedAt),
    statusCode,
    statusMessage,
  }
}
