import { and, desc, eq, isNull, or } from 'drizzle-orm'
import { inputPartials } from '@weavz/core/db'
import type { Database, InputPartial, McpServer, McpServerTool } from '@weavz/core/db'
import { resolveDefaultPartials, resolveOperationPartials } from '../partials/resolve'

export function toolInputVisibilityKey(tool: Pick<McpServerTool, 'integrationAlias' | 'actionName'>): string {
  return `${tool.integrationAlias}\u0000${tool.actionName}`
}

type DefaultPartialTarget = Pick<McpServerTool, 'integrationName' | 'integrationAlias' | 'actionName'>

function defaultPartialScopeKey(integrationName: string, integrationAlias: string | null): string {
  return JSON.stringify([integrationName, integrationAlias])
}

/**
 * Resolve action defaults for many MCP tools in one workspace-scoped query.
 * Keep this request-local: partial values and aliases belong to the current
 * workspace and must never be cached across MCP requests.
 */
async function resolveDefaultPartialsForTools(
  db: Database,
  workspaceId: string,
  targets: DefaultPartialTarget[],
): Promise<Map<string, InputPartial[]>> {
  const scopes = new Map<string, { integrationName: string; integrationAlias: string | null }>()
  for (const target of targets) {
    // Match resolveDefaultPartials: a falsey/omitted alias selects null alias.
    const integrationAlias = target.integrationAlias || null
    scopes.set(defaultPartialScopeKey(target.integrationName, integrationAlias), {
      integrationName: target.integrationName,
      integrationAlias,
    })
  }

  if (scopes.size === 0) return new Map()

  const scopeConditions = [...scopes.values()].map(scope => and(
    eq(inputPartials.integrationName, scope.integrationName),
    scope.integrationAlias
      ? eq(inputPartials.integrationAlias, scope.integrationAlias)
      : isNull(inputPartials.integrationAlias),
  ))
  const rows = await db
    .select()
    .from(inputPartials)
    .where(and(
      eq(inputPartials.workspaceId, workspaceId),
      eq(inputPartials.isDefault, true),
      isNull(inputPartials.triggerName),
      or(...scopeConditions)!,
    ))
    // Preserve resolveDefaultPartials' winner when historical duplicate
    // defaults exist for one integration/alias/operation scope.
    .orderBy(desc(inputPartials.updatedAt), desc(inputPartials.createdAt), inputPartials.id) as InputPartial[]

  const defaultsByScope = new Map<string, {
    integrationWide?: InputPartial
    byAction: Map<string, InputPartial>
  }>()

  for (const partial of rows) {
    if (partial.workspaceId !== workspaceId || !partial.isDefault || partial.triggerName !== null) continue
    const scopeKey = defaultPartialScopeKey(partial.integrationName, partial.integrationAlias ?? null)
    if (!scopes.has(scopeKey)) continue

    let bucket = defaultsByScope.get(scopeKey)
    if (!bucket) {
      bucket = { byAction: new Map() }
      defaultsByScope.set(scopeKey, bucket)
    }

    if (partial.actionName === null) {
      bucket.integrationWide ??= partial
    } else if (!bucket.byAction.has(partial.actionName)) {
      bucket.byAction.set(partial.actionName, partial)
    }
  }

  const result = new Map<string, InputPartial[]>()
  for (const target of targets) {
    const scopeKey = defaultPartialScopeKey(target.integrationName, target.integrationAlias || null)
    const bucket = defaultsByScope.get(scopeKey)
    const selected: InputPartial[] = []
    if (bucket?.integrationWide) selected.push(bucket.integrationWide)
    const operationSpecific = bucket?.byAction.get(target.actionName)
    if (operationSpecific) selected.push(operationSpecific)
    result.set(toolInputVisibilityKey(target), selected)
  }

  return result
}

export async function resolveHiddenInputKeysForTools(
  db: Database,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
): Promise<Map<string, Set<string>>> {
  const hiddenByTool = new Map<string, Set<string>>()

  const defaultTargets = mcpServer.workspaceId
    ? serverTools.filter(tool => !(tool.partialIds as string[] | null)?.length)
    : []
  let defaultPartials = new Map<string, InputPartial[]>()
  let defaultLookupFailed = false
  if (mcpServer.workspaceId && defaultTargets.length > 0) {
    try {
      defaultPartials = await resolveDefaultPartialsForTools(db, mcpServer.workspaceId, defaultTargets)
    } catch {
      // Match the previous per-tool behavior: a failed partial lookup must not
      // prevent declaration generation or hide keys from inputDefaults.
      defaultLookupFailed = true
    }
  }

  for (const tool of serverTools) {
    const hiddenKeys = new Set(Object.keys((tool.inputDefaults as Record<string, unknown>) || {}))

    if (mcpServer.workspaceId) {
      try {
        const partials = (tool.partialIds as string[] | null)?.length
          ? await resolveOperationPartials(
            db,
            mcpServer.orgId,
            mcpServer.workspaceId,
            tool.partialIds as string[],
            tool.integrationName,
            'action',
            tool.actionName,
            tool.integrationAlias,
          )
          : defaultLookupFailed
            ? await resolveDefaultPartials(db, mcpServer.workspaceId, tool.integrationName, 'action', tool.actionName, tool.integrationAlias)
            : defaultPartials.get(toolInputVisibilityKey(tool)) || []

        for (const partial of partials) {
          const values = (partial.values as Record<string, unknown>) || {}
          for (const key of Object.keys(values)) hiddenKeys.add(key)
        }
      } catch {
        // Deleted or invalid partials should not break declaration generation.
      }
    }

    hiddenByTool.set(toolInputVisibilityKey(tool), hiddenKeys)
  }

  return hiddenByTool
}
