import { runInNewContext, Script } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MCP_APP_BRIDGE_SOURCE } from '../../src/lib/mcp/app-bridge'
import { buildWeavzMcpAppUiMeta, claudeMcpContentDomain, renderWeavzMcpAppHtml } from '../../src/lib/mcp/app-ui'
import { buildDynamicDashboardResource } from '../../src/lib/mcp/dynamic-dashboard-ui'

function host() {
  const listeners = new Set<(event: any) => void>()
  const sent: any[] = []
  const parent = { postMessage: (message: any) => sent.push(message) }
  const root = { setAttribute: vi.fn(), style: { setProperty: vi.fn(), colorScheme: '' } }
  const context: Record<string, any> = {
    window: { parent, addEventListener: (_name: string, listener: any) => listeners.add(listener), removeEventListener: (_name: string, listener: any) => listeners.delete(listener) },
    document: { documentElement: root }, setTimeout, clearTimeout, URL,
  }
  runInNewContext(MCP_APP_BRIDGE_SOURCE, context)
  const onToolResult = vi.fn()
  const onHostContext = vi.fn(context.applyWeavzMcpHostContext)
  const onTeardown = vi.fn()
  const bridge = context.createWeavzMcpAppBridge({ onToolResult, onHostContext, onTeardown })
  const send = (data: any, source: any = parent) => { for (const listener of listeners) listener({ data, source }) }
  const connect = async (capabilities: any = { serverTools: {}, openLinks: {} }) => {
    const ready = bridge.connect()
    send({ jsonrpc: '2.0', id: sent.at(-1).id, result: { protocolVersion: '2026-01-26', hostCapabilities: capabilities, hostContext: { theme: 'light', styles: { variables: { '--color-text-primary': '#111', invalid: 'ignored' } } } } })
    await ready
  }
  return { bridge, send, sent, connect, root, listeners, onToolResult, onHostContext, onTeardown }
}

afterEach(() => vi.useRealTimers())

describe('portable MCP Apps bridge', () => {
  it('selects host-specific sandbox metadata without imposing a Claude domain on other clients', async () => {
    const config = { publicUrl: 'https://platform.example.test', dashboardUrl: 'https://dashboard.example.test' } as any
    const serverUrl = 'https://platform.example.test/mcp/srv_550e8400-e29b-41d4-a716-446655440001'
    expect((await buildWeavzMcpAppUiMeta(config, { provider: 'chatgpt', serverUrl })).domain).toBe('https://platform.example.test')
    expect((await buildWeavzMcpAppUiMeta(config, { provider: 'claude', serverUrl })).domain).toBe(await claudeMcpContentDomain(serverUrl))
    expect(await buildWeavzMcpAppUiMeta(config)).not.toHaveProperty('domain')
    expect(await buildWeavzMcpAppUiMeta(config, { provider: 'custom' })).not.toHaveProperty('domain')
  })
  it('accepts initialization and tool results only from its parent window', async () => {
    const fixture = host()
    const ready = fixture.bridge.connect()
    const response = { jsonrpc: '2.0', id: fixture.sent[0].id, result: { protocolVersion: '2026-01-26', hostCapabilities: { serverTools: {} } } }
    fixture.send(response, {})
    expect(fixture.sent).toHaveLength(1)
    fixture.send(response)
    await ready
    expect(fixture.sent.at(-1).method).toBe('ui/notifications/initialized')
    const result = { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { workspace: { id: 'workspace' } } } }
    fixture.send(result, {})
    expect(fixture.onToolResult).not.toHaveBeenCalled()
    fixture.send(result)
    expect(fixture.onToolResult).toHaveBeenCalledWith(result.params)
    fixture.bridge.close()
  })

  it('uses negotiated capabilities, applies host themes and clears request timers after responses', async () => {
    vi.useFakeTimers()
    const fixture = host()
    await fixture.connect()
    expect(fixture.root.setAttribute).toHaveBeenCalledWith('data-theme', 'light')
    expect(fixture.root.style.setProperty).toHaveBeenCalledWith('--color-text-primary', '#111')
    expect(fixture.root.style.setProperty).toHaveBeenCalledTimes(1)
    const call = fixture.bridge.callTool('weavz_open_app', {})
    const message = fixture.sent.at(-1)
    expect(message.method).toBe('tools/call')
    fixture.send({ jsonrpc: '2.0', id: message.id, result: { structuredContent: { connectedCount: 1 } } })
    await expect(call).resolves.toMatchObject({ structuredContent: { connectedCount: 1 } })
    expect(vi.getTimerCount()).toBe(0)
    fixture.send({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'dark' } })
    expect(fixture.root.style.colorScheme).toBe('dark')
    fixture.bridge.close()
  })

  it('reports unavailable host controls and unsafe links without sending tool calls', async () => {
    const fixture = host()
    await fixture.connect({})
    const sent = fixture.sent.length
    await expect(fixture.bridge.callTool('weavz_open_app', {})).rejects.toThrow('dashboard')
    await expect(fixture.bridge.openLink('https://weavz.io')).rejects.toThrow('Copy the URL')
    await expect(fixture.bridge.openLink('javascript:alert(1)')).rejects.toThrow('HTTPS or HTTP')
    expect(fixture.sent).toHaveLength(sent)
    fixture.bridge.close()
  })

  it('acknowledges teardown and rejects pending requests before removing its listener', async () => {
    vi.useFakeTimers()
    const fixture = host()
    await fixture.connect()
    const pending = expect(fixture.bridge.callTool('weavz_open_app', {})).rejects.toThrow('closed')
    fixture.send({ jsonrpc: '2.0', id: 'teardown', method: 'ui/resource-teardown', params: { reason: 'close' } })
    await pending
    expect(fixture.sent.at(-1)).toMatchObject({ id: 'teardown', result: {} })
    expect(fixture.onTeardown).toHaveBeenCalledOnce()
    expect(fixture.listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    await expect(fixture.bridge.callTool('weavz_open_app', {})).rejects.toThrow()
  })

  it('bounds initialization failures instead of waiting indefinitely', async () => {
    vi.useFakeTimers()
    const fixture = host()
    const failed = expect(fixture.bridge.connect()).rejects.toThrow('browser')
    await vi.advanceTimersByTimeAsync(15000)
    await failed
    fixture.bridge.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ships syntactically valid standard bridges in connector, presentation and dynamic dashboard resources', async () => {
    const config = { publicUrl: 'https://platform.example.test', dashboardUrl: 'https://dashboard.example.test' } as any
    const pages = [renderWeavzMcpAppHtml(config), renderWeavzMcpAppHtml(config, undefined, { presentationOnly: true }), (await buildDynamicDashboardResource(config)).text]
    for (const html of pages) {
      expect(html).toContain('event.source !== parent')
      expect(html).toContain('ui/notifications/tool-result')
      expect(html).toContain('ui/notifications/host-context-changed')
      expect(html).toContain('ui/resource-teardown')
      const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]
      expect(() => new Script(script)).not.toThrow()
    }
    expect(pages[2]).toContain('onToolResult: result => render(')
  })
})
