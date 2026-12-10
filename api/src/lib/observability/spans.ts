import {
  createSpan,
  createChildSpan,
  exportOtlpSpans,
  finishSpan,
  serializeError,
  type Logger,
  type ObservabilityContext,
} from '@weavz/core/observability'
import type { Runtime } from '@weavz/core/providers'
import { redactSensitiveTokens } from '../security/redact'

export interface RecordOperationSpanParams {
  runtime: Runtime
  context?: ObservabilityContext
  logger?: Logger
  name: string
  startedAt: number
  attributes?: Record<string, unknown>
  error?: unknown
  statusCode?: number
  alwaysExport?: boolean
  useContextSpan?: boolean
}

function shouldExportOperationSpan(
  runtime: Runtime,
  context: ObservabilityContext,
  durationMs: number,
  error?: unknown,
  statusCode = 200,
  alwaysExport = false,
): boolean {
  if (!runtime.config?.otelEnabled || !runtime.config.otelExporterOtlpEndpoint) return false
  if (alwaysExport) return true
  if (context.trace.sampled || error || statusCode >= 400) return true
  return durationMs >= (runtime.config.otelSlowRequestMs ?? 1500)
}

export function recordOperationSpan(params: RecordOperationSpanParams): void {
  const { runtime, context, logger, name, startedAt, attributes = {}, error, statusCode, alwaysExport, useContextSpan } = params
  if (!context) return

  const durationMs = Date.now() - startedAt
  if (!shouldExportOperationSpan(runtime, context, durationMs, error, statusCode, alwaysExport)) return

  const serializedError = error ? serializeError(error) : undefined
  const errorMessage = typeof serializedError?.message === 'string'
    ? redactSensitiveTokens(serializedError.message)
    : undefined
  const serviceName = runtime.config.otelServiceName || 'weavz-api'
  const workerName = serviceName
    .replace(/^weavz-/, '')
    .replace(/-worker$/, '')

  const spanFactory = useContextSpan ? createSpan : createChildSpan
  const span = finishSpan(
    spanFactory(context.trace, name, {
      'service.name': serviceName,
      'deployment.environment': runtime.config.otelEnvironment,
      'worker.name': workerName,
      'request.id': context.requestId,
      'trace.id': context.trace.traceId,
      ...attributes,
      'duration.ms': durationMs,
      status: error ? 'error' : 'success',
      'error.type': serializedError?.name,
      'error.message': errorMessage,
    }, startedAt),
    error || (statusCode && statusCode >= 500) ? 2 : 0,
    errorMessage,
  )

  const exportPromise = exportOtlpSpans({
    enabled: runtime.config.otelEnabled,
    endpoint: runtime.config.otelExporterOtlpEndpoint,
    headers: runtime.config.otelExporterOtlpHeaders,
    serviceName: runtime.config.otelServiceName || 'weavz-api',
    serviceVersion: runtime.config.otelServiceVersion,
    environment: runtime.config.otelEnvironment,
  }, [span]).then((result) => {
    if (!result.exported && !result.skipped) {
      logger?.warn('otel.export_failed', { span: name, status: result.status, error: result.error })
    }
  })

  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(exportPromise)
  else void exportPromise
}
