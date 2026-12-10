import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import ts from 'typescript'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildWeavzMcpUrl, getWeavzClientSetupInstructions } from '../../../packages/core/src/mcp/client-setup'

afterEach(() => vi.unstubAllGlobals())

function actualSetupCallback(name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/components/weavz-client-setup.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('weavz-client-setup.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let callback: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) callback = node
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!callback) throw new Error(`Missing client setup callback: ${name}`)
  const compiled = ts.transpileModule(`(${callback.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as (...args: any[]) => unknown
}

describe('shared hosted MCP client setup', () => {
  it('builds a stable resource path from a caller-supplied dashboard or website base', () => {
    expect(buildWeavzMcpUrl('https://platform.weavz.io/')).toBe('https://platform.weavz.io/mcp/weavz')
    expect(buildWeavzMcpUrl('http://localhost:3000/api')).toBe('http://localhost:3000/mcp/weavz')
  })

  it('keeps the nine featured instructions and their commands on one shared endpoint', () => {
    const instructions = getWeavzClientSetupInstructions('https://fixture.example/mcp/weavz')
    expect(instructions.filter((item) => item.featured !== false)).toHaveLength(9)
    expect(instructions.find((item) => item.id === 'codex')?.value).toContain('codex mcp login weavz')
    expect(instructions.find((item) => item.id === 'codex')?.value).toContain('https://fixture.example/mcp/weavz')
    expect(instructions.find((item) => item.id === 'claude')?.href).toContain(encodeURIComponent('https://fixture.example/mcp/weavz'))
    expect(instructions.find((item) => item.id === 'chatgpt')?.requirement).toContain('plan')
    expect(instructions.find((item) => item.id === 'other')?.requirement).toContain('OAuth')
    expect(instructions.find((item) => item.id === 'claude-code')?.steps?.join(' ')).toContain('choose a workspace if asked')
  })

  it('documents current ChatGPT custom MCP setup separately from the legacy Apps flow', () => {
    const chatgpt = getWeavzClientSetupInstructions('https://fixture.example/mcp/weavz').find(client => client.id === 'chatgpt')!
    expect(chatgpt.launchUrl).toBe('https://chatgpt.com/plugins')
    expect(chatgpt.docsHref).toBe('https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt')
    expect(chatgpt.steps![0]).toContain('Plugins')
    expect(chatgpt.steps!.join(' ')).toContain('Create as a plugin')
    expect(chatgpt.steps!.join(' ')).toContain('install the resulting plugin')
    expect(chatgpt.steps!.join(' ')).toContain('type @ and select Weavz')
    expect(chatgpt.steps!.at(-1)).toContain('legacy Settings → Apps → Create')
    expect(chatgpt.steps!.at(-1)).toContain('Scan Tools')
    expect(chatgpt.walkthrough!.map(step => step.detail).join(' ')).toContain('Create as a plugin')
    expect(chatgpt.walkthrough!.at(-1)!.detail).toContain('install the resulting plugin')
    expect(chatgpt.walkthrough!.at(-1)!.detail).toContain('type @, and select Weavz')
    expect(chatgpt.steps!.join(' ')).not.toContain('OpenAI-approved')
  })

  it('keeps different workspace connections distinct and quotes copied shell URLs literally', () => {
    const id = '550e8400-e29b-41d4-a716-446655440001'
    const endpoint = `https://fixture.example/mcp/srv_${id}`
    const clients = getWeavzClientSetupInstructions(endpoint, 'Support team')
    expect(clients.find(client => client.id === 'codex')?.value).toContain(`codex mcp login weavz-${id}`)
    expect(JSON.parse(clients.find(client => client.id === 'cursor')!.value!).mcpServers[`weavz-${id}`].url).toBe(endpoint)
    expect(clients.find(client => client.id === 'opencode')!.value).toContain(`Use this exact MCP URL: ${endpoint}`)
    expect(new URL(clients.find(client => client.id === 'claude')!.href!).searchParams.get('connectorName')).toBe('Weavz: Support team')
    const literal = "https://fixture.example/mcp/weavz?q=it's&note=$(printf altered)"
    const command = getWeavzClientSetupInstructions(literal).find(client => client.id === 'codex')!.value!
    const output = execFileSync('/bin/sh', ['-c', 'codex() { printf "%s\\n" "$@"; }\n' + command], { encoding: 'utf8' })
    expect(output.split('\n')).toContain(literal)
  })

  it('gives agent clients reviewable prompts without claiming configuration proves connection', () => {
    const endpoint = 'https://fixture.example/mcp/srv_550e8400-e29b-41d4-a716-446655440001'
    const clients = getWeavzClientSetupInstructions(endpoint, 'Support team')
    for (const id of ['codex', 'cursor', 'claude-code', 'opencode', 'hermes', 'openclaw']) {
      const prompt = clients.find(client => client.id === id)!.setupPrompt!
      expect(prompt).toContain(`Use this exact MCP URL: ${endpoint}`)
      expect(prompt).toContain('Name the server weavz-550e8400-e29b-41d4-a716-446655440001')
      expect(prompt).toContain('Preserve all other MCP servers and settings')
      expect(prompt).toContain('different URL')
      expect(prompt).toContain('for review before applying')
      expect(prompt).toContain('authorize this MCP Workspace')
      expect(prompt).not.toContain('choose a Weavz workspace')
      expect(prompt).toContain('actual MCP tools/list response')
      expect(prompt).toContain('If this session cannot access tools/list')
      expect(prompt).toContain('Do not ask me to paste API keys')
      expect(prompt).toContain('Do not call app actions or change app data')
      expect(prompt).toContain('Report configuration saved, OAuth completed, and tools discovered separately')
    }
    for (const id of ['claude', 'chatgpt', 'other']) {
      expect(clients.find(client => client.id === id)!.setupPrompt).toBeUndefined()
    }
    expect(clients.find(client => client.id === 'codex')!.setupPrompt).toContain('codex mcp login weavz-')
    expect(clients.find(client => client.id === 'cursor')!.setupPrompt).toContain('"mcpServers"')
    expect(clients.find(client => client.id === 'hermes')!.value).toBe(clients.find(client => client.id === 'hermes')!.setupPrompt)
    expect(clients.find(client => client.id === 'hermes')!.setupPrompt).toContain('remote gateway')
    expect(clients.find(client => client.id === 'hermes')!.docsHref).toBe('https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp')
    expect(clients.find(client => client.id === 'openclaw')!.setupPrompt).toContain('preserve existing grants')
    expect(clients.find(client => client.id === 'openclaw')!.docsHref).toBe('https://docs.openclaw.ai/tools/mcp')
  })

  it('keeps generic authorization choice and complete numbered guidance for each featured client', () => {
    const clients = getWeavzClientSetupInstructions('https://fixture.example/mcp/weavz')
    expect(clients.find(client => client.id === 'codex')!.setupPrompt).toContain('choose a Weavz workspace if asked')
    for (const client of clients.filter(client => client.featured !== false)) {
      expect(client.walkthrough!.length).toBeGreaterThanOrEqual(3)
      expect(client.walkthrough!.some(step => step.surface === 'oauth')).toBe(true)
      expect(client.walkthrough!.at(-1)!.surface).toBe('tools')
      for (const step of client.walkthrough!) {
        expect(step.title.length).toBeGreaterThan(5)
        expect(step.detail.length).toBeGreaterThan(30)
        expect(step.location.length).toBeGreaterThan(5)
      }
    }
  })

  it('provides one version-aware OpenCode setup prompt', () => {
    const clients = getWeavzClientSetupInstructions('https://fixture.example/mcp/weavz')
    const opencode = clients.find(item => item.id === 'opencode')!
    expect(clients.filter(item => item.name.startsWith('OpenCode'))).toHaveLength(1)
    expect(opencode.name).toBe('OpenCode')
    expect(opencode.kind).toBe('prompt')
    expect(opencode.label).toBe('Copy setup prompt')
    expect(opencode.value).toContain('installed OpenCode version')
    expect(opencode.value).toContain('https://opencode.ai/docs/mcp-servers/')
    expect(opencode.value).toContain('https://fixture.example/mcp/weavz')
    expect(opencode.walkthrough!.map(step => step.detail).join(' ')).not.toContain('OpenCode 2.x')
  })

  it('uses the installed Claude Code OAuth login command after adding a remote HTTP server', () => {
    const claudeCode = getWeavzClientSetupInstructions('https://fixture.example/mcp/weavz').find((item) => item.id === 'claude-code')!
    expect(claudeCode.value).toContain("claude mcp add --transport http weavz 'https://fixture.example/mcp/weavz'")
    expect(claudeCode.value).toContain('claude mcp login weavz')
    expect(claudeCode.value).toContain('claude mcp list')
    expect(claudeCode.steps?.join(' ')).toContain('only in that project')
    expect(claudeCode.walkthrough?.map(step => step.detail).join(' ')).toContain('same project')
  })
})

describe('dashboard inline client setup markup', () => {
  let renderSetup: (endpoint: string) => string
  let renderWorkspace: (workspace: unknown) => string
  beforeAll(async () => {
    const dashboard = new URL('../../../dashboard/', import.meta.url).pathname
    const output = await build({
      stdin: { contents: `import { createElement } from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; import { WeavzClientSetup, WorkspaceClientSetup } from './src/components/weavz-client-setup'; export const renderSetup = endpoint => renderToStaticMarkup(createElement(WeavzClientSetup, { endpoint })); export const renderWorkspace = workspace => renderToStaticMarkup(createElement(WorkspaceClientSetup, { workspace }));`, resolveDir: dashboard, loader: 'tsx' },
      alias: { '@': `${dashboard}src`, '@weavz/core/mcp/client-setup': new URL('../../../packages/core/src/mcp/client-setup.ts', import.meta.url).pathname }, bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent',
    })
    const fixture = { exports: {} as { renderSetup: (endpoint: string) => string; renderWorkspace: (workspace: unknown) => string } }
    new Function('require', 'exports', 'module', output.outputFiles[0].text)(createRequire(`${dashboard}package.json`), fixture.exports, fixture)
    renderSetup = fixture.exports.renderSetup
    renderWorkspace = fixture.exports.renderWorkspace
  })

  it('renders a selectable client flow, stable URL, conditional workspace choice, and no completion claim', () => {
    const markup = renderSetup('https://fixture.example/mcp/weavz')
    expect(markup).toContain('AI client')
    expect(markup).toContain('Claude')
    expect(markup).toContain('https://fixture.example/mcp/weavz')
    expect(markup).toContain('Connect your AI')
    expect(markup).toContain('aria-pressed="true"')
    expect(markup).not.toContain('<select')
    expect(markup).toContain('Your AI client uses the workspace you authorize')
    expect(markup).toContain('does not confirm the client is connected')
    expect(markup).not.toContain('https://weavz.io/connect')
    expect(markup).toContain('/brands/hermes.svg')
    expect(markup).toContain('/brands/openclaw.svg')
    expect(markup).not.toContain('OpenCode 1.x')
    expect(markup).not.toContain('OpenCode 2.x')
  })

  it('renders honest guidance with accessible step controls and connection recovery', () => {
    const markup = renderSetup('https://fixture.example/mcp/weavz')
    expect(markup).toContain('Walkthrough')
    expect(markup).toContain('Follow along in Claude.')
    expect(markup).toContain('aria-current="step"')
    expect(markup).toContain('Next step')
    expect(markup).toContain('Setup detail')
    expect(markup).toContain('>guided<')
    expect(markup).toContain('>advanced<')
    expect(markup).toContain('Sign-in did not finish?')
    expect(markup).not.toContain('<video')
    expect(markup).not.toContain('Connected successfully')
  })

  it('keeps unavailable and bearer-only workspaces out of OAuth guidance', () => {
    expect(renderWorkspace({ name: 'Unavailable' })).toContain('MCP endpoint is unavailable')
    const bearer = renderWorkspace({ name: 'Token workspace', mcpServer: { id: 'server-fixture', authMode: 'bearer', mcpEndpoint: 'https://fixture.example/mcp/srv_fixture' } })
    expect(bearer).toContain('uses access tokens')
    expect(bearer).toContain('/mcp-servers/server-fixture')
    expect(bearer).not.toContain('Add to Claude')
    expect(bearer).not.toContain('Copy setup prompt')
  })

  it('records setup information only after a successful copy', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    const remember = vi.fn(), setCopied = vi.fn()
    const identity = { userId: 'fixture-user', orgId: 'fixture-project' }
    const copy = actualSetupCallback('copy', { activeClientRef: { current: 'codex' }, copyRequest: { current: 0 }, setCopied, setCopyError: vi.fn(), workspaceId: 'fixture-workspace', identity, selected: { id: 'codex', name: 'Codex' }, writeClientGuideProgress: remember })
    await copy('fixture setup')
    expect(setCopied).toHaveBeenLastCalledWith(true)
    expect(remember).toHaveBeenCalledExactlyOnceWith(identity, 'fixture-workspace', { clientId: 'codex', clientName: 'Codex' })
  })

  it('does not show stale clipboard success after the user changes clients', async () => {
    let resolveWrite!: () => void
    const writeText = vi.fn(() => new Promise<void>((resolve) => { resolveWrite = resolve }))
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const activeClientRef = { current: 'claude' }
    const copyRequest = { current: 0 }
    const setCopied = vi.fn(), setCopyError = vi.fn()
    const copy = actualSetupCallback('copy', { activeClientRef, copyRequest, setCopied, setCopyError })
    const pending = copy('setup text') as Promise<void>
    activeClientRef.current = 'codex'
    copyRequest.current += 1
    resolveWrite()
    await pending
    expect(writeText).toHaveBeenCalledExactlyOnceWith('setup text')
    expect(setCopied).toHaveBeenCalledExactlyOnceWith(false)
    expect(setCopyError).toHaveBeenCalledExactlyOnceWith(false)
  })
})

describe('website MCP client install grid', () => {
  it('renders one OpenCode card and a compact action for other clients', async () => {
    const website = new URL('../../../website/', import.meta.url).pathname
    const output = await build({
      stdin: {
        contents: `import { createElement } from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; import { ClientInstallGrid } from './src/components/connect/client-install-grid'; export const renderGrid = () => renderToStaticMarkup(createElement(ClientInstallGrid));`,
        resolveDir: website,
        loader: 'tsx',
      },
      alias: {
        '@': `${website}src`,
        '@weavz/core/mcp/client-setup': new URL('../../../packages/core/src/mcp/client-setup.ts', import.meta.url).pathname,
      },
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'node',
      packages: 'external',
      jsx: 'automatic',
      logLevel: 'silent',
    })
    const fixture = { exports: {} as { renderGrid: () => string } }
    new Function('require', 'exports', 'module', output.outputFiles[0].text)(
      createRequire(`${website}package.json`), fixture.exports, fixture,
    )

    const markup = fixture.exports.renderGrid()
    expect(markup.match(/<li\b/g)).toHaveLength(8)
    expect(markup.match(/data-brand-icon="opencode"/g)).toHaveLength(1)
    expect(markup).not.toContain('OpenCode 1.x')
    expect(markup).not.toContain('OpenCode 2.x')
    for (const client of ['Codex', 'Claude Code', 'OpenCode', 'Hermes', 'OpenClaw']) {
      expect(markup).toContain(`Copy setup prompt for ${client}`)
    }
    expect(markup).toContain('Using another MCP client?')
    expect(markup).toContain('Copy MCP URL')
    expect(markup).toContain('/brands/hermes.svg')
    expect(markup).toContain('/brands/openclaw.svg')
    expect(markup).not.toContain('undefined')
  })
})
