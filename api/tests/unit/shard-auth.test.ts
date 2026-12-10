import { describe, expect, it } from 'vitest'
import { createObservabilityContext, formatTraceparent } from '@weavz/core/observability'
import { executeViaShard, getShardAuthorizationHeader, resolveDynamicPropertyViaShard } from '../../src/lib/shards/shard-executor'
import { createMockRuntime } from '../helpers'

describe('getShardAuthorizationHeader', () => {
  it('returns a bearer header when SHARD_AUTH_SECRET is configured', () => {
    const runtime = createMockRuntime()
    runtime.config.shardAuthSecret = 'shard_secret'

    expect(getShardAuthorizationHeader(runtime)).toBe('Bearer shard_secret')
  })

  it('fails closed when SHARD_AUTH_SECRET is missing', () => {
    const runtime = createMockRuntime()
    delete runtime.config.shardAuthSecret

    expect(() => getShardAuthorizationHeader(runtime)).toThrow('SHARD_AUTH_SECRET is required')
  })

  it('propagates request IDs and trace context to shard workers', async () => {
    const runtime = createMockRuntime()
    runtime.config.shardAuthSecret = 'shard_secret'
    const observability = createObservabilityContext(new Headers({
      'X-Request-ID': 'req_shard_123',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    }))
    let captured: Request | null = null

    const result = await executeViaShard(runtime, {
      async fetch(request: Request) {
        captured = request
        return Response.json({ success: true, output: { ok: true }, duration: 12 })
      },
    }, {
      integrationName: 'test',
      actionName: 'run',
      input: {},
      auth: null,
      orgId: 'org_1',
      workspaceId: 'workspace_1',
      observability,
    })

    expect(result).toEqual({ success: true, output: { ok: true }, duration: 12 })
    expect(captured?.url).toBe('http://internal/execute')
    expect(captured?.headers.get('Authorization')).toBe('Bearer shard_secret')
    expect(captured?.headers.get('X-Request-ID')).toBe('req_shard_123')
    expect(captured?.headers.get('traceparent')).toBe(formatTraceparent(observability.trace))
    const body = await captured?.clone().json() as any
    expect(body.observability).toBeUndefined()
  })

  it('preserves property resolution error codes from shard workers', async () => {
    const runtime = createMockRuntime()
    runtime.config.shardAuthSecret = 'shard_secret'

    const result = await resolveDynamicPropertyViaShard(runtime, {
      async fetch() {
        return Response.json({
          success: false,
          error: "Property 'url' is type SHORT_TEXT, not DYNAMIC",
          code: 'NOT_DYNAMIC',
        }, { status: 400 })
      },
    }, {
      integrationName: 'http',
      actionName: 'send_request',
      propertyName: 'url',
      auth: null,
      input: {},
    })

    expect(result).toEqual({
      success: false,
      error: "Property 'url' is type SHORT_TEXT, not DYNAMIC",
      status: 400,
      code: 'NOT_DYNAMIC',
    })
  })
})
