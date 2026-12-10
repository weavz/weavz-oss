import { createSandboxClient, type SandboxClient } from '@weavz/core/sandbox'
import type { RuntimeConfig } from '@weavz/core/providers'

const ADVANCED_SANDBOX_INTERNAL_URL = 'https://weavz-sandbox.internal'
const MCP_SANDBOX_INTERNAL_URL = 'https://weavz-mcp-sandbox.internal'

export function createAdvancedSandboxClient(config: RuntimeConfig): SandboxClient | null {
  return createSandboxClient(
    config.sandboxWorkerUrl,
    config.sandboxWorkerSecret,
    config.sandboxWorkerBinding,
    ADVANCED_SANDBOX_INTERNAL_URL,
  )
}

export function createMcpSandboxClient(config: RuntimeConfig): SandboxClient | null {
  return createSandboxClient(
    config.mcpSandboxWorkerUrl,
    config.mcpSandboxWorkerSecret || config.sandboxWorkerSecret,
    config.mcpSandboxWorkerBinding,
    MCP_SANDBOX_INTERNAL_URL,
  )
}

export function createCodeModeSandboxClient(config: RuntimeConfig): SandboxClient | null {
  return createMcpSandboxClient(config)
}

export function hasMcpSandboxConfig(config: RuntimeConfig): boolean {
  return !!(
    config.mcpSandboxWorkerUrl ||
    config.mcpSandboxWorkerSecret ||
    config.mcpSandboxWorkerBinding
  )
}

export function hasMcpSandboxEndpoint(config: RuntimeConfig): boolean {
  return !!(config.mcpSandboxWorkerUrl || config.mcpSandboxWorkerBinding)
}

export function hasAnyCodeModeSandboxConfig(config: RuntimeConfig): boolean {
  return hasMcpSandboxConfig(config)
}

export function hasAdvancedSandboxConfig(config: RuntimeConfig): boolean {
  return !!(
    config.sandboxWorkerUrl ||
    config.sandboxWorkerSecret ||
    config.sandboxWorkerBinding
  )
}
