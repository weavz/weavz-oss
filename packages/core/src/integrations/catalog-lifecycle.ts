/** Retired from new setup; existing aliases and execution remain supported. */
export const RETIRED_INTEGRATIONS: Readonly<Record<string, { reason: string; replacement?: string }>> = {
  'agent-local-browser-control': { reason: 'This experimental local browser integration is no longer offered for new setups.', replacement: 'agent-browser' },
  'local-computer-control': { reason: 'This experimental local computer integration is no longer offered for new setups.' },
  'local-computer-control-agent': { reason: 'This experimental local desktop agent is no longer offered for new setups.' },
  'weavz-dynamic-dashboard': { reason: 'This experimental dashboard integration is no longer offered for new setups.' },
  'data-transformer': { reason: 'Reshape data directly in Code Mode or the Sandbox.', replacement: 'advanced-code' },
  datetime: { reason: 'Use date and time functions directly in Code Mode or the Sandbox.', replacement: 'advanced-code' },
  'hash-encode': { reason: 'Use encoding and hashing libraries in the Sandbox.', replacement: 'advanced-code' },
  code: { reason: 'Use Code Mode for lightweight composition or the Sandbox for code execution.', replacement: 'advanced-code' },
  'sequential-thinking': { reason: 'Keep reasoning in your agent and persist useful outputs in files or state.', replacement: 'agent-scratchpad' },
}

export function isRetiredIntegration(name: string): boolean {
  return getIntegrationRetirement(name) !== undefined
}

export function getIntegrationRetirement(name: string): { reason: string; replacement?: string } | undefined {
  const canonical = name === 'agent-local-computer-control' ? 'local-computer-control'
    : name === 'agent-local-computer-ai' ? 'local-computer-control-agent' : name
  return Object.hasOwn(RETIRED_INTEGRATIONS, canonical) ? RETIRED_INTEGRATIONS[canonical] : undefined
}
