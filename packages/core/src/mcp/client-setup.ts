export const WEAVZ_MCP_CONNECTOR_NAME = 'Weavz MCP Workspace'
export const CHATGPT_APP_URL = 'https://chatgpt.com/plugins'

export function buildWeavzMcpUrl(baseUrl: string): string {
  const base = new URL(baseUrl)
  return `${base.origin}/mcp/weavz`
}

export type ClientWalkthroughStep = {
  title: string
  detail: string
  surface: 'settings' | 'url' | 'oauth' | 'tools' | 'terminal' | 'config' | 'prompt' | 'guide'
  location: string
}

export type ClientSetupInstruction = {
  id: string
  name: string
  kind: 'link' | 'command' | 'prompt' | 'url'
  label: string
  description: string
  value?: string
  href?: string
  guideHref?: string
  launchUrl?: string
  steps?: readonly string[]
  requirement?: string
  featured?: boolean
  /** A reviewable prompt for clients that can configure a local MCP connection. */
  setupPrompt?: string
  walkthrough?: readonly ClientWalkthroughStep[]
  docsHref?: string
}

export function getWeavzClientSetupInstructions(endpoint: string, workspaceName?: string): ClientSetupInstruction[] {
  const serverId = new URL(endpoint).pathname.match(/^\/mcp\/srv_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)?.[1]
  const serverKey = serverId ? `weavz-${serverId}` : 'weavz'
  const shellEndpoint = `'${endpoint.replaceAll("'", "'\\''")}'`
  const genericEndpoint = new URL(endpoint).pathname === '/mcp/weavz'
  const authorize = genericEndpoint ? 'choose a Weavz workspace if asked' : 'authorize this MCP Workspace'
  const setupPrompt = (client: string, configuration?: string) => [
    `Help me connect ${client} to Weavz using remote Streamable HTTP MCP and OAuth.`,
    `Use this exact MCP URL: ${endpoint}`,
    `Name the server ${serverKey}. Inspect the existing MCP configuration first, reading only the non-secret settings needed for this change. Preserve all other MCP servers and settings. If this server name already exists with a different URL, show me the conflict before changing it.`,
    configuration ? `Use these setup instructions as a starting point, checking the installed client's supported syntax first:\n${configuration}` : client === 'OpenCode' ? 'Check the installed OpenCode version and consult https://opencode.ai/docs/mcp-servers/ for that version before proposing a change. Use the version-supported remote MCP and OAuth setup. If this environment does not support it, explain the limitation and stop.' : client === 'Hermes' ? 'Check the installed Hermes version and https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp before proposing a remote HTTP OAuth setup. Check whether Hermes runs locally or on a remote gateway; the browser callback must reach that installation. If the supported flow cannot be completed safely, explain the limitation and stop.' : client === 'OpenClaw' ? 'Check the installed OpenClaw version and https://docs.openclaw.ai/tools/mcp before proposing a remote HTTP OAuth setup. Check the gateway and intended access scope; preserve existing grants and do not widen access without review. If the supported flow cannot be completed safely, explain the limitation and stop.' : `Check this client's current official remote MCP and OAuth setup instructions before proposing a configuration change. If it does not support them, explain the limitation and stop.`,
    'Show me the proposed commands or configuration change for review before applying it. Do not install software or overwrite configuration without my approval.',
    `Start OAuth using the client's supported sign-in flow. Let me complete sign-in and ${authorize} in my own browser. Do not ask me to paste API keys, access tokens, app passwords, or OAuth callback URLs into this chat. Do not read credential stores or print secrets from configuration files.`,
    'Reconnect or reload the client if needed. Verify the connection with an actual MCP tools/list response from this server and report the available tool names. If this session cannot access tools/list, tell me exactly what I still need to do in the client. A saved configuration or copied prompt does not prove a connection.',
    'Do not call app actions or change app data as a connection test. Report configuration saved, OAuth completed, and tools discovered separately; only claim what you observed.',
  ].join('\n\n')

  const claudeSetup = new URL('https://claude.ai/customize/connectors')
  claudeSetup.searchParams.set('modal', 'add-custom-connector')
  claudeSetup.searchParams.set('connectorName', workspaceName ? `Weavz: ${workspaceName}` : WEAVZ_MCP_CONNECTOR_NAME)
  claudeSetup.searchParams.set('connectorUrl', endpoint)

  const instructions: ClientSetupInstruction[] = [
    {
      id: 'claude', name: 'Claude', kind: 'link', label: 'Add to Claude',
      description: 'Give Claude access to the apps in your MCP Workspace.',
      href: claudeSetup.toString(), requirement: 'Requires a Claude account and remote connector availability.',
      steps: ['Select Add to Claude and review the Weavz name and URL.', 'Sign in to Weavz and approve the requested access.', 'Enable Weavz in a Claude chat, then ask it to list your apps.'],
    },
    {
      id: 'chatgpt', name: 'ChatGPT', kind: 'url', label: 'Copy MCP URL',
      description: 'Use your connected apps in a ChatGPT conversation.',
      value: endpoint,
      guideHref: '/connect#chatgpt-setup',
      launchUrl: CHATGPT_APP_URL,
      steps: CHATGPT_CONNECTOR_STEPS,
      requirement: 'Full MCP availability depends on your plan and workspace permissions. ChatGPT Pro custom MCP is read/fetch-only and cannot use the full Weavz offering.',
    },
    {
      id: 'codex', name: 'Codex', kind: 'command', label: 'Copy commands',
      description: 'Use your connected apps from Codex, alongside your coding work.',
      value: `codex mcp add ${serverKey} --url ${shellEndpoint}\ncodex mcp login ${serverKey}`,
      steps: ['Run both commands in a terminal.', 'Complete the browser sign-in and choose a workspace if asked.', 'Check the server with `codex mcp list`, then use it from Codex.'],
    },
    {
      id: 'cursor', name: 'Cursor', kind: 'command', label: 'Copy config',
      description: 'Let Cursor Agent work with the apps in your MCP Workspace.',
      value: JSON.stringify({ mcpServers: { [serverKey]: { type: 'http', url: endpoint } } }, null, 2),
      steps: ['Add the server in `.cursor/mcp.json` in the project, or `~/.cursor/mcp.json` for your user.', 'Open Cursor MCP settings and connect using OAuth.', 'Choose a workspace in the Weavz sign-in flow if asked, then check the available tools.'],
    },
    {
      id: 'claude-code', name: 'Claude Code', kind: 'command', label: 'Copy command',
      description: 'Give Claude Code access to your connected apps while you work.',
      value: `claude mcp add --transport http ${serverKey} ${shellEndpoint}\nclaude mcp login ${serverKey}\nclaude mcp list`,
      steps: ['Run the commands in a terminal opened in the project where you want to use Weavz. The default setup is private and available only in that project.', 'Complete OAuth in the browser and choose a workspace if asked.', 'Start Claude Code in the same project and confirm the Weavz tools are available.'],
    },
    {
      id: 'gemini-cli', name: 'Gemini CLI', kind: 'command', label: 'Copy command',
      description: 'Add Weavz as a remote MCP server in Gemini CLI.',
      value: `gemini mcp add --transport http ${serverKey} ${shellEndpoint}`,
      featured: false,
    },
    {
      id: 'opencode', name: 'OpenCode', kind: 'prompt', label: 'Copy setup prompt',
      description: 'Ask OpenCode to check its installed version and help configure the remote MCP connection.',
      value: setupPrompt('OpenCode'),
      steps: ['Paste the setup prompt into OpenCode.', 'Review the version-appropriate change before applying it.', 'Complete Weavz OAuth and check the available tools.'],
    },
    {
      id: 'vscode-copilot', name: 'VS Code / Copilot', kind: 'link', label: 'Open MCP setup guide',
      description: 'Follow the current VS Code MCP guide to add a remote HTTP server.',
      href: 'https://code.visualstudio.com/docs/agent-customization/mcp-servers',
      featured: false,
      steps: ['In Copilot Chat, open Customizations → MCP Servers.', 'Choose Add Server → HTTP and enter the Weavz URL.', 'Choose a scope, complete OAuth, then verify the server in Copilot Chat.'],
    },
    {
      id: 'hermes', name: 'Hermes', kind: 'prompt', label: 'Copy setup prompt',
      description: 'Ask Hermes to configure the remote MCP connection with your review.',
      value: setupPrompt('Hermes'),
      steps: ['Paste the prompt into Hermes.', 'Review any configuration change before applying it.', 'Complete Weavz OAuth and choose a workspace if asked.'],
    },
    {
      id: 'openclaw', name: 'OpenClaw', kind: 'prompt', label: 'Copy setup prompt',
      description: 'Ask OpenClaw to configure the remote MCP connection with your review.',
      value: setupPrompt('OpenClaw'),
      steps: ['Paste the prompt into OpenClaw.', 'Review any configuration change before applying it.', 'Complete Weavz OAuth and choose a workspace if asked.'],
    },
    {
      id: 'other', name: 'Other HTTP MCP clients', kind: 'url', label: 'Copy MCP URL',
      description: 'Use this URL in a client that supports remote Streamable HTTP MCP and OAuth.',
      value: endpoint,
      requirement: 'The client must support remote HTTP MCP and OAuth.',
      steps: ['Add a remote Streamable HTTP MCP server using the URL below.', 'Start the client’s OAuth sign-in flow and choose a Weavz workspace if asked.', 'Review the tools the client reports after authorization.'],
    },
  ]
  const step = (title: string, detail: string, surface: ClientWalkthroughStep['surface'], location: string): ClientWalkthroughStep => ({ title, detail, surface, location })
  const signIn = step('Sign in to Weavz', `Your client opens Weavz in a browser. Sign in, ${authorize}, and review the requested access before approving. Return to your AI client afterward.`, 'oauth', 'Weavz sign-in → Review access')
  const verify = step('Check your tools in a chat', 'Enable Weavz in a new chat. Ask “List the apps available through Weavz.” Your AI must use a Weavz tool to check. If it cannot, follow the help below.', 'tools', 'New chat → Enable Weavz → Ask about your apps')
  const walkthroughs: Record<string, ClientWalkthroughStep[]> = {
    claude: [
      step('Open Claude’s connector settings', 'Select Add to Claude below. It opens the custom connector form with your Weavz name and URL filled in. Review both before continuing.', 'settings', 'Claude → Settings → Connectors → Add custom connector'),
      signIn,
      verify,
    ],
    chatgpt: [
      step('Open custom MCP setup', 'Open ChatGPT Plugins, then the + menu and Add custom MCP server. If your workspace has the older interface, use Settings → Apps → Create. Your plan and workspace must allow custom MCP servers.', 'settings', 'ChatGPT → Plugins → + → Add custom MCP server'),
      step('Paste your MCP URL', 'Name the server Weavz. Copy the MCP URL below and paste it into the server URL field. Choose OAuth for sign-in if the form asks.', 'url', 'Custom MCP server → Name and HTTPS URL'),
      step('Create your Weavz connection', `Choose OAuth, review and acknowledge the risk warning, then select Create as a plugin. Complete Weavz sign-in, ${authorize}, and approve access before returning to ChatGPT.`, 'oauth', 'OAuth → Review access → Create as a plugin'),
      step('Install and select Weavz', 'Review the discovered tools and install the resulting plugin. Open a new chat, type @, and select Weavz. Ask it to list your available apps using a Weavz tool.', 'tools', 'Install plugin → New chat → @ → Weavz'),
    ],
    codex: [
      step('Ask Codex to help with setup', 'Copy the setup prompt below into a Codex chat that can run local commands. Ask it to inspect your existing MCP settings and show the change for your review. You can use the terminal commands in Advanced instead.', 'prompt', 'Codex chat → Paste setup prompt'),
      signIn,
      step('Check discovery in Codex', 'After sign-in, start a new Codex session if the tools are not visible. Ask it to discover the Weavz tools. The server appearing in codex mcp list confirms configuration only.', 'tools', 'New Codex session → Discover Weavz tools'),
    ],
    cursor: [
      step('Ask Cursor Agent to help', 'Copy the setup prompt below into Cursor Agent in your project. Review its proposed change to .cursor/mcp.json. Existing servers should stay in the file. Advanced also includes the configuration for manual setup.', 'prompt', 'Cursor → Agent → Paste setup prompt'),
      step('Authenticate in MCP settings', 'Open Cursor’s Customize or MCP settings and find your Weavz server. Choose its authentication action to open Weavz sign-in.', 'settings', 'Cursor → Customize / MCP → Weavz → Authenticate'),
      signIn,
      verify,
    ],
    'claude-code': [
      step('Let Claude Code prepare the connection', 'Copy the setup prompt into Claude Code and review the proposed commands. The default setup is private and available only in the current project. Or open Advanced and run the commands in that project’s terminal.', 'prompt', 'Claude Code → Paste setup prompt'),
      signIn,
      step('Check Weavz in Claude Code', 'Open /mcp in Claude Code in the same project and check the server status. Ask Claude to discover the Weavz tools. If they are missing, start a new session and try again.', 'tools', 'Claude Code → /mcp → Weavz tools'),
    ],
    opencode: [
      step('Ask OpenCode to prepare setup', 'Copy the setup prompt into OpenCode. It checks your installed version and current MCP instructions before proposing a configuration change. Review the change before approving it.', 'prompt', 'OpenCode chat → Paste setup prompt'),
      signIn,
      step('Check Weavz tools in OpenCode', 'After sign-in, check the server status in OpenCode and ask it to discover the Weavz tools. If tools are missing, review connection help below.', 'tools', 'OpenCode → MCP servers → Discover tools'),
    ],
    hermes: [step('Ask Hermes to check compatibility', 'Paste the setup prompt into Hermes and review its proposed change. If Hermes runs on a remote gateway, its OAuth callback must be reachable from your browser.', 'prompt', 'Hermes chat → Paste setup prompt'), signIn, verify],
    openclaw: [step('Ask OpenClaw to check compatibility', 'Paste the setup prompt into OpenClaw and review its proposed change, including who can use the connection. Remote gateways may need an accessible OAuth callback.', 'prompt', 'OpenClaw chat → Paste setup prompt'), signIn, verify],
    other: [step('Find your client’s remote MCP settings', 'Check that your client supports Streamable HTTP and OAuth. Add a remote MCP server named Weavz. A client with only local or stdio server support cannot use this URL directly.', 'settings', 'Your AI client → MCP settings → Add remote server'), step('Paste your workspace URL', 'Copy the MCP URL below and paste it into the server URL field. Use OAuth instead of entering an API key or token.', 'url', 'Remote server → URL → OAuth'), signIn, verify],
  }
  const officialDocs: Record<string, string> = {
    chatgpt: 'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt',
    codex: 'https://developers.openai.com/codex/mcp/',
    cursor: 'https://cursor.com/docs/mcp',
    'claude-code': 'https://code.claude.com/docs/en/mcp',
    opencode: 'https://opencode.ai/docs/mcp-servers',
    hermes: 'https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp',
    openclaw: 'https://docs.openclaw.ai/tools/mcp',
  }
  return instructions.map(instruction => {
    const canPrepareSetup = ['codex', 'cursor', 'claude-code', 'opencode', 'hermes', 'openclaw'].includes(instruction.id)
    const prompt = canPrepareSetup ? setupPrompt(instruction.name, instruction.kind === 'command' ? instruction.value : undefined) : undefined
    return {
      ...instruction,
      ...(instruction.kind === 'prompt' ? { value: prompt } : {}),
      setupPrompt: prompt,
      walkthrough: walkthroughs[instruction.id],
      docsHref: officialDocs[instruction.id],
      steps: instruction.steps?.map(value => genericEndpoint ? value : value.replace(/choose a workspace if asked/gi, 'authorize this MCP Workspace')),
    }
  })
}

export const CHATGPT_CONNECTOR_STEPS = [
  'Open ChatGPT Plugins, then use the + menu and choose Add custom MCP server.',
  'Enter the Weavz connector name and HTTPS endpoint.',
  'Choose OAuth, acknowledge the tool risks, and select Create as a plugin. Complete Weavz sign-in and choose a workspace if asked.',
  'Review the discovered tools and install the resulting plugin. In a new chat, type @ and select Weavz.',
  'If your workspace uses the legacy Settings → Apps → Create flow, use Scan Tools, complete OAuth, then select Create.',
] as const
