import type { McpServerSettings } from '@weavz/core/db'

export const CODE_MODE_SANDBOX_TIMEOUT_MS = 300_000
export const CODE_MODE_APPROVAL_WAIT_SECONDS_MAX = 60
export const CONNECTOR_CODE_MODE_APPROVAL_WAIT_SECONDS_DEFAULT = 30

type RecordLike = Record<string, unknown>

function isRecord(value: unknown): value is RecordLike {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeStoredApprovalWaitSeconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.max(0, Math.min(CODE_MODE_APPROVAL_WAIT_SECONDS_MAX, Math.trunc(value)))
}

function normalizeMcpAppEnabled(root: RecordLike): boolean {
  const mcpApp = isRecord(root.mcpApp) ? root.mcpApp : {}
  const connector = isRecord(root.connector) ? root.connector : {}
  return mcpApp.enabled === true || connector.enabled === true
}

export function normalizeMcpServerSettings(settings: unknown): McpServerSettings {
  const root = isRecord(settings) ? settings : {}
  const codeMode = isRecord(root.codeMode) ? root.codeMode : {}

  return {
    codeMode: {
      approvalWaitSeconds: normalizeStoredApprovalWaitSeconds(codeMode.approvalWaitSeconds),
    },
    mcpApp: {
      enabled: normalizeMcpAppEnabled(root),
    },
  }
}

function preserveExistingConnector(settings: McpServerSettings, existingConnector: RecordLike | undefined): McpServerSettings {
  if (!existingConnector) return settings
  return {
    ...settings,
    connector: {
      enabled: existingConnector.enabled === true,
      provider: typeof existingConnector.provider === 'string' ? existingConnector.provider : undefined,
    },
  }
}

export function mergeMcpServerSettings(existing: unknown, patch: McpServerSettings | undefined): McpServerSettings {
  const normalized = normalizeMcpServerSettings(existing)
  const existingRoot = isRecord(existing) ? existing : {}
  const existingConnector = isRecord(existingRoot.connector) ? existingRoot.connector : undefined
  if (!patch) return preserveExistingConnector(normalized, existingConnector)

  const next: McpServerSettings = {
    ...normalized,
    codeMode: {
      ...normalized.codeMode,
      ...(patch.codeMode || {}),
    },
    mcpApp: {
      ...normalized.mcpApp,
      ...(patch.mcpApp || {}),
    },
  }
  const merged = normalizeMcpServerSettings(next)
  return preserveExistingConnector(merged, existingConnector)
}

export function parseCodeModeApprovalWaitOverride(value: unknown): { ok: true; value?: number } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return { ok: false, error: 'waitForApprovalSeconds must be an integer number of seconds.' }
  }
  if (value < 0 || value > CODE_MODE_APPROVAL_WAIT_SECONDS_MAX) {
    return { ok: false, error: `waitForApprovalSeconds must be between 0 and ${CODE_MODE_APPROVAL_WAIT_SECONDS_MAX}.` }
  }
  return { ok: true, value }
}

export function resolveCodeModeApprovalWaitSeconds(settings: unknown, override?: number): number {
  if (override !== undefined) return override
  const root = isRecord(settings) ? settings : {}
  const codeMode = isRecord(root.codeMode) ? root.codeMode : {}
  const normalized = normalizeMcpServerSettings(settings).codeMode?.approvalWaitSeconds || 0
  if (typeof codeMode.approvalWaitSeconds === 'number') return normalized

  const connector = isRecord(root.connector) ? root.connector : {}
  if (connector.enabled === true) return CONNECTOR_CODE_MODE_APPROVAL_WAIT_SECONDS_DEFAULT
  return normalized
}
