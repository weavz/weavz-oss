import type { McpServerTool } from '@weavz/core/db'

export function codeSafeName(name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9_$]/g, '_')
  return /^[a-zA-Z_$]/.test(safe) ? safe : `_${safe}`
}

export function assertNoCodeNamespaceCollisions(
  serverTools: Array<Pick<McpServerTool, 'integrationAlias' | 'actionName'>>
): void {
  const aliasesBySafeName = new Map<string, string>()
  const actionsBySafeName = new Map<string, Map<string, string>>()

  for (const tool of serverTools) {
    const safeAlias = codeSafeName(tool.integrationAlias)
    const existingAlias = aliasesBySafeName.get(safeAlias)
    if (existingAlias && existingAlias !== tool.integrationAlias) {
      throw new Error(
        `MCP CODE alias collision: aliases "${existingAlias}" and "${tool.integrationAlias}" both map to "weavz.${safeAlias}". Rename one alias.`
      )
    }
    aliasesBySafeName.set(safeAlias, tool.integrationAlias)

    let actionsForAlias = actionsBySafeName.get(tool.integrationAlias)
    if (!actionsForAlias) {
      actionsForAlias = new Map()
      actionsBySafeName.set(tool.integrationAlias, actionsForAlias)
    }

    const safeAction = codeSafeName(tool.actionName)
    const existingAction = actionsForAlias.get(safeAction)
    if (existingAction && existingAction !== tool.actionName) {
      throw new Error(
        `MCP CODE action collision: actions "${existingAction}" and "${tool.actionName}" on alias "${tool.integrationAlias}" both map to "${safeAction}". Rename or remove one action.`
      )
    }
    actionsForAlias.set(safeAction, tool.actionName)
  }
}
