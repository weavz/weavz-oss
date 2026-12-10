import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import {
  createLogger,
  createObservabilityContext,
  createSpan,
  exportOtlpSpans,
  formatTraceparent,
  finishSpan,
  propagationHeaders,
  serializeError,
  type Logger,
  type ObservabilityContext,
} from '@weavz/core/observability'
import type { Runtime } from '@weavz/core/providers'
import type { AuthContext } from '@weavz/core/auth'

type ObservabilityVariables = {
  runtime: Runtime
  orgId?: string
  userId?: string
  authContext?: AuthContext
  observability?: ObservabilityContext
  logger?: Logger
}

function shouldSample(runtime: Runtime): boolean {
  const rate = runtime.config.otelSampleRate ?? 0.05
  if (rate <= 0) return false
  if (rate >= 1) return true
  return Math.random() < rate
}

function setPropagationResponseHeaders(c: Context<{ Variables: ObservabilityVariables }>, context: ObservabilityContext) {
  for (const [key, value] of Object.entries(propagationHeaders(context))) {
    c.res.headers.set(key, value)
  }
}

export function applyErrorObservabilityHeaders(c: Context<{ Variables: ObservabilityVariables }>) {
  const context = c.get('observability')
  if (context) setPropagationResponseHeaders(c, context)
}

export function withObservabilityResponseHeaders(
  c: Context<{ Variables: ObservabilityVariables }>,
  response: Response,
): Response {
  const context = c.get('observability')
  if (!context) return response
  for (const [key, value] of Object.entries(propagationHeaders(context))) {
    response.headers.set(key, value)
  }
  return response
}

function exportHttpRequestSpan(
  runtime: Runtime,
  logger: Logger,
  context: ObservabilityContext,
  fields: Record<string, unknown>,
  status: number,
  error?: unknown,
) {
  if (!runtime.config.otelEnabled || !runtime.config.otelExporterOtlpEndpoint) return
  const durationMs = typeof fields.durationMs === 'number' ? fields.durationMs : Date.now() - context.startedAt
  const slowRequestMs = runtime.config.otelSlowRequestMs ?? 1500
  if (!context.trace.sampled && status < 400 && !error && durationMs < slowRequestMs) return

  const serializedError = error ? serializeError(error) : undefined
  const serviceName = runtime.config.otelServiceName || 'weavz-api'
  const workerName = serviceName
    .replace(/^weavz-/, '')
    .replace(/-worker$/, '')
  const attributes = {
    'service.name': serviceName,
    'deployment.environment': runtime.config.otelEnvironment,
    'worker.name': workerName,
    ...fields,
    'request.id': context.requestId,
    'duration.ms': durationMs,
    'http.request.method': fields.method,
    'url.path': fields.path,
    'http.response.status_code': status,
    'org.id': fields.orgId,
    'user.id': fields.userId,
    'auth.method': fields.authMethod,
    'error.type': serializedError?.name,
    'error.message': serializedError?.message,
  }
  const span = finishSpan(
    createSpan(context.trace, 'http.request', attributes, context.startedAt, 2),
    status >= 500 || error ? 2 : 0,
    typeof serializedError?.message === 'string' ? serializedError.message : undefined,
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
      logger.warn('otel.export_failed', { status: result.status, error: result.error })
    }
  })

  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(exportPromise)
  else void exportPromise
}

export async function observabilityMiddleware(
  c: Context<{ Variables: ObservabilityVariables }>,
  next: () => Promise<void>,
) {
  const runtime = c.get('runtime')
  const context = createObservabilityContext(c.req.raw.headers, shouldSample(runtime))
  const logger = createLogger({
    service: runtime.config.otelServiceName || 'weavz-api',
    environment: runtime.config.otelEnvironment || 'development',
    requestId: context.requestId,
    traceId: context.trace.traceId,
    spanId: context.trace.spanId,
  }, runtime.config.logLevel)

  c.set('observability', context)
  c.set('logger', logger)

  let caughtError: unknown
  try {
    await next()
  } catch (error) {
    caughtError = error
    const durationMs = Date.now() - context.startedAt
    const status = error instanceof HTTPException ? error.status : 500
    const log = status >= 500 ? logger.error : logger.warn
    log('http.request.error', {
      method: c.req.method,
      path: c.req.path,
      status,
      durationMs,
      error: serializeError(error),
    })
    exportHttpRequestSpan(runtime, logger, context, {
      method: c.req.method,
      path: c.req.path,
      durationMs,
      orgId: c.get('orgId'),
      userId: c.get('userId'),
      authMethod: c.get('authContext')?.authMethod,
      status,
    }, status, error)
    throw error
  } finally {
    if (!caughtError) {
      const durationMs = Date.now() - context.startedAt
      const status = c.res.status
      setPropagationResponseHeaders(c, context)
      const authContext = c.get('authContext')

      const slowRequestMs = runtime.config.otelSlowRequestMs ?? 1500
      if (context.trace.sampled || status >= 400 || durationMs >= slowRequestMs || runtime.config.logLevel === 'debug') {
        logger.info('http.request', {
          method: c.req.method,
          path: c.req.path,
          status,
          durationMs,
          orgId: c.get('orgId'),
          userId: c.get('userId'),
          authMethod: authContext?.authMethod,
          traceparent: formatTraceparent(context.trace),
        })
      }

      exportHttpRequestSpan(runtime, logger, context, {
        method: c.req.method,
        path: c.req.path,
        status,
        durationMs,
        orgId: c.get('orgId'),
        userId: c.get('userId'),
        authMethod: authContext?.authMethod,
      }, status)
    }
  }
}
