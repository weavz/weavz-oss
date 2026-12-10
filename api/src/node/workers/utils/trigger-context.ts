import type { TriggerSource } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import type { TriggerPayload, TriggerStore } from '@api/lib/types/trigger'
import { writeExecutionFile } from '@api/lib/files/execution-files'
import { createPersistenceHelpers } from '@api/lib/actions/persistence'
import { isBillingEnforced } from '@weavz/core/billing'

export type CreateListenersCallback = (params: {
  events: string[]
  identifierValue: string
}) => Promise<void>

export type SetScheduleCallback = (params: {
  cronExpression: string
  timezone?: string
}) => Promise<void>

export interface TriggerContextParams {
  orgId: string
  triggerSource: TriggerSource
  connection: unknown | null
  store: TriggerStore
  payload: TriggerPayload<unknown>
  webhookUrl?: string
  propsValue?: Record<string, unknown>
  onCreateListeners?: CreateListenersCallback
  onSetSchedule?: SetScheduleCallback
  publicUrl: string
  runtime: Runtime
}

export interface TriggerContext {
  auth: unknown
  propsValue: Record<string, unknown>
  store: TriggerStore
  webhookUrl: string
  payload: TriggerPayload<unknown>
  project: { id: string; externalId: string }
  flow: { id: string }
  serverUrl: string
  files: { write(params: { fileName: string; data: Buffer; contentType?: string }): Promise<string> }
  __storage: unknown
  __kvStore: unknown
  app: { createListeners(params: { events: string[]; identifierValue: string }): Promise<void> }
  setSchedule(params: { cronExpression: string; timezone?: string }): Promise<void>
}

export function createTriggerContext(params: TriggerContextParams): TriggerContext {
  const {
    orgId, triggerSource, connection, store, payload,
    webhookUrl, propsValue: inputProps, onCreateListeners,
    onSetSchedule, publicUrl, runtime,
  } = params

  const propsValue: Record<string, unknown> = inputProps || {}
  const connectionResolve = triggerSource.connectionResolve as { workspaceId?: unknown; endUserId?: unknown; workspaceIntegrationId?: unknown } | null
  const workspaceId = typeof connectionResolve?.workspaceId === 'string' ? connectionResolve.workspaceId : null
  const endUserId = typeof connectionResolve?.endUserId === 'string' ? connectionResolve.endUserId : null
  const workspaceIntegrationId = typeof connectionResolve?.workspaceIntegrationId === 'string'
    ? connectionResolve.workspaceIntegrationId
    : null
  const { __storage, __kvStore } = createPersistenceHelpers({
    runtime,
    orgId,
    workspaceId: workspaceId || undefined,
    workspaceIntegrationId,
    integrationName: triggerSource.integrationName,
    endUserId: endUserId || undefined,
    billingEnabled: isBillingEnforced(runtime.config),
  })

  return {
    auth: connection,
    propsValue,
    store,
    webhookUrl: webhookUrl || '',
    payload,
    project: { id: orgId, externalId: orgId },
    flow: { id: triggerSource.id },
    serverUrl: publicUrl,
    __storage,
    __kvStore,
    files: {
      async write(params: { fileName: string; data: Buffer; contentType?: string }): Promise<string> {
        return writeExecutionFile(runtime, {
          orgId,
          workspaceId,
          endUserId,
          fileName: params.fileName,
          data: params.data,
          contentType: params.contentType,
        })
      },
    },
    app: {
      async createListeners(listenerParams: { events: string[]; identifierValue: string }): Promise<void> {
        if (onCreateListeners) {
          await onCreateListeners(listenerParams)
        } else {
          console.log(
            `[TriggerContext] createListeners called without callback: events=${listenerParams.events.join(',')}, identifier=${listenerParams.identifierValue}`
          )
        }
      },
    },
    setSchedule: async (scheduleParams: { cronExpression: string; timezone?: string }): Promise<void> => {
      if (onSetSchedule) {
        await onSetSchedule(scheduleParams)
      } else {
        console.log(
          `[TriggerContext] setSchedule called without callback: cron=${scheduleParams.cronExpression}, timezone=${scheduleParams.timezone || 'UTC'}`
        )
      }
    },
  }
}
