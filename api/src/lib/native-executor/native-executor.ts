import type { Runtime } from '@weavz/core/providers'
import type { DecryptedConnection } from '@weavz/core/connections'
import type { ExecuteActionParams, ExecuteActionResult } from '../actions/execute'
import { scopeAuthForAction } from '../actions/scope-auth'
import { base64ToBytes, writeExecutionFile } from '../files/execution-files'
import { observabilityPayload, outboundHeadersWithObservability } from '../observability/propagation'
import type { ObservabilityContext } from '@weavz/core/observability'
import { recordOperationSpan } from '../observability/spans'

export interface NativeExecutorActionRequest {
  integrationName: string
  actionName: string
  input: Record<string, unknown>
  auth: Record<string, unknown> | null
  orgId: string
  workspaceId?: string
  endUserId?: string
  connectionId?: string
  connectionExternalId?: string
  connectionScope?: string
  requestId: string
  traceparent?: string
}

export interface NativeExecutorActionResponse {
  success: boolean
  output?: unknown
  error?: string
  duration: number
}

export type NativeExecutorTriggerHookType = 'run' | 'onEnable' | 'onDisable' | 'test'

export interface NativeExecutorTriggerRequest {
  integrationName: string
  triggerName: string
  hookType: NativeExecutorTriggerHookType
  auth: Record<string, unknown> | null
  propsValue: Record<string, unknown>
  payload: { body: unknown; headers: Record<string, string>; queryParams: Record<string, string> }
  webhookUrl: string
  publicUrl: string
  orgId: string
  flowId: string
  workspaceId?: string
  endUserId?: string
  connectionId?: string
  connectionExternalId?: string
  connectionScope?: string
  storeEntries: Record<string, unknown>
  requestId: string
  traceparent?: string
}

export interface NativeExecutorTriggerResponse {
  success: boolean
  items?: unknown[]
  storeMutations: { puts: { key: string; value: unknown }[]; deletes: string[] }
  createListeners?: { events: string[]; identifierValue: string }
  schedule?: { cronExpression: string; timezone?: string }
  error?: string
  duration: number
}

export type NativeExecutorBinding = { fetch: (request: Request) => Promise<Response> }

const NATIVE_EXECUTOR_TIMEOUT_MS = 55_000
const SUPPORTED_NATIVE_ACTIONS = new Set([
  'postgres/run-query',
  'mysql/execute_query',
  'mysql/find_rows',
  'mysql/insert_row',
  'mysql/update_row',
  'mysql/delete_row',
  'mysql/get_tables',
  'graphql/send_request',
  'imap/mark_email_read',
  'imap/copy_email',
  'imap/move_email',
  'imap/delete_email',
  'sftp/create_file',
  'sftp/upload_file',
  'sftp/read_file_content',
  'sftp/deleteFile',
  'sftp/createFolder',
  'sftp/deleteFolder',
  'sftp/listFolderContents',
  'sftp/renameFileOrFolder',
  'smtp/send-email',
  'rabbitmq/sendMessageToQueue',
  'rabbitmq/sendMessageToExchange',
])
const SUPPORTED_NATIVE_TRIGGERS = new Set([
  'postgres/new-row',
  'imap/new_email',
  'rabbitmq/messageReceived',
  'sftp/new_file',
])

export function isNativeExecutorActionSupported(integrationName: string, actionName: string): boolean {
  return SUPPORTED_NATIVE_ACTIONS.has(`${integrationName}/${actionName}`)
}

export function shouldRouteActionViaNativeExecutor(
  integrationName: string,
  actionName: string,
  input: Record<string, unknown>,
): boolean {
  return integrationName === 'graphql'
    && actionName === 'send_request'
    && input.use_proxy === true
}

export function isNativeExecutorTriggerSupported(integrationName: string, triggerName: string): boolean {
  return SUPPORTED_NATIVE_TRIGGERS.has(`${integrationName}/${triggerName}`)
}

export function getNativeExecutorBinding(runtime: Runtime): NativeExecutorBinding | null {
  if (!runtime.config.nativeExecutorAuthSecret) return null
  return runtime.config.nativeExecutorBinding || null
}

export function getNativeExecutorAuthorizationHeader(runtime: Runtime): string {
  const secret = runtime.config.nativeExecutorAuthSecret
  if (!secret) {
    throw new Error('NATIVE_EXECUTOR_AUTH_SECRET is required for native executor calls')
  }
  return `Bearer ${secret}`
}

interface NativeFileWriteValue {
  __weavzNativeFileWrite: true
  fileName: string
  dataBase64: string
  contentType?: string
}

function isNativeFileWriteValue(value: unknown): value is NativeFileWriteValue {
  return Boolean(
    value &&
    typeof value === 'object' &&
    (value as { __weavzNativeFileWrite?: unknown }).__weavzNativeFileWrite === true &&
    typeof (value as { fileName?: unknown }).fileName === 'string' &&
    typeof (value as { dataBase64?: unknown }).dataBase64 === 'string',
  )
}

function safeNativeExecutorError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('timed out')) return new Error(message)
  if (message.includes('unavailable')) return new Error(message)
  if (message.includes('does not support')) return new Error(message)
  return new Error('Native executor execution failed')
}

async function materializeNativeFileWrites(
  runtime: Runtime,
  params: ExecuteActionParams,
  value: unknown,
): Promise<unknown> {
  if (isNativeFileWriteValue(value)) {
    return writeExecutionFile(runtime, {
      orgId: params.orgId,
      workspaceId: params.workspaceId,
      endUserId: params.endUserId,
      fileName: value.fileName,
      data: base64ToBytes(value.dataBase64),
      contentType: value.contentType,
    })
  }

  if (Array.isArray(value)) {
    return Promise.all(value.map(item => materializeNativeFileWrites(runtime, params, item)))
  }

  if (value && typeof value === 'object') {
    const entries = await Promise.all(
      Object.entries(value as Record<string, unknown>)
        .map(async ([key, item]) => [key, await materializeNativeFileWrites(runtime, params, item)] as const),
    )
    return Object.fromEntries(entries)
  }

  return value
}

export async function executeViaNativeExecutor(
  runtime: Runtime,
  nativeExecutor: NativeExecutorBinding,
  params: ExecuteActionParams,
): Promise<ExecuteActionResult> {
  if (!isNativeExecutorActionSupported(params.integrationName, params.actionName)) {
    throw new Error(`Native executor does not support ${params.integrationName}/${params.actionName} yet`)
  }

  const authorization = getNativeExecutorAuthorizationHeader(runtime)
  const start = Date.now()
  const observability = observabilityPayload(params.observability)
  const spanAttributes = {
    'remote.worker.name': 'native-executor',
    'native.kind': 'action',
    'org.id': params.orgId,
    'workspace.id': params.workspaceId,
    'end_user.id': params.endUserId,
    'integration.name': params.integrationName,
    'action.name': params.actionName,
    'connection.scope': params.auth?.scope,
  }
  const request: NativeExecutorActionRequest = {
    integrationName: params.integrationName,
    actionName: params.actionName,
    input: params.input,
    auth: params.auth ? scopeAuthForAction(params.auth.value as Record<string, unknown>) : null,
    orgId: params.orgId,
    workspaceId: params.workspaceId,
    endUserId: params.endUserId,
    connectionId: params.auth?.id,
    connectionExternalId: params.auth?.externalId,
    connectionScope: params.auth?.scope,
    requestId: observability?.requestId || crypto.randomUUID(),
    traceparent: observability?.traceparent,
  }

  try {
    const res = await Promise.race([
      nativeExecutor.fetch(
        new Request('http://internal/action/execute', {
          method: 'POST',
          headers: outboundHeadersWithObservability({
            'Content-Type': 'application/json',
            Authorization: authorization,
          }, params.observability),
          body: JSON.stringify(request),
        }),
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Native executor call timed out after ${NATIVE_EXECUTOR_TIMEOUT_MS}ms`)), NATIVE_EXECUTOR_TIMEOUT_MS),
      ),
    ])

    const result = (await res.json()) as NativeExecutorActionResponse
    if (!res.ok || !result.success) {
      throw Object.assign(
        new Error(result.error || `Native executor action failed with HTTP ${res.status}`),
        { duration: result.duration ?? Date.now() - start },
      )
    }

    const output = await materializeNativeFileWrites(runtime, params, result.output)

    recordOperationSpan({
      runtime,
      context: params.observability,
      name: 'weavz.native_executor.execute',
      startedAt: start,
      attributes: {
        ...spanAttributes,
        'http.status_code': res.status,
      },
      alwaysExport: true,
    })

    return {
      success: true,
      output,
      duration: result.duration ?? Date.now() - start,
    }
  } catch (error) {
    recordOperationSpan({
      runtime,
      context: params.observability,
      name: 'weavz.native_executor.execute',
      startedAt: start,
      attributes: spanAttributes,
      error: safeNativeExecutorError(error),
      alwaysExport: true,
    })
    throw error
  }
}

export interface ExecuteTriggerViaNativeExecutorParams {
  integrationName: string
  triggerName: string
  hookType: NativeExecutorTriggerHookType
  auth: DecryptedConnection | null
  propsValue: Record<string, unknown>
  payload: NativeExecutorTriggerRequest['payload']
  webhookUrl: string
  orgId: string
  flowId: string
  storeEntries: Record<string, unknown>
  observability?: ObservabilityContext
}

export async function executeTriggerViaNativeExecutor(
  runtime: Runtime,
  nativeExecutor: NativeExecutorBinding,
  params: ExecuteTriggerViaNativeExecutorParams,
): Promise<NativeExecutorTriggerResponse> {
  if (!isNativeExecutorTriggerSupported(params.integrationName, params.triggerName)) {
    throw new Error(`Native executor does not support ${params.integrationName}/${params.triggerName} triggers yet`)
  }

  const authorization = getNativeExecutorAuthorizationHeader(runtime)
  const start = Date.now()
  const observability = observabilityPayload(params.observability)
  const spanAttributes = {
    'remote.worker.name': 'native-executor',
    'native.kind': 'trigger',
    'org.id': params.orgId,
    'workspace.id': params.auth?.workspaceId || undefined,
    'end_user.id': params.auth?.endUserId || undefined,
    'integration.name': params.integrationName,
    'trigger.name': params.triggerName,
    'hook.type': params.hookType,
    'connection.scope': params.auth?.scope,
  }
  const request: NativeExecutorTriggerRequest = {
    integrationName: params.integrationName,
    triggerName: params.triggerName,
    hookType: params.hookType,
    auth: params.auth ? scopeAuthForAction(params.auth.value as Record<string, unknown>) : null,
    propsValue: params.propsValue,
    payload: params.payload,
    webhookUrl: params.webhookUrl,
    publicUrl: runtime.config.publicUrl,
    orgId: params.orgId,
    flowId: params.flowId,
    workspaceId: params.auth?.workspaceId || undefined,
    endUserId: params.auth?.endUserId || undefined,
    connectionId: params.auth?.id,
    connectionExternalId: params.auth?.externalId,
    connectionScope: params.auth?.scope,
    storeEntries: params.storeEntries,
    requestId: observability?.requestId || crypto.randomUUID(),
    traceparent: observability?.traceparent,
  }

  try {
    const res = await Promise.race([
      nativeExecutor.fetch(
        new Request('http://internal/trigger/execute', {
          method: 'POST',
          headers: outboundHeadersWithObservability({
            'Content-Type': 'application/json',
            Authorization: authorization,
          }, params.observability),
          body: JSON.stringify(request),
        }),
      ),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Native executor trigger call timed out after ${NATIVE_EXECUTOR_TIMEOUT_MS}ms`)), NATIVE_EXECUTOR_TIMEOUT_MS),
      ),
    ])

    const result = (await res.json()) as NativeExecutorTriggerResponse
    if (!res.ok || !result.success) {
      throw Object.assign(
        new Error(result.error || `Native executor trigger failed with HTTP ${res.status}`),
        { duration: result.duration ?? Date.now() - start },
      )
    }

    recordOperationSpan({
      runtime,
      context: params.observability,
      name: 'weavz.native_executor.execute',
      startedAt: start,
      attributes: {
        ...spanAttributes,
        'http.status_code': res.status,
      },
      alwaysExport: true,
    })

    return result
  } catch (error) {
    recordOperationSpan({
      runtime,
      context: params.observability,
      name: 'weavz.native_executor.execute',
      startedAt: start,
      attributes: spanAttributes,
      error: safeNativeExecutorError(error),
      alwaysExport: true,
    })
    throw error
  }
}
