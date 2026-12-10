import { describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import {
  createLogger,
  createObservabilityContext,
  createSpan,
  exportOtlpSpans,
  formatTraceparent,
  finishSpan,
  buildOtlpTracesPayload,
  headersWithObservability,
  parseTraceparent,
  redact,
  serializeError,
} from '@weavz/core/observability'
import { observabilityMiddleware } from '../../src/lib/observability/middleware'
import { observedConnectionOptions, recordConnectionResolution } from '../../src/lib/observability/connections'
import { recordOperationSpan } from '../../src/lib/observability/spans'
import { observabilityContextFromPayload, observabilityPayload } from '../../src/lib/observability/propagation'
import { withQueueProcessSpan } from '../../src/lib/observability/queue'
import { createMockRuntime } from '../helpers'

describe('observability foundation', () => {
  it('keeps bounded database error causes and codes for diagnosis', () => {
    const cause = Object.assign(new Error('syntax error at or near grant'), { code: '42601' })
    const error = new Error('Failed query', { cause })
    expect(serializeError(error)).toMatchObject({ cause: { message: cause.message, code: '42601' } })
    const cyclic = new Error('cyclic')
    cyclic.cause = cyclic
    expect(serializeError(cyclic)).not.toHaveProperty('cause')
  })
  async function runHttpObservabilityCase(
    config: Record<string, unknown>,
    registerRoute: (app: Hono<{ Variables: any }>) => void,
  ) {
    const waitUntilPromises: Promise<unknown>[] = []
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchImpl)

    const app = new Hono<{ Variables: any }>()
    app.use('*', async (c, next) => {
      c.set('runtime', {
        config: {
          publicUrl: 'http://localhost:3000',
          logLevel: 'error',
          otelEnabled: true,
          otelExporterOtlpEndpoint: 'https://otel.example/otlp',
          otelServiceName: 'weavz-api',
          otelEnvironment: 'test',
          ...config,
        },
        executionCtx: {
          waitUntil: (promise: Promise<unknown>) => waitUntilPromises.push(promise),
        },
      })
      return next()
    })
    app.use('*', observabilityMiddleware as any)
    registerRoute(app)

    const res = await app.request('/case', {
      headers: { 'X-Request-ID': 'req_sampling' },
    })
    await Promise.all(waitUntilPromises)
    vi.unstubAllGlobals()
    return { res, fetchImpl }
  }

  function exportedSpan(fetchImpl: ReturnType<typeof vi.fn>) {
    const [, init] = fetchImpl.mock.calls[0]
    const payload = JSON.parse(String((init as RequestInit).body))
    return payload.resourceSpans[0].scopeSpans[0].spans[0]
  }

  function spanAttribute(span: any, key: string) {
    return span.attributes.find((attr: any) => attr.key === key)?.value
  }

  it('creates request IDs and W3C trace context', () => {
    const parent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
    const context = createObservabilityContext(new Headers({
      'X-Request-ID': 'req_12345678',
      traceparent: parent,
    }))

    expect(context.requestId).toBe('req_12345678')
    expect(context.trace.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
    expect(context.trace.parentSpanId).toBe('00f067aa0ba902b7')
    expect(context.trace.spanId).toHaveLength(16)
    expect(formatTraceparent(context.trace)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
  })

  it('rejects malformed traceparent values', () => {
    expect(parseTraceparent('bad')).toBeNull()
    expect(parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01')).toBeNull()
  })

  it('redacts credentials in structured logs', () => {
    const logged: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((line) => logged.push(String(line)))

    try {
      createLogger({ requestId: 'req_12345678' }).info('test.event', {
        authorization: 'Bearer wvz_real_key',
        nested: { refreshToken: 'secret-refresh-token', ok: 'value' },
      })
    } finally {
      spy.mockRestore()
    }

    const event = JSON.parse(logged[0])
    expect(event.authorization).toBe('[REDACTED]')
    expect(event.nested.refreshToken).toBe('[REDACTED]')
    expect(event.nested.ok).toBe('value')
    expect(redact({ apiKey: 'wvz_secret' })).toEqual({ apiKey: '[REDACTED]' })
  })

  it('adds propagation headers to Hono responses', async () => {
    const app = new Hono<{ Variables: any }>()
    app.use('*', async (c, next) => {
      c.set('runtime', {
        config: {
          publicUrl: 'http://localhost:3000',
          logLevel: 'error',
          otelSampleRate: 0,
        },
      })
      return next()
    })
    app.use('*', observabilityMiddleware as any)
    app.get('/ok', (c) => c.json({ ok: true }))

    const res = await app.request('/ok', {
      headers: { 'X-Request-ID': 'req_abcdefgh' },
    })

    expect(res.headers.get('X-Request-ID')).toBe('req_abcdefgh')
    expect(res.headers.get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-00$/)
  })

  it('adds propagation headers to outbound header sets', () => {
    const context = createObservabilityContext(new Headers({ 'X-Request-ID': 'req_abcdefgh' }))
    const headers = headersWithObservability({ Authorization: 'Bearer hidden' }, context)

    expect(headers.get('X-Request-ID')).toBe('req_abcdefgh')
    expect(headers.get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-00$/)
    expect(headers.get('Authorization')).toBe('Bearer hidden')
  })

  it('does not export normal successful HTTP spans when success sampling is disabled', async () => {
    const { res, fetchImpl } = await runHttpObservabilityCase({
      otelSampleRate: 0,
      otelSlowRequestMs: 999_999,
    }, app => app.get('/case', c => c.json({ ok: true })))

    expect(res.status).toBe(200)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('exports normal successful HTTP spans when success sampling is enabled', async () => {
    const { res, fetchImpl } = await runHttpObservabilityCase({
      otelSampleRate: 1,
      otelSlowRequestMs: 999_999,
    }, app => app.get('/case', c => c.json({ ok: true })))

    expect(res.status).toBe(200)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const span = exportedSpan(fetchImpl)
    expect(span.name).toBe('http.request')
    expect(spanAttribute(span, 'duration.ms')).toBeDefined()
    expect(spanAttribute(span, 'http.request.method')).toEqual({ stringValue: 'GET' })
    expect(spanAttribute(span, 'http.response.status_code')).toEqual({ intValue: '200' })
  })

  it('exports unsampled slow and error HTTP spans', async () => {
    const slow = await runHttpObservabilityCase({
      otelSampleRate: 0,
      otelSlowRequestMs: 0,
    }, app => app.get('/case', c => c.json({ ok: true })))

    expect(slow.res.status).toBe(200)
    expect(slow.fetchImpl).toHaveBeenCalledTimes(1)
    expect(exportedSpan(slow.fetchImpl).name).toBe('http.request')

    const error = await runHttpObservabilityCase({
      otelSampleRate: 0,
      otelSlowRequestMs: 999_999,
    }, app => app.get('/case', c => c.json({ error: 'expected test failure' }, 500)))

    expect(error.res.status).toBe(500)
    expect(error.fetchImpl).toHaveBeenCalledTimes(1)
    expect(exportedSpan(error.fetchImpl).status.code).toBe(2)
  })

  it('builds OTLP JSON with redacted span attributes', () => {
    const context = createObservabilityContext(new Headers({ 'X-Request-ID': 'req_abcdefgh' }))
    const span = finishSpan(createSpan(context.trace, 'http.request', {
      path: '/api/v1/actions/execute',
      authorization: 'Bearer wvz_secret',
      durationMs: 42,
    }, 1000), 1, undefined, 1042)
    const payload = buildOtlpTracesPayload({
      serviceName: 'weavz-api',
      environment: 'test',
    }, [span])

    const otlpSpan = payload.resourceSpans[0].scopeSpans[0].spans[0]
    expect(otlpSpan.traceId).toBe(context.trace.traceId)
    expect(otlpSpan.spanId).toBe(context.trace.spanId)
    expect(otlpSpan.startTimeUnixNano).toBe('1000000000')
    expect(otlpSpan.endTimeUnixNano).toBe('1042000000')
    expect(otlpSpan.attributes).toContainEqual({ key: 'authorization', value: { stringValue: '[REDACTED]' } })
  })

  it('keeps OTLP export disabled by default', async () => {
    const fetchImpl = vi.fn()
    const result = await exportOtlpSpans({}, [{
      name: 'http.request',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      startTimeUnixNano: '1000000000',
    }], fetchImpl as any)

    expect(result).toEqual({ exported: false, skipped: true })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('exports operation spans as children when explicitly requested', async () => {
    const context = createObservabilityContext(new Headers({ 'X-Request-ID': 'req_abcdefgh' }))
    const waitUntilPromises: Promise<unknown>[] = []
    const originalFetch = globalThis.fetch
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchImpl)

    try {
      recordOperationSpan({
        runtime: {
          config: {
            publicUrl: 'http://localhost:3000',
            otelEnabled: true,
            otelExporterOtlpEndpoint: 'https://otel.example/otlp',
            otelServiceName: 'weavz-api',
            otelEnvironment: 'test',
          },
          executionCtx: {
            waitUntil: (promise: Promise<unknown>) => waitUntilPromises.push(promise),
          },
        } as any,
        context,
        name: 'weavz.action.execute',
        startedAt: Date.now(),
        attributes: {
          'org.id': 'org_123',
          authorization: 'Bearer wvz_secret',
        },
        alwaysExport: true,
      })

      await Promise.all(waitUntilPromises)
    } finally {
      vi.stubGlobal('fetch', originalFetch)
    }

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [, init] = fetchImpl.mock.calls[0]
    const payload = JSON.parse(String((init as RequestInit).body))
    const span = payload.resourceSpans[0].scopeSpans[0].spans[0]
    expect(span.name).toBe('weavz.action.execute')
    expect(span.traceId).toBe(context.trace.traceId)
    expect(span.parentSpanId).toBe(context.trace.spanId)
    expect(span.spanId).not.toBe(context.trace.spanId)
    expect(span.attributes).toContainEqual({ key: 'authorization', value: { stringValue: '[REDACTED]' } })
  })

  it('sanitizes connection resolution errors before exporting spans', async () => {
    const context = createObservabilityContext(new Headers({ 'X-Request-ID': 'req_connection_1' }))
    const waitUntilPromises: Promise<unknown>[] = []
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchImpl)

    const runtime = createMockRuntime() as any
    runtime.config.otelEnabled = true
    runtime.config.otelExporterOtlpEndpoint = 'https://otel.example/otlp'
    runtime.config.otelServiceName = 'weavz-api'
    runtime.config.otelEnvironment = 'test'
    runtime.executionCtx = {
      waitUntil: (promise: Promise<unknown>) => waitUntilPromises.push(promise),
    }

    try {
      await expect(recordConnectionResolution(runtime, context, undefined, {
        mode: 'cascade',
        integrationName: 'slack',
        orgId: 'org_123',
        workspaceId: 'workspace_123',
        externalIdProvided: true,
      }, async () => {
        throw new Error("No slack connection with externalId 'secret_external_id_1234567890' found")
      })).rejects.toThrow('secret_external_id_1234567890')

      await Promise.all(waitUntilPromises)
    } finally {
      vi.unstubAllGlobals()
    }

    const [, init] = fetchImpl.mock.calls[0]
    const payload = JSON.parse(String((init as RequestInit).body))
    const span = payload.resourceSpans[0].scopeSpans[0].spans[0]
    const serialized = JSON.stringify(span)
    expect(span.name).toBe('weavz.connection.resolve')
    expect(serialized).toContain('Connection not found')
    expect(serialized).not.toContain('secret_external_id_1234567890')
  })

  it('exports OAuth refresh spans without token material', async () => {
    const context = createObservabilityContext(new Headers({ 'X-Request-ID': 'req_oauth_1' }))
    const waitUntilPromises: Promise<unknown>[] = []
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchImpl)

    const runtime = createMockRuntime() as any
    runtime.config.otelEnabled = true
    runtime.config.otelExporterOtlpEndpoint = 'https://otel.example/otlp'
    runtime.config.otelServiceName = 'weavz-api'
    runtime.config.otelEnvironment = 'test'
    runtime.executionCtx = {
      waitUntil: (promise: Promise<unknown>) => waitUntilPromises.push(promise),
    }

    try {
      observedConnectionOptions(runtime, context).onOAuthRefresh?.({
        orgId: 'org_123',
        integrationName: 'gmail',
        connectionId: 'conn_123',
        oauthAppId: 'oauth_app_123',
        startedAt: Date.now(),
        error: new Error('provider rejected refresh_token=secret_refresh_token_value_1234567890'),
      })

      await Promise.all(waitUntilPromises)
    } finally {
      vi.unstubAllGlobals()
    }

    const [, init] = fetchImpl.mock.calls[0]
    const payload = JSON.parse(String((init as RequestInit).body))
    const span = payload.resourceSpans[0].scopeSpans[0].spans[0]
    const serialized = JSON.stringify(span)
    expect(span.name).toBe('weavz.oauth.refresh')
    expect(serialized).toContain('gmail')
    expect(serialized).not.toContain('secret_refresh_token_value_1234567890')
  })

  it('keeps async queue spans as the parent for downstream work', async () => {
    const rootContext = createObservabilityContext(new Headers({ 'X-Request-ID': 'req_queue_1' }), true)
    const metadata = observabilityPayload(rootContext)!
    const queueContext = observabilityContextFromPayload(metadata)!
    expect(observabilityContextFromPayload(metadata)?.trace.spanId).toBe(queueContext.trace.spanId)

    const waitUntilPromises: Promise<unknown>[] = []
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchImpl)

    const runtime = createMockRuntime() as any
    runtime.config.otelEnabled = true
    runtime.config.otelExporterOtlpEndpoint = 'https://otel.example/otlp'
    runtime.config.otelServiceName = 'weavz-execution-worker'
    runtime.config.otelEnvironment = 'test'
    runtime.executionCtx = {
      waitUntil: (promise: Promise<unknown>) => waitUntilPromises.push(promise),
    }

    try {
      await withQueueProcessSpan(runtime, 'webhook-triggers', {
        type: 'WEBHOOK',
        observability: metadata,
      }, async () => {
        recordOperationSpan({
          runtime,
          context: observabilityContextFromPayload(metadata),
          name: 'weavz.action.execute',
          startedAt: Date.now(),
          attributes: { 'integration.name': 'slack', 'action.name': 'send_message' },
          alwaysExport: true,
        })
      })

      await Promise.all(waitUntilPromises)
    } finally {
      vi.unstubAllGlobals()
    }

    const spans = fetchImpl.mock.calls.map(([, init]) => {
      const payload = JSON.parse(String((init as RequestInit).body))
      return payload.resourceSpans[0].scopeSpans[0].spans[0]
    })
    const queueSpan = spans.find((span: any) => span.name === 'weavz.queue.process')
    const actionSpan = spans.find((span: any) => span.name === 'weavz.action.execute')

    expect(queueSpan).toBeDefined()
    expect(actionSpan).toBeDefined()
    expect(queueSpan.traceId).toBe(rootContext.trace.traceId)
    expect(queueSpan.spanId).toBe(queueContext.trace.spanId)
    expect(queueSpan.parentSpanId).toBe(rootContext.trace.spanId)
    expect(actionSpan.parentSpanId).toBe(queueSpan.spanId)
    expect(queueSpan.attributes).toContainEqual({ key: 'worker.name', value: { stringValue: 'execution' } })
    expect(actionSpan.attributes).toContainEqual({ key: 'request.id', value: { stringValue: 'req_queue_1' } })
    expect(actionSpan.attributes).toContainEqual({ key: 'trace.id', value: { stringValue: rootContext.trace.traceId } })
  })

  it('creates queue observability metadata for scheduled jobs without inbound request context', async () => {
    const waitUntilPromises: Promise<unknown>[] = []
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchImpl)

    const runtime = createMockRuntime() as any
    runtime.config.otelEnabled = true
    runtime.config.otelExporterOtlpEndpoint = 'https://otel.example/otlp'
    runtime.config.otelServiceName = 'weavz-execution-worker'
    runtime.config.otelEnvironment = 'test'
    runtime.executionCtx = {
      waitUntil: (promise: Promise<unknown>) => waitUntilPromises.push(promise),
    }

    const job: { type: 'POLLING'; observability?: ReturnType<typeof observabilityPayload> } = { type: 'POLLING' }

    try {
      await withQueueProcessSpan(runtime, 'polling-triggers', job, async () => {
        recordOperationSpan({
          runtime,
          context: observabilityContextFromPayload(job.observability),
          name: 'weavz.shard.execute',
          startedAt: Date.now(),
          attributes: { 'integration.name': 'gmail', 'shard.operation': 'trigger' },
          alwaysExport: true,
        })
      })

      await Promise.all(waitUntilPromises)
    } finally {
      vi.unstubAllGlobals()
    }

    expect(job.observability?.requestId).toBeDefined()
    const spans = fetchImpl.mock.calls.map(([, init]) => {
      const payload = JSON.parse(String((init as RequestInit).body))
      return payload.resourceSpans[0].scopeSpans[0].spans[0]
    })
    const queueSpan = spans.find((span: any) => span.name === 'weavz.queue.process')
    const shardSpan = spans.find((span: any) => span.name === 'weavz.shard.execute')
    expect(queueSpan).toBeDefined()
    expect(shardSpan).toBeDefined()
    expect(shardSpan.parentSpanId).toBe(queueSpan.spanId)
  })
})
