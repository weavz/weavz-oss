import { describe, expect, it } from 'vitest'
import { mcpTestingSucceeded } from '../../../dashboard/src/lib/mcp-testing-result'

describe('MCP Testing result status', () => {
  it('reports JSON-RPC and tool errors even when HTTP succeeds', () => {
    expect(mcpTestingSucceeded({ jsonrpc: '2.0', error: { code: -32601, message: 'Method not found' } })).toBe(false)
    expect(mcpTestingSucceeded({ jsonrpc: '2.0', result: { isError: true, content: [{ type: 'text', text: 'Tool failed' }] } })).toBe(false)
  })
  it('does not mistake successful output or a notification for failure', () => {
    expect(mcpTestingSucceeded({ jsonrpc: '2.0', result: { tools: [] } })).toBe(true)
    expect(mcpTestingSucceeded({ result: { isError: false, content: [] } })).toBe(true)
    expect(mcpTestingSucceeded(null)).toBe(true)
  })
})
