import {
  resolveConnection as coreResolveConnection,
  resolveWorkspaceIntegrationConnection as coreResolveWorkspaceIntegrationConnection,
  type DecryptedConnection,
  type ResolveConnectionOptions,
  type ResolveConnectionParams,
} from '@weavz/core/connections'
import type { Database } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import type { Logger, ObservabilityContext } from '@weavz/core/observability'
import { recordOperationSpan } from './spans'

type WorkspaceIntegrationConnectionConfig = {
  connectionStrategy: string
  connectionId: string | null
  integrationName: string
  authMethodKey?: string | null
}

type WorkspaceIntegrationResolveParams = {
  orgId: string
  workspaceId?: string | null
  endUserId?: string | null
  connectionExternalId?: string | null
  workspaceIntegrationId?: string | null
}

interface ConnectionSpanAttributes {
  mode: 'cascade' | 'workspace_integration' | 'trigger'
  integrationName?: string
  connectionStrategy?: string
  orgId?: string | null
  workspaceId?: string | null
  endUserId?: string | null
  externalIdProvided?: boolean
}

function safeConnectionError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error)
  const safeMessages = new Set([
    'CONNECTION_SCOPE_MISMATCH',
    'CONNECTION_REMOVED',
    'CONNECTION_REQUIRED',
    'USER_AUTH_REQUIRED',
    'USER_CONNECTION_REQUIRED',
    'CONNECTION_AUTH_METHOD_MISMATCH',
    'CONNECTION_AUTH_METHOD_REQUIRED',
    'CONNECTION_EXTERNAL_ID_REQUIRED',
  ])
  if (safeMessages.has(message)) return new Error(message)
  if (message.startsWith('Unknown connection strategy:')) return new Error('Unknown connection strategy')
  if (message.startsWith('OAuth2 token expired')) return new Error('OAuth2 token expired. Re-authentication required.')
  if (message.startsWith('No ') && message.includes(' connection')) return new Error('Connection not found')
  return new Error('Connection resolution failed')
}

function safeOAuthError(error: unknown): Error {
  if (!error) return new Error('OAuth refresh failed')
  const message = error instanceof Error ? error.message : String(error)
  const redacted = message
    .replace(/(access_token|refresh_token|client_secret|code|authorization)=([^&\s]+)/gi, '$1=[redacted]')
    .replace(/[A-Za-z0-9._~+/=-]{32,}/g, '[redacted]')
  return new Error(redacted || 'OAuth refresh failed')
}

function observeOAuthRefresh(
  runtime: Runtime,
  context?: ObservabilityContext,
  logger?: Logger,
): ResolveConnectionOptions['onOAuthRefresh'] {
  return (event) => {
    recordOperationSpan({
      runtime,
      context,
      logger,
      name: 'weavz.oauth.refresh',
      startedAt: event.startedAt,
      attributes: {
        'org.id': event.orgId,
        'integration.name': event.integrationName,
        'connection.id': event.connectionId,
        'oauth_app.id': event.oauthAppId,
      },
      error: event.error ? safeOAuthError(event.error) : undefined,
      alwaysExport: true,
    })
  }
}

export function observedConnectionOptions(
  runtime: Runtime,
  context?: ObservabilityContext,
  logger?: Logger,
): ResolveConnectionOptions {
  return {
    cache: runtime.cache,
    onOAuthRefresh: observeOAuthRefresh(runtime, context, logger),
  }
}

export async function recordConnectionResolution<T>(
  runtime: Runtime,
  context: ObservabilityContext | undefined,
  logger: Logger | undefined,
  attrs: ConnectionSpanAttributes,
  operation: () => Promise<T>,
): Promise<T> {
  const startedAt = Date.now()
  try {
    const result = await operation()
    recordOperationSpan({
      runtime,
      context,
      logger,
      name: 'weavz.connection.resolve',
      startedAt,
      attributes: {
        'connection.mode': attrs.mode,
        'connection.strategy': attrs.connectionStrategy,
        'connection.external_id_provided': attrs.externalIdProvided,
        'org.id': attrs.orgId,
        'workspace.id': attrs.workspaceId,
        'end_user.id': attrs.endUserId,
        'integration.name': attrs.integrationName,
      },
      alwaysExport: true,
    })
    return result
  } catch (error) {
    recordOperationSpan({
      runtime,
      context,
      logger,
      name: 'weavz.connection.resolve',
      startedAt,
      attributes: {
        'connection.mode': attrs.mode,
        'connection.strategy': attrs.connectionStrategy,
        'connection.external_id_provided': attrs.externalIdProvided,
        'org.id': attrs.orgId,
        'workspace.id': attrs.workspaceId,
        'end_user.id': attrs.endUserId,
        'integration.name': attrs.integrationName,
      },
      error: safeConnectionError(error),
      alwaysExport: true,
    })
    throw error
  }
}

export async function resolveConnectionObserved(
  runtime: Runtime,
  params: ResolveConnectionParams,
  context?: ObservabilityContext,
  logger?: Logger,
): Promise<DecryptedConnection> {
  return recordConnectionResolution(runtime, context, logger, {
    mode: 'cascade',
    integrationName: params.integrationName,
    orgId: params.orgId,
    workspaceId: params.workspaceId,
    endUserId: params.endUserId,
    externalIdProvided: Boolean(params.externalId),
  }, () => coreResolveConnection(
    runtime.db as Database,
    runtime.config.encryptionKey,
    params,
    observedConnectionOptions(runtime, context, logger),
  ))
}

export async function resolveWorkspaceIntegrationConnectionObserved(
  runtime: Runtime,
  pi: WorkspaceIntegrationConnectionConfig,
  params: WorkspaceIntegrationResolveParams,
  context?: ObservabilityContext,
  logger?: Logger,
): Promise<DecryptedConnection> {
  return recordConnectionResolution(runtime, context, logger, {
    mode: 'workspace_integration',
    integrationName: pi.integrationName,
    connectionStrategy: pi.connectionStrategy,
    orgId: params.orgId,
    workspaceId: params.workspaceId,
    endUserId: params.endUserId,
    externalIdProvided: Boolean(params.connectionExternalId),
  }, () => coreResolveWorkspaceIntegrationConnection(
    runtime.db as Database,
    runtime.config.encryptionKey,
    pi,
    params,
    observedConnectionOptions(runtime, context, logger),
  ))
}
