import { redact } from './logger'
import type { TraceSpan } from './tracing'

export interface OtlpExporterConfig {
  enabled?: boolean
  endpoint?: string
  headers?: string | Record<string, string>
  serviceName?: string
  serviceVersion?: string
  environment?: string
}

export interface OtlpExportResult {
  exported: boolean
  skipped: boolean
  status?: number
  error?: string
}

type FetchLike = typeof fetch

const SENSITIVE_ATTRIBUTE_RE = /(authorization|cookie|token|secret|password|api[-_]?key|service[-_]?key|client[-_]?secret|access[-_]?token|refresh[-_]?token|signing[-_]?secret|bearer)/i

function tracesEndpoint(endpoint: string): string {
  const trimmed = endpoint.replace(/\/+$/, '')
  return trimmed.endsWith('/v1/traces') ? trimmed : `${trimmed}/v1/traces`
}

export function parseOtlpHeaders(headers: string | Record<string, string> | undefined): Record<string, string> {
  if (!headers) return {}
  if (typeof headers !== 'string') return { ...headers }

  const parsed: Record<string, string> = {}
  for (const part of headers.split(',')) {
    const [rawKey, ...rawValue] = part.split('=')
    const key = rawKey?.trim()
    if (!key) continue
    parsed[key] = decodeURIComponent(rawValue.join('=').trim())
  }
  return parsed
}

function attributeValue(value: unknown): Record<string, unknown> {
  if (typeof value === 'boolean') return { boolValue: value }
  if (typeof value === 'number' && Number.isInteger(value)) return { intValue: String(value) }
  if (typeof value === 'number') return { doubleValue: value }
  if (typeof value === 'string') return { stringValue: value }
  return { stringValue: JSON.stringify(value) }
}

function attributes(fields: Record<string, unknown>): Array<{ key: string; value: Record<string, unknown> }> {
  return Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ({
      key,
      value: attributeValue(SENSITIVE_ATTRIBUTE_RE.test(key) ? '[REDACTED]' : redact(value)),
    }))
}

export function buildOtlpTracesPayload(config: OtlpExporterConfig, spans: TraceSpan[]) {
  const resourceAttributes: Record<string, unknown> = {
    'service.name': config.serviceName || 'weavz-api',
    'deployment.environment': config.environment,
    'service.version': config.serviceVersion,
  }

  return {
    resourceSpans: [
      {
        resource: { attributes: attributes(resourceAttributes) },
        scopeSpans: [
          {
            scope: { name: '@weavz/observability', version: '0.1.0' },
            spans: spans.map(span => ({
              traceId: span.traceId,
              spanId: span.spanId,
              parentSpanId: span.parentSpanId,
              name: span.name,
              kind: span.kind ?? 1,
              startTimeUnixNano: span.startTimeUnixNano,
              endTimeUnixNano: span.endTimeUnixNano,
              attributes: attributes(span.attributes || {}),
              status: span.statusCode || span.statusMessage
                ? { code: span.statusCode ?? 0, message: span.statusMessage }
                : undefined,
            })),
          },
        ],
      },
    ],
  }
}

export async function exportOtlpSpans(
  config: OtlpExporterConfig,
  spans: TraceSpan[],
  fetchImpl: FetchLike = fetch,
): Promise<OtlpExportResult> {
  if (!config.enabled || !config.endpoint || spans.length === 0) {
    return { exported: false, skipped: true }
  }

  try {
    const response = await fetchImpl(tracesEndpoint(config.endpoint), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...parseOtlpHeaders(config.headers),
      },
      body: JSON.stringify(buildOtlpTracesPayload(config, spans)),
    })

    if (!response.ok) {
      return {
        exported: false,
        skipped: false,
        status: response.status,
        error: `OTLP export failed with HTTP ${response.status}`,
      }
    }

    return { exported: true, skipped: false, status: response.status }
  } catch (error) {
    return {
      exported: false,
      skipped: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
