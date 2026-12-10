import type { Database, InputPartial, McpServer, McpServerTool } from '@weavz/core/db'
import { getIntegrationMetadata } from '@weavz/core/integrations'
import { applyPropertyDefaults } from '../actions/defaults'
import { mergePartialValues, resolveDefaultPartials, resolveOperationPartials } from '../partials/resolve'

export async function resolveMcpToolInput(
  db: Database,
  mcpServer: McpServer,
  tool: McpServerTool,
  runtimeInput: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const resolved = await resolveMcpToolInputContext(db, mcpServer, tool, runtimeInput)
  return resolved.input
}

export async function resolveMcpToolInputContext(
  db: Database,
  mcpServer: McpServer,
  tool: McpServerTool,
  runtimeInput: Record<string, unknown>,
): Promise<{ input: Record<string, unknown>; partials: InputPartial[]; partialIds: string[]; enforcedKeys: string[] }> {
  let callPartials: InputPartial[] = []
  if (mcpServer.workspaceId) {
    if ((tool.partialIds as string[] | null)?.length) {
      callPartials = await resolveOperationPartials(
        db,
        mcpServer.orgId,
        mcpServer.workspaceId,
        tool.partialIds as string[],
        tool.integrationName,
        'action',
        tool.actionName,
        tool.integrationAlias,
      )
    } else {
      callPartials = await resolveDefaultPartials(db, mcpServer.workspaceId, tool.integrationName, 'action', tool.actionName, tool.integrationAlias)
    }
  }

  const metadata = await getIntegrationMetadata(tool.integrationName)
  const action = metadata?.actions[tool.actionName]
  const inputDefaults = applyPropertyDefaults(
    action?.props,
    (tool.inputDefaults as Record<string, unknown>) || {},
  )

  const input = mergePartialValues(
    inputDefaults,
    callPartials,
    runtimeInput,
  )
  return {
    input,
    partials: callPartials,
    partialIds: callPartials.map(partial => partial.id),
    enforcedKeys: callPartials.flatMap(partial =>
      Array.isArray(partial.enforcedKeys)
        ? partial.enforcedKeys.filter((key): key is string => typeof key === 'string')
        : []
    ),
  }
}
