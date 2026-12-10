import { dashboardUrls } from './app-tools'
import { and, eq } from 'drizzle-orm'
import { workspaces, type Database, type McpServer } from '@weavz/core/db'
import type { Runtime } from '@weavz/core/providers'
import { getIntegrationMetadata } from '@weavz/core/integrations'
import { buildWeavzMcpAppUiMeta } from './app-ui'
import { MCP_APP_BRIDGE_SOURCE } from './app-bridge'
import { openaiPublicResourceUrl, loadPublicServerTools } from './public-profile'

export const PUBLIC_APP_URI = 'ui://weavz/public-connector-v1.html'
export function publicAppTool() {
  return {
    name: 'weavz_open_app', title: 'Open Weavz',
    description: 'Show the current MCP workspace and its configured operations available in this connector. Includes links to Skills, human approvals and app setup. Does not connect apps, run actions, or change permissions.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    securitySchemes: [{ type: 'oauth2', scopes: ['mcp:tools'] }],
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
    _meta: { ui: { resourceUri: PUBLIC_APP_URI, visibility: ['model', 'app'] },
      'openai/outputTemplate': PUBLIC_APP_URI, 'openai/widgetAccessible': true },
  }
}

export async function publicAppState(db: Database, runtime: Runtime, server: McpServer) {
  const available = await loadPublicServerTools(db, server)
  const [workspace] = server.workspaceId ? await db.select({ name: workspaces.name }).from(workspaces)
    .where(and(eq(workspaces.id, server.workspaceId), eq(workspaces.orgId, server.orgId))).limit(1) : []
  const groups = new Map<string, { alias: string; name: string; operations: number }>()
  for (const tool of available) {
    const current = groups.get(tool.integrationAlias)
    if (current) { current.operations++; continue }
    const meta = await getIntegrationMetadata(tool.integrationName)
    groups.set(tool.integrationAlias, { alias: tool.integrationAlias, name: meta?.displayName || tool.integrationName, operations: 1 })
  }
  const base = (runtime.config.dashboardUrl || runtime.config.publicUrl).replace(/\/$/, '')
  const urls = dashboardUrls(runtime, server)
  return { workspaceName: workspace?.name || server.name, integrations: [...groups.values()],
    operationCount: available.length, dashboardUrl: urls.connectionsUrl, skillsUrl: urls.skillsUrl,
    approvalsUrl: urls.approvalsUrl, logoUrl: `${base}/weavz-mark.svg`,
    notice: 'This connector exposes selected app operations individually. Writes require confirmation in Weavz. Code execution, generic API requests, money transfers and investment trading are unavailable here.' }
}

// Host-native type, spacing and colors with a quiet Weavz copper accent. One readable
// list rather than a second dashboard; narrow embeds retain the same information.
export function renderPublicAppHtml(initialState: Record<string, unknown>) {
  const boot = JSON.stringify(initialState).replace(/</g, '\\u003c')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{color-scheme:light dark;--bg:var(--color-background-primary,#fff);--fg:var(--color-text-primary,#262320);--muted:var(--color-text-secondary,#68615d);--line:var(--color-border-primary,#ded8d3);--accent:#a84f26;font-family:var(--font-sans,system-ui,sans-serif)}
:root[data-theme=dark]{--bg:var(--color-background-primary,#191715);--fg:var(--color-text-primary,#f5f1ed);--muted:var(--color-text-secondary,#c4b8af);--line:var(--color-border-primary,#4a4039);--accent:#f1a578}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg)}main{max-width:760px;padding:24px;margin:auto}header{display:flex;gap:14px;align-items:center;margin-bottom:26px}.mark{width:38px;height:38px;flex:none;color:var(--accent)}h1{font-size:23px;letter-spacing:-.6px;margin:0;overflow-wrap:anywhere}h2{font-size:15px;margin:0 0 12px}p{font-size:14px;line-height:1.6;margin:8px 0;color:var(--muted)}.subtitle{margin:3px 0 0}ul{list-style:none;padding:0;margin:0 0 24px}li{display:flex;justify-content:space-between;gap:18px;border-bottom:1px solid var(--line);padding:14px 0}.alias{font-size:13px;color:var(--muted);overflow-wrap:anywhere}.count{color:var(--muted);font-size:13px;white-space:nowrap;padding-top:3px}nav{display:flex;gap:10px;flex-wrap:wrap;margin:20px 0}a,button{font:inherit;font-size:13px;border:1px solid var(--line);border-radius:7px;padding:9px 12px;color:var(--fg);background:transparent;text-decoration:none;cursor:pointer}a:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}button:disabled{cursor:wait;opacity:.6}.note{border-left:3px solid var(--accent);padding-left:14px;margin-top:22px}#feedback{min-height:22px;font-size:13px}@media(max-width:380px){main{padding:18px}.count{white-space:normal;text-align:right}}
</style></head><body><main><header><img id="logo" class="mark" alt="Weavz" width="38" height="38"><div><h1 id="workspace">Your MCP workspace</h1><p class="subtitle">Your apps, ready for your AI</p></div></header><h2>Available app operations</h2><ul id="apps"></ul><p id="empty" hidden>Add supported apps in Weavz to make their operations available here.</p><nav aria-label="Workspace links"><a id="setup" target="_blank" rel="noopener noreferrer">App setup</a><a id="skills" target="_blank" rel="noopener noreferrer">Your Skills</a><a id="approvals" target="_blank" rel="noopener noreferrer">Review approvals</a><button id="refresh" type="button">Refresh</button></nav><p class="note" id="notice"></p><p id="feedback" role="status" aria-live="polite"></p></main><script>
${MCP_APP_BRIDGE_SOURCE}
var initial=${boot};
if(initial.logoUrl){try{var logo=new URL(initial.logoUrl);if(logo.protocol==='https:'||logo.protocol==='http:')document.getElementById('logo').src=logo.href}catch(_){}}
function render(state){if(!state||!Array.isArray(state.integrations))return;document.getElementById('workspace').textContent=state.workspaceName||'Your MCP workspace';var list=document.getElementById('apps');list.replaceChildren();state.integrations.forEach(function(app){var row=document.createElement('li'),info=document.createElement('div'),name=document.createElement('strong'),alias=document.createElement('div'),count=document.createElement('span');name.textContent=app.name;alias.className='alias';alias.textContent=app.alias;count.className='count';count.textContent=app.operations+' operation'+(app.operations===1?'':'s');info.append(name,alias);row.append(info,count);list.append(row)});document.getElementById('empty').hidden=state.integrations.length>0;document.getElementById('notice').textContent=state.notice;[['setup','dashboardUrl'],['skills','skillsUrl'],['approvals','approvalsUrl']].forEach(function(pair){var el=document.getElementById(pair[0]);try{var url=new URL(state[pair[1]]);if(url.protocol!=='https:'&&url.protocol!=='http:')throw Error();el.href=url.href;el.hidden=false}catch(_){el.removeAttribute('href');el.hidden=true}})}
function apply(result){var state=result&&result.structuredContent;if(state)render(state)}
window.addEventListener('openai:set_globals',function(event){var globals=event.detail&&event.detail.globals;if(globals){if(globals.toolOutput)render(globals.toolOutput);if(globals.theme)applyWeavzMcpHostContext({theme:globals.theme})}});
var bridge=createWeavzMcpAppBridge({name:'weavz-public',onToolResult:apply,onHostContext:applyWeavzMcpHostContext});
var ready=bridge.connect().catch(function(){document.getElementById('feedback').textContent='Open Weavz in your browser if this client cannot refresh the view.'});
render(initial);if(window.openai){applyWeavzMcpHostContext({theme:window.openai.theme});if(window.openai.toolOutput)render(window.openai.toolOutput)}
document.getElementById('refresh').onclick=function(){var button=this;button.disabled=true;document.getElementById('feedback').textContent='Refreshing…';var call=window.openai&&window.openai.callTool?window.openai.callTool('weavz_open_app',{}):ready.then(function(){return bridge.callTool('weavz_open_app',{})});Promise.resolve(call).then(function(result){if(!result||result.isError||!result.structuredContent||!Array.isArray(result.structuredContent.integrations))throw Error('Could not refresh');apply(result);document.getElementById('feedback').textContent='Updated.'}).catch(function(){document.getElementById('feedback').textContent='Could not refresh. Try again or open App setup.'}).finally(function(){button.disabled=false})};
new ResizeObserver(function(){bridge.notify('ui/notifications/size-changed',{height:Math.ceil(document.body.getBoundingClientRect().height)})}).observe(document.body);
</script></body></html>`
}

export async function publicAppResource(db: Database, runtime: Runtime, server: McpServer) {
  const ui = await buildWeavzMcpAppUiMeta(runtime.config, { provider: 'chatgpt', serverUrl: openaiPublicResourceUrl(runtime.config.publicUrl) })
  return { uri: PUBLIC_APP_URI, name: 'weavz-public', title: 'Weavz', mimeType: 'text/html;profile=mcp-app',
    _meta: { ui, 'openai/widgetCSP': { connect_domains: [], resource_domains: [new URL(runtime.config.dashboardUrl || runtime.config.publicUrl).origin], redirect_domains: [new URL(runtime.config.dashboardUrl || runtime.config.publicUrl).origin] }, 'openai/widgetDomain': new URL(runtime.config.publicUrl).origin,
      'openai/widgetDescription': 'Your MCP workspace, available app operations, Skills and human approvals.' },
    text: renderPublicAppHtml(await publicAppState(db, runtime, server)) }
}
