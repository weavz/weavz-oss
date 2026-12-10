/** JSON-RPC can report failure in a successful HTTP response. */
export function mcpTestingSucceeded(response: unknown): boolean {
  if (!response || typeof response !== 'object') return true
  const envelope = response as Record<string, unknown>
  if (envelope.error != null) return false
  const result = envelope.result
  return !(result && typeof result === 'object' && (result as Record<string, unknown>).isError === true)
}
