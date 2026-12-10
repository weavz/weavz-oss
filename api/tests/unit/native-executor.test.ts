import { describe, expect, it } from 'vitest'
import { ConnectionType } from '@weavz/core/types'
import { createObservabilityContext, formatTraceparent } from '@weavz/core/observability'
import { createMockRuntime } from '../helpers'
import {
  executeTriggerViaNativeExecutor,
  executeViaNativeExecutor,
  getNativeExecutorAuthorizationHeader,
  getNativeExecutorBinding,
  isNativeExecutorActionSupported,
  isNativeExecutorTriggerSupported,
  shouldRouteActionViaNativeExecutor,
  type NativeExecutorActionRequest,
  type NativeExecutorTriggerRequest,
} from '../../src/lib/native-executor/native-executor'

function connection(value: Record<string, unknown>) {
  return {
    id: 'conn_1',
    orgId: 'org_1',
    workspaceId: 'workspace_1',
    endUserId: null,
    oauthAppId: null,
    scope: 'workspace',
    externalId: 'external_1',
    displayName: 'Test',
    integrationName: 'postgres',
    type: String(value.type || ConnectionType.CUSTOM_AUTH),
    status: 'ACTIVE',
    value,
  }
}

describe('native executor client', () => {
  it('posts scoped action requests to the configured native executor binding', async () => {
    const runtime = createMockRuntime()
    runtime.config.nativeExecutorAuthSecret = 'native-secret'
    const observability = createObservabilityContext(new Headers({
      'X-Request-ID': 'req_native_123',
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    }))
    let captured: { request: Request; body: NativeExecutorActionRequest } | null = null

    const binding = {
      async fetch(request: Request) {
        captured = {
          request,
          body: await request.json() as NativeExecutorActionRequest,
        }
        return Response.json({ success: true, output: { rows: [{ ok: 1 }] }, duration: 17 })
      },
    }

    const result = await executeViaNativeExecutor(runtime, binding, {
      integrationName: 'postgres',
      actionName: 'run-query',
      input: { query: 'select 1' },
      auth: connection({
        type: ConnectionType.OAUTH2,
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        client_secret: 'client-secret',
        data: {
          accountId: 'acct_1',
          client_secret: 'nested-secret',
          nested: { client_id: 'nested-client-id', region: 'us' },
        },
        props: {
          tenant: 'tenant_1',
          client_id: 'props-client-id',
          nested: { client_secret: 'props-client-secret', baseUrl: 'https://api.example.com' },
        },
      }) as any,
      orgId: 'org_1',
      workspaceId: 'workspace_1',
      endUserId: 'end_user_1',
      observability,
    })

    expect(result).toEqual({ success: true, output: { rows: [{ ok: 1 }] }, duration: 17 })
    expect(captured?.request.url).toBe('http://internal/action/execute')
    expect(captured?.request.headers.get('Authorization')).toBe('Bearer native-secret')
    expect(captured?.request.headers.get('X-Request-ID')).toBe('req_native_123')
    expect(captured?.request.headers.get('traceparent')).toBe(formatTraceparent(observability.trace))
    expect(captured?.body.integrationName).toBe('postgres')
    expect(captured?.body.actionName).toBe('run-query')
    expect(captured?.body.input).toEqual({ query: 'select 1' })
    expect(captured?.body.workspaceId).toBe('workspace_1')
    expect(captured?.body.endUserId).toBe('end_user_1')
    expect(captured?.body.connectionId).toBe('conn_1')
    expect(captured?.body.connectionExternalId).toBe('external_1')
    expect(captured?.body.connectionScope).toBe('workspace')
    expect(captured?.body.requestId).toBe('req_native_123')
    expect(captured?.body.traceparent).toBe(formatTraceparent(observability.trace))
    expect(captured?.body.auth).toEqual({
      type: ConnectionType.OAUTH2,
      access_token: 'access-token',
      data: { accountId: 'acct_1', nested: { region: 'us' } },
      props: { tenant: 'tenant_1', nested: { baseUrl: 'https://api.example.com' } },
    })
  })

  it('rejects unsupported native actions before calling the native executor binding', async () => {
    const runtime = createMockRuntime()
    runtime.config.nativeExecutorAuthSecret = 'native-secret'
    let called = false
    const binding = {
      async fetch() {
        called = true
        return Response.json({ success: true, duration: 0 })
      },
    }

    await expect(executeViaNativeExecutor(runtime, binding, {
      integrationName: 'imap',
      actionName: 'fetch_email',
      input: { uid: 1 },
      auth: connection({
        type: ConnectionType.CUSTOM_AUTH,
        props: { password: 'imap-password' },
      }) as any,
      orgId: 'org_1',
      workspaceId: 'workspace_1',
    })).rejects.toThrow('Native executor does not support imap/fetch_email yet')
    expect(called).toBe(false)
    expect(isNativeExecutorActionSupported('mysql', 'find_rows')).toBe(true)
    expect(isNativeExecutorActionSupported('mysql', 'insert_row')).toBe(true)
    expect(isNativeExecutorActionSupported('mysql', 'update_row')).toBe(true)
    expect(isNativeExecutorActionSupported('mysql', 'delete_row')).toBe(true)
    expect(isNativeExecutorActionSupported('mysql', 'get_tables')).toBe(true)
    expect(isNativeExecutorActionSupported('smtp', 'send-email')).toBe(true)
    expect(isNativeExecutorActionSupported('graphql', 'send_request')).toBe(true)
    expect(isNativeExecutorActionSupported('imap', 'mark_email_read')).toBe(true)
    expect(isNativeExecutorActionSupported('sftp', 'upload_file')).toBe(true)
    expect(isNativeExecutorActionSupported('sftp', 'read_file_content')).toBe(true)
    expect(isNativeExecutorActionSupported('imap', 'fetch_email')).toBe(false)
  })

  it('materializes native file-write sentinels through execution storage', async () => {
    const runtime = createMockRuntime()
    runtime.config.nativeExecutorAuthSecret = 'native-secret'
    const writes: Array<{ key: string; data: Uint8Array; contentType?: string }> = []
    runtime.storage = {
      ...runtime.storage,
      async put(key, content, contentType) {
        const data = typeof content === 'string'
          ? new TextEncoder().encode(content)
          : content instanceof Uint8Array
            ? new Uint8Array(content)
            : new Uint8Array(content)
        writes.push({ key, data, contentType })
      },
    }

    const binding = {
      async fetch() {
        return Response.json({
          success: true,
          output: {
            file: {
              __weavzNativeFileWrite: true,
              fileName: 'inbox/message.txt',
              dataBase64: Buffer.from('native file content').toString('base64'),
              contentType: 'text/plain',
            },
          },
          duration: 9,
        })
      },
    }

    const result = await executeViaNativeExecutor(runtime, binding, {
      integrationName: 'sftp',
      actionName: 'read_file_content',
      input: { filePath: '/inbox/message.txt' },
      auth: connection({
        type: ConnectionType.CUSTOM_AUTH,
        props: { host: 'sftp.example.com', username: 'user', password: 'password' },
      }) as any,
      orgId: 'org_1',
      workspaceId: 'workspace_1',
      endUserId: 'end_user_1',
    })

    const fileUrl = (result.output as { file: string }).file
    expect(fileUrl).toMatch(/^http:\/\/localhost:3000\/api\/v1\/files\?/)
    expect(new URL(fileUrl).searchParams.get('workspaceId')).toBe('workspace_1')
    expect(writes).toHaveLength(1)
    expect(writes[0].key).toContain('/user/end_user_1/')
    expect(writes[0].key).toContain('_inbox/message.txt')
    expect(writes[0].contentType).toBe('text/plain')
    expect(new TextDecoder().decode(writes[0].data)).toBe('native file content')
  })

  it('routes only GraphQL proxy mode through the native executor', () => {
    expect(shouldRouteActionViaNativeExecutor('graphql', 'send_request', {
      use_proxy: true,
      proxy_settings: { proxy_host: '127.0.0.1', proxy_port: 8080 },
    })).toBe(true)
    expect(shouldRouteActionViaNativeExecutor('graphql', 'send_request', { use_proxy: false })).toBe(false)
    expect(shouldRouteActionViaNativeExecutor('graphql', 'send_request', {})).toBe(false)
    expect(shouldRouteActionViaNativeExecutor('graphql', 'other_action', { use_proxy: true })).toBe(false)
    expect(shouldRouteActionViaNativeExecutor('http', 'send_request', { use_proxy: true })).toBe(false)
  })

  it('posts scoped trigger requests to the configured native executor binding', async () => {
    const runtime = createMockRuntime()
    runtime.config.nativeExecutorAuthSecret = 'native-secret'
    let captured: { request: Request; body: NativeExecutorTriggerRequest } | null = null
    const binding = {
      async fetch(request: Request) {
        captured = {
          request,
          body: await request.json() as NativeExecutorTriggerRequest,
        }
        return Response.json({
          success: true,
          items: [{ _dedupe_key: 'INBOX:1', uid: 1 }],
          storeMutations: { puts: [{ key: 'lastPoll', value: 123 }], deletes: [] },
          duration: 11,
        })
      },
    }

    const result = await executeTriggerViaNativeExecutor(runtime, binding, {
      integrationName: 'imap',
      triggerName: 'new_email',
      hookType: 'run',
      auth: connection({
        type: ConnectionType.CUSTOM_AUTH,
        props: {
          host: 'imap.example.com',
          username: 'user',
          password: 'password',
          port: 993,
          tls: true,
          validateCertificates: true,
        },
      }) as any,
      propsValue: { mailbox: 'INBOX' },
      payload: { body: {}, headers: {}, queryParams: {} },
      webhookUrl: '',
      orgId: 'org_1',
      flowId: 'trigger_1',
      storeEntries: { lastPoll: 100 },
    })

    expect(result.items).toEqual([{ _dedupe_key: 'INBOX:1', uid: 1 }])
    expect(result.storeMutations).toEqual({ puts: [{ key: 'lastPoll', value: 123 }], deletes: [] })
    expect(captured?.request.url).toBe('http://internal/trigger/execute')
    expect(captured?.request.headers.get('Authorization')).toBe('Bearer native-secret')
    expect(captured?.body.integrationName).toBe('imap')
    expect(captured?.body.triggerName).toBe('new_email')
    expect(captured?.body.hookType).toBe('run')
    expect(captured?.body.propsValue).toEqual({ mailbox: 'INBOX' })
    expect(captured?.body.storeEntries).toEqual({ lastPoll: 100 })
    expect(captured?.body.workspaceId).toBe('workspace_1')
    expect(captured?.body.connectionId).toBe('conn_1')
    expect(captured?.body.connectionExternalId).toBe('external_1')
    expect(captured?.body.requestId).toMatch(/^[0-9a-f-]{36}$/)
    expect(captured?.body.auth).toEqual({
      type: ConnectionType.CUSTOM_AUTH,
      props: {
        host: 'imap.example.com',
        username: 'user',
        password: 'password',
        port: 993,
        tls: true,
        validateCertificates: true,
      },
    })
    expect(isNativeExecutorTriggerSupported('imap', 'new_email')).toBe(true)
    expect(isNativeExecutorTriggerSupported('postgres', 'new-row')).toBe(true)
    expect(isNativeExecutorTriggerSupported('rabbitmq', 'messageReceived')).toBe(true)
    expect(isNativeExecutorTriggerSupported('sftp', 'new_file')).toBe(true)
    expect(isNativeExecutorTriggerSupported('smtp', 'new_email')).toBe(false)
  })

  it('fails closed when the auth secret is missing', async () => {
    const runtime = createMockRuntime()
    const binding = {
      async fetch() {
        throw new Error('should not call native executor without auth secret')
      },
    }

    await expect(executeViaNativeExecutor(runtime, binding, {
      integrationName: 'postgres',
      actionName: 'run-query',
      input: {},
      auth: null,
      orgId: 'org_1',
    })).rejects.toThrow('NATIVE_EXECUTOR_AUTH_SECRET is required')
  })

  it('surfaces native executor errors', async () => {
    const runtime = createMockRuntime()
    runtime.config.nativeExecutorAuthSecret = 'native-secret'
    const binding = {
      async fetch() {
        return Response.json({ success: false, error: 'native failed', duration: 3 }, { status: 500 })
      },
    }

    await expect(executeViaNativeExecutor(runtime, binding, {
      integrationName: 'postgres',
      actionName: 'run-query',
      input: {},
      auth: null,
      orgId: 'org_1',
    })).rejects.toThrow('native failed')
  })

  it('reads native executor binding and authorization from runtime config', () => {
    const runtime = createMockRuntime()
    const binding = { fetch: async () => Response.json({ success: true, duration: 0 }) }
    runtime.config.nativeExecutorBinding = binding
    runtime.config.nativeExecutorAuthSecret = 'native-secret'

    expect(getNativeExecutorBinding(runtime)).toBe(binding)
    expect(getNativeExecutorAuthorizationHeader(runtime)).toBe('Bearer native-secret')
  })

  it('does not expose the native executor binding until the auth secret is configured', () => {
    const runtime = createMockRuntime()
    runtime.config.nativeExecutorBinding = { fetch: async () => Response.json({ success: true, duration: 0 }) }

    expect(getNativeExecutorBinding(runtime)).toBeNull()
  })
})
