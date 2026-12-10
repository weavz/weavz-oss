import type { RuntimeConfig } from '@weavz/core/providers'
import { MCP_APP_BRIDGE_SOURCE } from './app-bridge'

export const WEAVZ_MCP_APP_RESOURCE_URI = 'ui://weavz/connector-v2.html'
export const WEAVZ_MCP_PRESENTATION_RESOURCE_URI = 'ui://weavz/presentation-v2.html'
export const WEAVZ_MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app'
export type McpAppResourceContext = { provider?: string; serverUrl?: string }

function escapeScript(value: string): string {
  return value.replace(/<\/script/gi, '<\\/script')
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export async function claudeMcpContentDomain(serverUrl: string): Promise<string> {
  return `${(await sha256Hex(serverUrl)).slice(0, 32)}.claudemcpcontent.com`
}

export function renderWeavzMcpAppHtml(
  config: RuntimeConfig,
  initialState?: Record<string, unknown>,
  options?: { presentationOnly?: boolean },
): string {
  const dashboardUrl = (config.dashboardUrl || config.publicUrl).replace(/\/$/, '')
  const logoUrl = `${dashboardUrl}/weavz-mark.svg`
  const docsUrl = 'https://weavz.io/docs/guides/weavz-mcp-app'
  const mcpAppsDocsUrl = 'https://modelcontextprotocol.io/extensions/apps/overview'
  const boot = escapeScript(JSON.stringify({
    dashboardUrl,
    docsUrl,
    logoUrl,
    mcpAppsDocsUrl,
    initialState: initialState || null,
    presentationOnly: options?.presentationOnly === true,
  }))

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
:root {
  color-scheme: light dark;
  --bg: var(--color-background-primary, #0b0a08);
  --bg-2: var(--color-background-secondary, #100c09);
  --fg: var(--color-text-primary, #f8f1ea);
  --muted: var(--color-text-secondary, #d7d0c8);
  --subtle: var(--color-text-tertiary, #97877a);
  --border: rgb(248 241 234 / 0.1);
  --border-strong: rgb(234 172 122 / 0.24);
  --surface: var(--color-background-primary, #15100d);
  --surface-2: var(--color-background-secondary, #1c100a);
  --surface-3: var(--color-background-tertiary, #221713);
  --row: var(--color-background-secondary, #18110e);
  --row-hover: var(--color-background-tertiary, #201612);
  --primary: #d0804f;
  --on-primary: #150d09;
  --primary-soft: rgb(208 128 79 / 0.13);
  --accent: #eaac7a;
  --accent-soft: rgb(234 172 122 / 0.12);
  --ok: #86efac;
  --teal: #55d6c2;
  --blue: #76a9ff;
  --warn: #fbbf24;
  --danger: #fb8a78;
  --shadow: 0 18px 48px rgb(0 0 0 / 0.26);
  font-family: var(--font-sans, Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}
:root[data-theme="light"] {
  --bg: var(--color-background-primary, #fffdfa);
  --bg-2: var(--color-background-secondary, #f7f3ed);
  --fg: var(--color-text-primary, #251c17);
  --muted: var(--color-text-secondary, #61574e);
  --subtle: var(--color-text-tertiary, #75695f);
  --border: var(--color-border-primary, rgb(51 33 21 / 0.14));
  --border-strong: rgb(140 68 33 / 0.25);
  --surface: var(--color-background-primary, #fffdfa);
  --surface-2: var(--color-background-secondary, #f7f3ed);
  --surface-3: var(--color-background-tertiary, #eee6dc);
  --row: var(--color-background-secondary, #f7f3ed);
  --row-hover: var(--color-background-tertiary, #eee6dc);
  --primary: #a44b20;
  --on-primary: #fffdfa;
  --accent: #8c4421;
  --ok: #196135;
  --teal: #0b665b;
  --blue: #1f57b4;
  --warn: #805600;
  --danger: #a82818;
  --shadow: 0 12px 32px rgb(70 42 21 / 0.08);
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  min-height: 0;
  background: transparent;
  color: var(--fg);
  overflow: auto;
  scrollbar-color: rgb(234 172 122 / 0.36) transparent;
  scrollbar-width: thin;
}
body {
  padding: 12px;
  background: var(--bg);
}
button { font: inherit; }
.shell {
  width: min(100%, 940px);
  margin: 0 auto;
  display: grid;
  gap: 10px;
  isolation: isolate;
}
body.empty-mode { padding: 0; background: transparent; overflow: hidden; }
body.empty-mode .shell { width: 1px; max-width: none; height: 1px; gap: 0; }
body.empty-mode .topbar,
body.empty-mode #connector-view,
body.empty-mode #presentation { display: none !important; }
body.presentation-mode { padding: 8px; }
body.presentation-mode .shell { max-width: 560px; gap: 0; }
body.presentation-mode .topbar { display: none; }
.topbar {
  position: relative;
  min-height: 64px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px;
  overflow: hidden;
  background: var(--surface-2);
  box-shadow: var(--shadow);
}
.topbar::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: .16;
  background-image:
    linear-gradient(90deg, rgb(248 241 234 / 0.08) 1px, transparent 1px),
    linear-gradient(180deg, rgb(248 241 234 / 0.06) 1px, transparent 1px);
  background-size: 34px 34px;
  mask-image: linear-gradient(90deg, black, transparent 72%);
}
.topbar > * { position: relative; z-index: 1; }
.brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.mark {
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: linear-gradient(135deg, rgb(208 128 79 / 0.2), rgb(234 172 122 / 0.07));
  color: var(--primary);
  font-weight: 800;
  overflow: hidden;
  flex: 0 0 auto;
}
.mark img { width: 30px; height: 30px; object-fit: contain; display: none; }
.mark.has-logo img { display: block; }
.mark.has-logo span { display: none; }
.presentation-brand { display: flex; align-items: center; gap: 9px; min-width: 0; }
.presentation-brand .mark { width: 28px; height: 28px; border-radius: 7px; flex: 0 0 auto; }
.presentation-brand .mark img { width: 22px; height: 22px; }
.title { min-width: 0; }
.title strong { display: block; font-size: 15px; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.title span { display: block; margin-top: 3px; font-size: 12px; color: var(--subtle); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.status { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.pill {
  border: 1px solid var(--border);
  background: rgb(248 241 234 / 0.045);
  color: var(--muted);
  border-radius: 999px;
  padding: 5px 9px;
  font-size: 12px;
  font-weight: 650;
  line-height: 1;
  white-space: nowrap;
}
.pill.ok { color: var(--ok); border-color: rgb(134 239 172 / 0.2); background: rgb(134 239 172 / 0.08); }
.pill.ok::before {
  content: "";
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: 999px;
  background: currentColor;
  box-shadow: 0 0 12px currentColor;
  vertical-align: 1px;
}
.pill.warn { color: var(--warn); }
.notice {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 10px;
  border: 1px solid rgb(251 138 120 / 0.26);
  border-radius: 8px;
  padding: 10px 12px;
  background: rgb(251 138 120 / 0.09);
  color: #ffd8d1;
  font-size: 12px;
  line-height: 1.35;
}
.notice-body { min-width: 0; display: grid; gap: 7px; }
.notice-links { display: flex; flex-wrap: wrap; gap: 6px; }
.notice-link { min-width: 0; width: auto; }
.notice .btn {
  min-width: 58px;
  min-height: 30px;
  color: #ffd8d1;
  border-color: rgb(251 138 120 / 0.24);
  background: rgb(251 138 120 / 0.08);
}
.grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(232px, 264px);
  gap: 10px;
  align-items: start;
}
.panel {
  border: 1px solid var(--border);
  background: var(--surface);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: 0 1px 0 rgb(255 255 255 / 0.02) inset;
}
.panel-head {
  min-height: 46px;
  padding: 11px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border-bottom: 1px solid var(--border);
  background: rgb(248 241 234 / 0.025);
}
.panel-head h2 { margin: 0; font-size: 14px; font-weight: 760; letter-spacing: 0; }
.panel-body { padding: 10px; }
.integrations-panel .panel-body { display: flex; flex-direction: column; }
[hidden] { display: none !important; }
.tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-bottom: 12px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
  flex: 0 0 auto;
}
.tab {
  height: 34px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--subtle);
  cursor: pointer;
  font-size: 12px;
  font-weight: 760;
  transition: background .16s ease, color .16s ease;
}
.tab:hover { color: var(--fg); }
.tab:focus-visible,
.btn:focus-visible,
.apps:focus-visible,
.app-row:focus-visible,
.search:focus-visible,
.alias-field:focus-visible {
  outline: 2px solid rgb(234 172 122 / 0.75);
  outline-offset: 2px;
}
.tab.active {
  background: rgb(248 241 234 / 0.07);
  color: var(--fg);
  box-shadow: inset 0 0 0 1px var(--border-strong);
}
.search {
  width: 100%;
  height: 40px;
  flex: 0 0 40px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--fg);
  padding: 0 12px;
  outline: none;
  font-size: 13px;
}
.search::placeholder { color: var(--subtle); }
.tab-pane {
  display: flex;
  flex-direction: column;
}
.apps {
  display: grid;
  align-content: start;
  gap: 8px;
  margin-top: 10px;
  overflow: visible;
  overscroll-behavior: contain;
  padding-right: 0;
  padding-bottom: 2px;
}
.apps::-webkit-scrollbar,
.link-list::-webkit-scrollbar,
.grid::-webkit-scrollbar { width: 8px; }
.apps::-webkit-scrollbar-thumb,
.link-list::-webkit-scrollbar-thumb,
.grid::-webkit-scrollbar-thumb { background: rgb(234 172 122 / 0.28); border-radius: 999px; }
.app-row {
  min-height: 66px;
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 9px;
  background: var(--row);
  transition: background .16s ease, border-color .16s ease, transform .16s ease;
}
.app-row:hover { border-color: var(--border-strong); background: var(--row-hover); }
.logo {
  width: 38px;
  height: 38px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  border: 1px solid var(--border);
  background: rgb(248 241 234 / 0.05);
  color: var(--primary);
  font-weight: 800;
  overflow: hidden;
}
.logo img { width: 25px; height: 25px; object-fit: contain; }
.app-name { font-size: 14px; font-weight: 740; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.app-meta {
  margin-top: 5px;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--subtle);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
}
.app-warning {
  margin-top: 6px;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.35;
}
.alias-chip {
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  max-width: 168px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.state-chip {
  flex: 0 0 auto;
  border-radius: 999px;
  padding: 2px 7px;
  border: 1px solid var(--border);
  color: var(--subtle);
  background: rgb(248 241 234 / 0.04);
  line-height: 1.3;
}
.state-chip.connected { border-color: rgb(134 239 172 / 0.22); color: var(--ok); background: rgb(134 239 172 / 0.08); }
.state-chip.connectable { border-color: rgb(118 169 255 / 0.22); color: var(--blue); background: rgb(118 169 255 / 0.08); }
.state-chip.builtin { border-color: rgb(85 214 194 / 0.18); color: var(--teal); background: rgb(85 214 194 / 0.07); }
.btn {
  min-width: 78px;
  min-height: 34px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: rgb(248 241 234 / 0.045);
  color: var(--fg);
  cursor: pointer;
  font-size: 12px;
  font-weight: 720;
  padding: 0 10px;
  transition: background .16s ease, border-color .16s ease, color .16s ease;
}
.btn:hover:not(:disabled) { border-color: var(--border-strong); background: rgb(234 172 122 / 0.1); }
.btn.primary { border-color: var(--primary); background: var(--primary); color: var(--on-primary); }
.btn.primary:hover:not(:disabled) { border-color: var(--accent); background: var(--accent); color: var(--on-primary); }
.btn.small { min-width: 64px; min-height: 30px; font-size: 11px; }
.btn.danger { color: var(--danger); }
.btn:disabled { opacity: .62; cursor: default; }
.btn.is-loading::before {
  content: "";
  width: 12px;
  height: 12px;
  display: inline-block;
  margin-right: 6px;
  border: 2px solid currentColor;
  border-top-color: transparent;
  border-radius: 50%;
  vertical-align: -2px;
  animation: spin .75s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
.row-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-wrap: wrap; min-width: 136px; }
.row-actions.confirming { justify-content: flex-end; }
.catalog-controls { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; flex: 0 0 auto; }
.alias-field {
  width: 116px;
  height: 30px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--fg);
  padding: 0 8px;
  outline: none;
  font-size: 12px;
}
.sharing-field { width: 184px; max-width: 100%; }
.hint { margin: 8px 0 0; color: var(--subtle); font-size: 12px; line-height: 1.35; flex: 0 0 auto; }
.stack { display: grid; gap: 10px; }
.metric-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.metric { display: grid; gap: 6px; padding: 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--row); }
.metric span { color: var(--subtle); font-size: 12px; }
.metric strong { font-size: 26px; line-height: 1; letter-spacing: 0; font-variant-numeric: tabular-nums; }
.actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
.actions.single { grid-template-columns: 1fr; }
.actions .btn { width: 100%; }
.approval-card {
  display: grid;
  gap: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px;
  background: var(--row);
}
.approval-title { font-size: 13px; font-weight: 760; line-height: 1.3; }
.approval-copy { margin: 0; color: var(--subtle); font-size: 12px; line-height: 1.45; }
.approval-card.has-pending { border-color: rgb(251 191 36 / 0.34); background: rgb(251 191 36 / 0.08); }
.presentation { display: none; }
.presentation.visible { display: block; }
.presentation-copy { margin: 0 0 12px; color: var(--muted); font-size: 13px; line-height: 1.45; }
.link-list { display: grid; gap: 10px; max-height: 220px; overflow-y: auto; padding-right: 4px; }
.link-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px;
  background: var(--row);
}
.link-title { font-size: 14px; font-weight: 760; line-height: 1.25; overflow-wrap: anywhere; }
.link-detail { margin-top: 4px; color: var(--muted); font-size: 12px; line-height: 1.35; overflow-wrap: anywhere; }
.link-card .btn { min-width: 132px; height: 38px; font-size: 13px; }
body.presentation-mode .panel-head { min-height: 36px; padding: 8px 10px; }
body.presentation-mode .panel-body { padding: 9px; }
body.presentation-mode .presentation-copy { margin-bottom: 8px; font-size: 12px; }
body.presentation-mode .link-list { gap: 8px; }
body.presentation-mode .link-card { padding: 9px; gap: 8px; }
body.presentation-mode .link-title { font-size: 13px; }
body.presentation-mode .link-card .btn { min-width: 96px; height: 32px; font-size: 12px; }
.empty, .error { padding: 18px 10px; color: var(--muted); font-size: 13px; text-align: center; }
.error { color: var(--danger); }
.more-row {
  border: 1px dashed var(--border);
  border-radius: 8px;
  padding: 9px;
  color: var(--subtle);
  background: rgb(248 241 234 / 0.025);
  font-size: 12px;
  line-height: 1.4;
  display: grid;
  justify-items: center;
  gap: 8px;
  text-align: center;
}
.more-copy {
  min-width: 0;
  overflow-wrap: anywhere;
}
.more-row .btn {
  min-width: 96px;
  justify-self: center;
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}
@media (max-width: 760px) {
  body { padding: 10px; }
  .shell { width: min(100%, 600px); }
  .grid { grid-template-columns: 1fr; }
  .topbar { align-items: flex-start; flex-wrap: wrap; }
  .status { justify-content: flex-start; }
  .stack { grid-template-columns: 1fr; }
  .link-card { grid-template-columns: 1fr; }
  .link-card .btn { width: 100%; }
}
@media (max-width: 520px) {
  body { padding: 8px; }
  .topbar { padding: 10px; }
  .mark { width: 34px; height: 34px; }
  .mark img { width: 27px; height: 27px; }
  .status { width: 100%; }
  .app-row { grid-template-columns: 36px minmax(0, 1fr); }
  .app-row > .btn,
  .app-row > .row-actions { grid-column: 1 / -1; grid-row: 2; width: 100%; margin-top: 2px; }
  .row-actions .btn { flex: 1 1 0; }
  .row-actions { min-width: 0; justify-content: stretch; }
  .alias-field { width: 100%; flex: 1 1 120px; }
  .catalog-controls { grid-template-columns: 1fr; }
  .metric-grid { gap: 8px; }
  .panel-head { padding-inline: 10px; }
  .panel-body { padding: 9px; }
  .btn { min-height: 40px; }
  .btn.small { min-height: 34px; }
  .more-row .btn { width: 100%; }
}
</style>
</head>
<body>
<main class="shell">
  <section class="topbar">
    <div class="brand">
      <div class="mark" id="brand-mark"><img id="brand-logo" alt="" /><span>W</span></div>
      <div class="title">
        <strong id="workspace-name">Weavz Agent MCP</strong>
        <span id="workspace-subtitle">Loading MCP app state</span>
      </div>
    </div>
    <div class="status">
      <span class="pill ok" id="code-pill">Code Mode</span>
      <span class="pill" id="host-pill">MCP App</span>
    </div>
  </section>
  <div class="notice" id="notice" hidden>
    <div class="notice-body">
      <span id="notice-text"></span>
      <div class="notice-links" id="notice-links" hidden></div>
    </div>
    <button class="btn small" id="notice-dismiss" type="button">Dismiss</button>
  </div>

  <section class="presentation panel" id="presentation">
    <div class="panel-head">
      <div class="presentation-brand">
        <div class="mark" id="presentation-brand-mark"><img id="presentation-brand-logo" alt="" /><span>W</span></div>
        <h2 id="presentation-title">Weavz</h2>
      </div>
      <span class="pill" id="presentation-pill">Action</span>
    </div>
    <div class="panel-body">
      <p class="presentation-copy" id="presentation-description"></p>
      <div class="link-list" id="presentation-links"></div>
    </div>
  </section>

  <section class="grid" id="connector-view">
    <div class="panel integrations-panel">
      <div class="panel-head">
        <h2>Apps</h2>
        <span class="pill" id="connected-pill">0 connected</span>
      </div>
      <div class="panel-body">
        <div class="tabs" role="tablist" aria-label="Integration views">
          <button class="tab active" id="tab-configured" type="button" role="tab" aria-controls="configured-view" aria-selected="true">My apps</button>
          <button class="tab" id="tab-add" type="button" role="tab" aria-controls="add-view" aria-selected="false">Find apps</button>
        </div>
        <div class="tab-pane" id="configured-view" role="tabpanel" aria-labelledby="tab-configured">
          <input class="search" id="search" placeholder="Search your apps" autocomplete="off" />
          <div class="apps" id="apps"></div>
        </div>
        <div class="tab-pane" id="add-view" role="tabpanel" aria-labelledby="tab-add" hidden>
          <div class="catalog-controls">
            <input class="search" id="catalog-search" placeholder="Search apps, for example Slack or Google Sheets" autocomplete="off" />
            <button class="btn" id="catalog-search-button" type="button">Search</button>
          </div>
          <p class="hint">Choose personal access or a team connection. A workspace admin manages app aliases.</p>
          <div class="apps" id="catalog-apps"></div>
        </div>
      </div>
    </div>
    <aside class="stack">
      <div class="panel">
        <div class="panel-head"><h2>Workspace</h2></div>
        <div class="panel-body">
          <div class="metric-grid">
            <div class="metric"><span>Available tools</span><strong id="tool-count">0</strong></div>
            <div class="metric"><span>Approvals</span><strong id="approval-count">0</strong></div>
          </div>
          <div class="actions">
            <button class="btn" id="refresh">Refresh</button>
            <button class="btn" id="dashboard">Dashboard</button>
            <button class="btn" id="skills-link">Skills</button>
          </div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <h2>Approvals</h2>
          <span class="pill" id="approval-pill">0 pending</span>
        </div>
        <div class="panel-body">
          <div class="approval-card" id="approval-card">
            <div class="approval-title" id="approval-title">No pending approvals</div>
            <p class="approval-copy" id="approval-copy">Requests waiting for your approval will appear here.</p>
          </div>
          <div class="actions single">
            <button class="btn" id="approvals-link">Open approvals</button>
          </div>
        </div>
      </div>
    </aside>
  </section>
</main>
<script>
${MCP_APP_BRIDGE_SOURCE}
window.__WEAVZ_MCP_APP__ = ${boot};
(function () {
  var boot = window.__WEAVZ_MCP_APP__ || {};
  var state = null;
  var query = '';
  var activeTab = 'configured';
  var catalogQuery = '';
  var catalogResults = [];
  var catalogLoading = false;
  var pendingConfirm = null;
  var lastError = '';
  var lastErrorLinks = [];
  var INLINE_ROW_LIMIT = 5;
  var INLINE_ROW_INCREMENT = 2;
  var CONNECTOR_MIN_HEIGHT = 430;
  var CONNECTOR_MAX_HEIGHT = 780;
  var CONNECTOR_MOBILE_MIN_HEIGHT = 440;
  var CONNECTOR_MOBILE_MAX_HEIGHT = 960;
  var PRESENTATION_MIN_HEIGHT = 156;
  var PRESENTATION_MAX_HEIGHT = 320;
  var configuredVisibleCount = 0;
  var catalogVisibleCount = 0;
  var $ = function (id) { return document.getElementById(id); };
  var mcp = createMcpBridge();
  var mcpReady = mcp.connect().catch(function () {
    if (!boot.presentationOnly && !(window.openai && window.openai.callTool)) {
      setError('This client could not load Weavz controls. Open your dashboard in a browser: ' + boot.dashboardUrl);
    }
  });
  var brandMark = $('brand-mark');
  var brandLogo = $('brand-logo');
  var presentationBrandMark = $('presentation-brand-mark');
  var presentationBrandLogo = $('presentation-brand-logo');

  function loadBrandLogo(markEl, logoEl) {
    if (!markEl || !logoEl || !boot.logoUrl) return;
    logoEl.onload = function () { markEl.classList.add('has-logo'); };
    logoEl.onerror = function () { markEl.classList.remove('has-logo'); };
    logoEl.src = text(boot.logoUrl);
  }
  loadBrandLogo(brandMark, brandLogo);
  loadBrandLogo(presentationBrandMark, presentationBrandLogo);

  function text(value) { return value == null ? '' : String(value); }
  function initials(value) { return text(value).trim().slice(0, 1).toUpperCase() || '?'; }
  function inlineRowLimit() {
    return INLINE_ROW_LIMIT;
  }
  function initialVisibleCount() {
    return inlineRowLimit();
  }
  function visibleCount(current) {
    return Math.max(initialVisibleCount(), Number(current || 0));
  }
  function resetConfiguredVisibleCount() {
    configuredVisibleCount = initialVisibleCount();
  }
  function resetCatalogVisibleCount() {
    catalogVisibleCount = initialVisibleCount();
  }
  function focusElement(element) {
    if (!element || typeof element.focus !== 'function') return;
    try {
      element.focus({ preventScroll: true });
    } catch (_) {
      element.focus();
    }
  }
  function scrollElementIntoView(element) {
    if (!element || typeof element.scrollIntoView !== 'function') return;
    try {
      element.scrollIntoView({ block: 'nearest' });
    } catch (_) {
      element.scrollIntoView();
    }
  }
  function restoreListFocus(container) {
    setTimeout(function () {
      var nextButton = container.querySelector('.more-row .btn');
      if (nextButton) {
        focusElement(nextButton);
        scrollElementIntoView(nextButton);
        return;
      }
      var rows = container.querySelectorAll('.app-row');
      var lastRow = rows[rows.length - 1];
      if (!lastRow) return;
      lastRow.setAttribute('tabindex', '-1');
      focusElement(lastRow);
      scrollElementIntoView(lastRow);
    }, 0);
  }
  function isPresentationState(value) {
    return value && (value.view === 'approval_required' || value.view === 'links');
  }
  function isConnectorState(value) {
    return value && Array.isArray(value.integrations) && value.server;
  }
  function isObject(value) {
    return !!value && typeof value === 'object';
  }
  function hasOwn(value, key) {
    return isObject(value) && Object.prototype.hasOwnProperty.call(value, key);
  }
  function hasErrorMessage(value) {
    return isObject(value) && isObject(value.error) && typeof value.error.message === 'string';
  }
  function looksLikeToolResult(value) {
    return isObject(value) && (hasOwn(value, 'structuredContent') || hasOwn(value, 'content') || hasOwn(value, 'isError') || hasErrorMessage(value));
  }
  function normalizeToolResult(value) {
    if (!isObject(value)) return value;
    if (looksLikeToolResult(value.result) || isPresentationState(value.result) || isConnectorState(value.result)) return value.result;
    var params = value.params;
    if (isObject(params)) {
      if (looksLikeToolResult(params.result) || isPresentationState(params.result) || isConnectorState(params.result)) return params.result;
      if (looksLikeToolResult(params)) return params;
    }
    return value;
  }
  function toolStructuredData(value) {
    var result = normalizeToolResult(value);
    if (!isObject(result)) return null;
    return isObject(result.structuredContent) ? result.structuredContent : result;
  }
  function displayStateFrom(value) {
    if (!value) return null;
    var result = normalizeToolResult(value);
    var params = isObject(result) ? result.params : null;
    var candidates = [
      isObject(result) ? result.structuredContent : null,
      isObject(params) ? params.structuredContent : null,
      params,
      result,
    ];
    for (var index = 0; index < candidates.length; index += 1) {
      var candidate = candidates[index];
      if (isPresentationState(candidate)) return candidate;
      if (!boot.presentationOnly && isConnectorState(candidate)) return candidate;
    }
    return null;
  }
  function resultErrorMessage(result) {
    result = normalizeToolResult(result);
    if (!result) return '';
    if (!result.isError) {
      return hasErrorMessage(result) && !hasOwn(result, 'structuredContent') && !hasOwn(result, 'content')
        ? text(result.error.message)
        : '';
    }
    var content = Array.isArray(result.content) ? result.content : [];
    var first = content.find(function (item) { return item && item.type === 'text' && item.text; });
    if (first) return text(first.text).replace(/^Error:\\s*/i, '');
    return hasErrorMessage(result) ? text(result.error.message) : 'Weavz could not complete that action.';
  }
  function linkIsOpenable(link) {
    if (!link || !link.url) return false;
    try {
      var url = new URL(text(link.url));
      return url.protocol === 'https:' || url.protocol === 'http:';
    } catch (_) {
      return false;
    }
  }
  function dedupeLinks(links) {
    var seen = {};
    return (Array.isArray(links) ? links : []).filter(function (link) {
      if (!linkIsOpenable(link)) return false;
      var url = text(link.url);
      if (seen[url]) return false;
      seen[url] = true;
      return true;
    }).slice(0, 3);
  }
  function linksFromResult(result) {
    var data = toolStructuredData(result);
    if (!data) return [];
    var links = Array.isArray(data.links) ? data.links.slice() : [];
    if (data.dashboardUrl) links.push({ kind: 'dashboard', label: data.dashboardLabel || 'Open dashboard', url: data.dashboardUrl });
    if (data.docsUrl) links.push({ kind: 'docs', label: data.docsLabel || 'Read docs', url: data.docsUrl });
    return dedupeLinks(links);
  }
  function setError(message, links) {
    lastError = text(message || 'Weavz could not complete that action.');
    lastErrorLinks = dedupeLinks(links);
    render();
    mcp.sendSize();
  }
  function usefulErrorMessage(error, fallback) {
    var raw = error && error.message ? text(error.message) : text(error || '');
    var generic = /^(MCP host request failed|Tool call failed|MCP host request timed out|Failed to fetch|NetworkError)/i.test(raw);
    if (raw && !generic) return raw;
    return fallback ? text(fallback) : (raw || 'Weavz could not complete that action.');
  }
  function showError(error, fallback, links) {
    setError(usefulErrorMessage(error, fallback), links || []);
  }
  function clearError() {
    if (!lastError) return;
    lastError = '';
    lastErrorLinks = [];
    render();
    mcp.sendSize();
  }
  function detailForLink(link) {
    var parts = [];
    if (link.description) parts.push(text(link.description));
    if (link.path) parts.push('Path: ' + text(link.path));
    if (link.expiresAt) parts.push('Expires: ' + text(link.expiresAt));
    else if (link.expiresInSeconds) parts.push('Expires in ' + text(link.expiresInSeconds) + ' seconds');
    return parts.join(' · ');
  }
  function titleForLink(link) {
    if (link.title || link.path) return text(link.title || link.path);
    try {
      var url = new URL(text(link.url));
      return (url.hostname + url.pathname).replace(/\\/$/, '') || text(link.label || 'Open link');
    } catch (_) {
      return text(link.label || 'Open link');
    }
  }
  function actionForLink(link) {
    if (link.kind === 'approval') return 'Review';
    if (link.kind === 'dashboard_approval') return 'Open';
    if (link.kind === 'download') return 'Download';
    if (link.kind === 'connect') return 'Connect';
    if (link.kind === 'dashboard') return 'Open';
    return 'Open';
  }
  function createMcpBridge() {
    function applyToolResult(result) {
      var nextState = displayStateFrom(result);
      if (nextState) state = nextState;
      var resultError = resultErrorMessage(result);
      if (resultError) {
        setError(resultError, linksFromResult(result));
        return;
      }
      if (nextState) {
        lastError = '';
        lastErrorLinks = [];
      }
      render();
      sendSize();
    }
    function sendSize() {
      setTimeout(function () {
        var doc = document.documentElement;
        var body = document.body;
        var width = Math.ceil(window.innerWidth || doc.clientWidth || 720);
        var shell = document.querySelector('.shell');
        var rect = shell ? shell.getBoundingClientRect() : null;
        var styles = body ? getComputedStyle(body) : null;
        var padding = styles ? (parseFloat(styles.paddingTop) || 0) + (parseFloat(styles.paddingBottom) || 0) : 0;
        var naturalHeight = rect ? rect.height + padding : Math.max(doc.scrollHeight, body ? body.scrollHeight : 0);
        var isNarrow = width < 720;
        var minHeight = isPresentationState(state)
          ? PRESENTATION_MIN_HEIGHT
          : (isConnectorState(state) ? (isNarrow ? CONNECTOR_MOBILE_MIN_HEIGHT : CONNECTOR_MIN_HEIGHT) : 1);
        var maxHeight = isPresentationState(state)
          ? PRESENTATION_MAX_HEIGHT
          : (isConnectorState(state) ? (isNarrow ? CONNECTOR_MOBILE_MAX_HEIGHT : CONNECTOR_MAX_HEIGHT) : 1);
        var height = Math.max(Math.ceil(naturalHeight), minHeight);
        if (maxHeight > 1) height = Math.min(height, maxHeight);
        var dimensions = bridge.getHostContext().containerDimensions || {};
        if (Number.isFinite(dimensions.height)) height = dimensions.height;
        else if (Number.isFinite(dimensions.maxHeight)) height = Math.min(height, dimensions.maxHeight);
        doc.style.height = Math.max(1, Math.ceil(height)) + 'px';
        bridge.notify('ui/notifications/size-changed', { width: width, height: Math.ceil(height) });
      }, 0);
    }
    var bridge = createWeavzMcpAppBridge({
      onToolResult: applyToolResult,
      onHostContext: function (context) { applyWeavzMcpHostContext(context); sendSize(); },
      onCancelled: function () { setError('This action was cancelled. You can try again when ready.'); },
      onTeardown: function () {
        window.removeEventListener('resize', sendSize);
        if (resizeObserver) resizeObserver.disconnect();
      }
    });
    window.addEventListener('resize', sendSize, { passive: true });
    bridge.sendSize = sendSize;
    return bridge;
  }
  function callTool(name, args) {
    if (mcp.isClosed()) return Promise.reject(new Error('This Weavz view is closed. Open a new view to continue.'));
    var call = window.openai && window.openai.callTool
      ? window.openai.callTool(name, args || {})
      : mcpReady.then(function () { return mcp.callTool(name, args || {}); });
    return call.then(function (result) {
      var resultError = resultErrorMessage(result);
      if (resultError) {
        var errorState = displayStateFrom(result);
        if (errorState) state = errorState;
        setError(resultError, linksFromResult(result));
        return result;
      }
      var nextState = displayStateFrom(result);
      if (nextState) state = nextState;
      lastError = '';
      lastErrorLinks = [];
      render();
      mcp.sendSize();
      return result;
    });
  }
  function openUrl(url) {
    if (!url) return;
    function openFailed() {
      showError(null, 'Could not open that link from this MCP client. Open this URL in your browser: ' + text(url), [{ label: 'Open dashboard', url: boot.dashboardUrl }]);
      return Promise.resolve({});
    }
    if (window.openai && window.openai.openExternal) {
      try {
        var opened = window.openai.openExternal({ href: url });
        if (opened && typeof opened.catch === 'function') opened.catch(openFailed);
        return;
      } catch (_) {
        openFailed();
        return;
      }
    }
    mcpReady
      .then(function () { return mcp.openLink(url); })
      .catch(openFailed);
  }
  function updateFromToolResult(result) {
    var resultError = resultErrorMessage(result);
    if (resultError) {
      var errorState = displayStateFrom(result);
      if (errorState) state = errorState;
      setError(resultError, linksFromResult(result));
      return {};
    }
    var nextState = displayStateFrom(result);
    if (nextState) state = nextState;
    var data = toolStructuredData(result);
    if (data && Array.isArray(data.searchResults)) catalogResults = data.searchResults;
    lastError = '';
    lastErrorLinks = [];
    render();
    mcp.sendSize();
    return data || {};
  }
  function setButtonBusy(button, label) {
    if (!button) return function () {};
    var previous = button.textContent;
    var wasBusy = button.classList.contains('is-loading');
    button.disabled = true;
    button.textContent = label || 'Working';
    button.classList.add('is-loading');
    button.setAttribute('aria-busy', 'true');
    return function () {
      button.disabled = false;
      button.textContent = previous;
      if (!wasBusy) button.classList.remove('is-loading');
      button.removeAttribute('aria-busy');
    };
  }
  function refreshConnectorState() {
    var button = $('refresh');
    var done = setButtonBusy(button, 'Refreshing');
    return callTool('weavz_open_app', {})
      .then(updateFromToolResult)
      .catch(function (error) { showError(error, 'Could not refresh MCP app state.'); })
      .then(done);
  }
  function setPendingConfirm(action, app) {
    pendingConfirm = {
      action: action,
      workspaceIntegrationId: app.workspaceIntegrationId,
      alias: app.alias,
      connectionStrategy: app.connectionStrategy === 'fixed' ? 'fixed' : 'per_user'
    };
    render();
    mcp.sendSize();
  }
  function clearPendingConfirm() {
    pendingConfirm = null;
    render();
    mcp.sendSize();
  }
  function runPendingConfirm(button) {
    if (!pendingConfirm) return;
    var action = pendingConfirm.action;
    var workspaceIntegrationId = pendingConfirm.workspaceIntegrationId;
    var args = action === 'disconnect'
      ? { workspaceIntegrationId: workspaceIntegrationId, connectionStrategy: pendingConfirm.connectionStrategy, confirm: true }
      : { workspaceIntegrationId: workspaceIntegrationId, confirm: true, removeConnection: true };
    var done = setButtonBusy(button, action === 'disconnect' ? 'Disconnecting' : 'Removing');
    callTool(action === 'disconnect' ? 'weavz_disconnect_integration' : 'weavz_remove_integration', args)
      .then(function (result) {
        pendingConfirm = null;
        return updateFromToolResult(result);
      })
      .then(done)
      .catch(function (error) {
        showError(error, action === 'disconnect' ? 'Could not disconnect this integration.' : 'Could not remove this integration.');
        done();
      });
  }
  function renderApps() {
    var appsEl = $('apps');
    appsEl.innerHTML = '';
    var integrations = (state && state.integrations) || [];
    var filtered = integrations.filter(function (app) {
      return !query || text(app.displayName).toLowerCase().includes(query) || text(app.alias).toLowerCase().includes(query) || text(app.integrationName).toLowerCase().includes(query);
    });
    if (!filtered.length) {
      appsEl.innerHTML = '<div class="empty">No integrations match this view.</div>';
      return;
    }
    var rowLimit = Math.min(visibleCount(configuredVisibleCount), filtered.length);
    filtered.slice(0, rowLimit).forEach(function (app) {
      var row = document.createElement('div');
      row.className = 'app-row';
      var status = app.authType && app.authType !== 'NONE' ? (app.connected ? 'Connected' : (app.connectable ? 'Ready to connect' : 'Admin setup needed')) : 'Built in';
      var logo = document.createElement('div');
      logo.className = 'logo';
      if (app.logoUrl) {
        var img = document.createElement('img');
        img.src = text(app.logoUrl);
        img.alt = '';
        logo.appendChild(img);
      } else {
        logo.textContent = initials(app.displayName);
      }
      var details = document.createElement('div');
      var name = document.createElement('div');
      name.className = 'app-name';
      name.textContent = text(app.displayName);
      var meta = document.createElement('div');
      meta.className = 'app-meta';
      var alias = document.createElement('span');
      alias.className = 'alias-chip';
      alias.textContent = text(app.alias || app.integrationName || app.displayName);
      var statusChip = document.createElement('span');
      statusChip.className = 'state-chip ' + (app.connected ? 'connected' : (app.connectable ? 'connectable' : 'builtin'));
      statusChip.textContent = status;
      meta.appendChild(alias);
      meta.appendChild(statusChip);
      if (app.authType && app.authType !== 'NONE') {
        var sharingChip = document.createElement('span');
        sharingChip.className = 'alias-chip';
        sharingChip.textContent = app.connectionStrategy === 'fixed' ? 'Shared team account' : (app.connectionStrategy === 'per_user_with_fallback' ? 'Personal with team fallback' : 'Private account');
        meta.appendChild(sharingChip);
      }
      details.appendChild(name);
      details.appendChild(meta);
      var actions = document.createElement('div');
      actions.className = 'row-actions';
      var confirming = pendingConfirm && pendingConfirm.workspaceIntegrationId === app.workspaceIntegrationId;
      var button = document.createElement('button');
      button.className = 'btn' + (!app.connected && app.connectable ? ' primary' : '');
      button.textContent = app.actionLabel || (app.connected ? 'Reconnect' : (app.connectable ? 'Connect' : 'Manage'));
      button.disabled = app.actionable === false || !!confirming;
      button.onclick = function () {
        var done = setButtonBusy(button, 'Opening');
        callTool('weavz_connect_integration', { workspaceIntegrationId: app.workspaceIntegrationId, connectionStrategy: app.connectionStrategy === 'fixed' ? 'fixed' : 'per_user' })
          .then(function (result) {
            var data = updateFromToolResult(result);
            openUrl(data && (data.connectUrl || data.dashboardUrl || data.workspaceUrl));
            done();
          })
          .catch(function (error) {
            showError(error, 'Could not open the connection flow.');
            done();
          });
      };
      actions.appendChild(button);
      if (confirming) {
        actions.classList.add('confirming');
        var confirmButton = document.createElement('button');
        confirmButton.className = 'btn small danger';
        confirmButton.textContent = pendingConfirm.action === 'disconnect' ? 'Confirm disconnect' : 'Confirm remove';
        confirmButton.onclick = function () { runPendingConfirm(confirmButton); };
        var cancelButton = document.createElement('button');
        cancelButton.className = 'btn small';
        cancelButton.textContent = 'Cancel';
        cancelButton.onclick = clearPendingConfirm;
        actions.appendChild(confirmButton);
        actions.appendChild(cancelButton);
      } else {
        if ((app.connectorManaged || app.disconnectable) && app.connectable && app.connected) {
          var disconnectButton = document.createElement('button');
          disconnectButton.className = 'btn small';
          disconnectButton.textContent = 'Disconnect';
          disconnectButton.onclick = function () { setPendingConfirm('disconnect', app); };
          actions.appendChild(disconnectButton);
        }
        if (app.removable !== false) {
          var removeButton = document.createElement('button');
          removeButton.className = 'btn small danger';
          removeButton.textContent = 'Remove';
          removeButton.onclick = function () { setPendingConfirm('remove', app); };
          actions.appendChild(removeButton);
        }
      }
      row.appendChild(logo);
      row.appendChild(details);
      row.appendChild(actions);
      appsEl.appendChild(row);
    });
    if (filtered.length > rowLimit) {
      var more = document.createElement('div');
      more.className = 'more-row';
      var copy = document.createElement('div');
      copy.className = 'more-copy';
      copy.setAttribute('aria-live', 'polite');
      copy.textContent = 'Showing ' + String(rowLimit) + ' of ' + String(filtered.length) + ' integrations.';
      var button = document.createElement('button');
      button.className = 'btn';
      button.type = 'button';
      button.textContent = 'Show more';
      button.setAttribute('aria-label', 'Show 2 more integrations');
      button.onclick = function () {
        configuredVisibleCount = Math.min(filtered.length, rowLimit + INLINE_ROW_INCREMENT);
        renderApps();
        restoreListFocus(appsEl);
        mcp.sendSize();
      };
      more.appendChild(copy);
      more.appendChild(button);
      appsEl.appendChild(more);
    }
  }
  function renderCatalog() {
    var appsEl = $('catalog-apps');
    appsEl.innerHTML = '';
    if (catalogLoading) {
      appsEl.innerHTML = '<div class="empty">Searching Weavz apps...</div>';
      return;
    }
    if (!catalogResults.length) {
      appsEl.innerHTML = '<div class="empty">Search for an app to add it to this server.</div>';
      return;
    }
    var rowLimit = Math.min(visibleCount(catalogVisibleCount), catalogResults.length);
    catalogResults.slice(0, rowLimit).forEach(function (app) {
      var row = document.createElement('div');
      row.className = 'app-row';
      var logo = document.createElement('div');
      logo.className = 'logo';
      if (app.logoUrl) {
        var img = document.createElement('img');
        img.src = text(app.logoUrl);
        img.alt = '';
        logo.appendChild(img);
      } else {
        logo.textContent = initials(app.displayName || app.integrationName);
      }
      var details = document.createElement('div');
      var name = document.createElement('div');
      name.className = 'app-name';
      name.textContent = text(app.displayName || app.integrationName);
      var meta = document.createElement('div');
      meta.className = 'app-meta';
      meta.textContent = text(app.integrationName) + (app.alreadyConfigured ? ' · already configured' : '');
      details.appendChild(name);
      details.appendChild(meta);
      if (app.blockedReason) {
        var warning = document.createElement('div');
        warning.className = 'app-warning';
        warning.textContent = text(app.blockedReason);
        details.appendChild(warning);
      }
      var actions = document.createElement('div');
      actions.className = 'row-actions';
      var aliasInput = document.createElement('input');
      aliasInput.className = 'alias-field';
      aliasInput.value = text(app.suggestedAlias || app.integrationName);
      aliasInput.setAttribute('aria-label', 'Alias');
      if (app.blockedReason) aliasInput.disabled = true;
      var sharing = document.createElement('select');
      sharing.className = 'alias-field sharing-field';
      sharing.setAttribute('aria-label', 'Connect for');
      var forMe = document.createElement('option'); forMe.value = 'per_user'; forMe.textContent = 'Each person’s account'; sharing.appendChild(forMe);
      var forTeam = document.createElement('option'); forTeam.value = 'fixed'; forTeam.textContent = 'Shared team account'; forTeam.disabled = !state.canManageShared; sharing.appendChild(forTeam);
      sharing.value = 'per_user';
      var sharingNote = document.createElement('div'); sharingNote.className = 'hint'; sharingNote.textContent = 'Each person connects a private account. Your credentials are not shared.';
      sharing.onchange = function () {
        var personalAlias = text(app.suggestedAlias || app.integrationName);
        var teamAlias = text(app.suggestedTeamAlias || (personalAlias.slice(0, 59) + '_team'));
        if (aliasInput.value === personalAlias || aliasInput.value === teamAlias) aliasInput.value = sharing.value === 'fixed' ? teamAlias : personalAlias;
        sharingNote.textContent = sharing.value === 'fixed' ? 'Every authorized caller in this MCP Workspace will use this account and its permissions. An owner or admin manages it.' : 'Each person connects a private account. Your credentials are not shared.';
      };
      if (!state.canManageShared) {
        var authorityHint = document.createElement('div'); authorityHint.className = 'hint';
        authorityHint.textContent = app.personalWorkspaceIntegrationId ? 'Your personal account uses ' + text(app.personalAlias) + '.' : (app.alreadyConfigured ? 'Choose a personal alias from My apps, or ask an admin to enable one.' : 'Ask a workspace admin to enable this app.'); details.appendChild(authorityHint);
      }
      var addButton = document.createElement('button');
      addButton.className = 'btn primary';
      addButton.textContent = app.blockedReason ? 'Open settings' : (app.authType && app.authType !== 'NONE' ? 'Add + Connect' : 'Add');
      var reusePersonal = !state.canManageShared && !!app.personalWorkspaceIntegrationId;
      if (!state.canManageShared) { aliasInput.disabled = true; sharing.disabled = true; }
      if (reusePersonal) { addButton.textContent = 'Connect'; aliasInput.value = text(app.personalAlias); aliasInput.disabled = true; sharing.disabled = true; }
      addButton.disabled = !state.canManageShared && !reusePersonal && !app.blockedReason;
      addButton.onclick = function () {
        if (app.blockedReason) {
          setError(app.blockedReason, app.links || []);
          if (Array.isArray(app.links) && app.links[0]) openUrl(app.links[0].url);
          return;
        }
        if (reusePersonal) {
          var reconnectDone = setButtonBusy(addButton, 'Opening');
          callTool('weavz_connect_integration', {workspaceIntegrationId: app.personalWorkspaceIntegrationId, connectionStrategy: 'per_user'})
            .then(function(result) { var data = updateFromToolResult(result); openUrl(data && data.connectUrl); reconnectDone(); })
            .catch(function(error) { showError(error, 'Could not open the personal connection flow.'); reconnectDone(); });
          return;
        }
        var alias = aliasInput.value.trim();
        var done = setButtonBusy(addButton, 'Adding');
        callTool('weavz_add_integration', { integrationName: app.integrationName, alias: alias, connectionStrategy: sharing.value })
          .then(function (result) {
            if (resultErrorMessage(result)) {
              done();
              return;
            }
            var data = updateFromToolResult(result);
            if (data && data.added) {
              activeTab = 'configured';
              render();
              openUrl(data.connectUrl);
            }
            done();
          })
          .catch(function (error) {
            showError(error, 'Could not add that integration.');
            done();
          });
      };
      if (app.authType && app.authType !== 'NONE') { actions.appendChild(sharing); details.appendChild(sharingNote); }
      actions.appendChild(aliasInput);
      actions.appendChild(addButton);
      row.appendChild(logo);
      row.appendChild(details);
      row.appendChild(actions);
      appsEl.appendChild(row);
    });
    if (catalogResults.length > rowLimit) {
      var more = document.createElement('div');
      more.className = 'more-row';
      var copy = document.createElement('div');
      copy.className = 'more-copy';
      copy.setAttribute('aria-live', 'polite');
      copy.textContent = 'Showing ' + String(rowLimit) + ' of ' + String(catalogResults.length) + ' matches.';
      var button = document.createElement('button');
      button.className = 'btn';
      button.type = 'button';
      button.textContent = 'Show more';
      button.setAttribute('aria-label', 'Show 2 more app matches');
      button.onclick = function () {
        catalogVisibleCount = Math.min(catalogResults.length, rowLimit + INLINE_ROW_INCREMENT);
        renderCatalog();
        restoreListFocus(appsEl);
        mcp.sendSize();
      };
      more.appendChild(copy);
      more.appendChild(button);
      appsEl.appendChild(more);
    }
  }
  function renderPresentation() {
    document.body.classList.remove('empty-mode');
    document.body.classList.add('presentation-mode');
    $('notice').hidden = true;
    var presentationEl = $('presentation');
    var connectorEl = $('connector-view');
    var linksEl = $('presentation-links');
    presentationEl.classList.add('visible');
    connectorEl.style.display = 'none';
    $('presentation-title').textContent = text(state.title || 'Weavz');
    $('presentation-description').textContent = text(state.description || '');
    $('presentation-pill').textContent = state.view === 'approval_required' ? 'Approval' : 'Link';
    linksEl.innerHTML = '';
    var links = state.links || [];
    if (!links.length) {
      linksEl.innerHTML = '<div class="empty">No link is available for this item.</div>';
      return;
    }
    links.forEach(function (link) {
      var row = document.createElement('div');
      row.className = 'link-card';
      var info = document.createElement('div');
      var title = document.createElement('div');
      title.className = 'link-title';
      title.textContent = titleForLink(link);
      var detail = document.createElement('div');
      detail.className = 'link-detail';
      detail.textContent = detailForLink(link);
      info.appendChild(title);
      if (detail.textContent) info.appendChild(detail);
      var button = document.createElement('button');
      button.className = 'btn' + (link.primary ? ' primary' : '');
      button.textContent = actionForLink(link);
      button.onclick = function () { openUrl(link.url); };
      row.appendChild(info);
      row.appendChild(button);
      linksEl.appendChild(row);
    });
  }
  function render() {
    if (!state) {
      document.body.classList.toggle('empty-mode', boot.presentationOnly || !lastError);
      document.body.classList.remove('presentation-mode');
      $('notice').hidden = boot.presentationOnly || !lastError;
      $('notice-text').textContent = lastError;
      $('presentation').classList.remove('visible');
      $('connector-view').style.display = 'none';
      $('apps').innerHTML = '<div class="empty">Open the Weavz app to load your server workspace.</div>';
      return;
    }
    if (isPresentationState(state)) {
      renderPresentation();
      return;
    }
    document.body.classList.remove('empty-mode');
    document.body.classList.remove('presentation-mode');
    $('presentation').classList.remove('visible');
    $('connector-view').style.display = '';
    $('notice').hidden = !lastError;
    $('notice-text').textContent = lastError;
    var noticeLinks = $('notice-links');
    noticeLinks.innerHTML = '';
    lastErrorLinks.forEach(function (link) {
      var button = document.createElement('button');
      button.className = 'btn small notice-link';
      button.type = 'button';
      button.textContent = text(link.label || actionForLink(link));
      button.onclick = function () { openUrl(link.url); };
      noticeLinks.appendChild(button);
    });
    noticeLinks.hidden = lastErrorLinks.length === 0;
    $('workspace-name').textContent = state.workspace && state.workspace.name ? state.workspace.name : 'Weavz Agent MCP';
    $('workspace-subtitle').textContent = state.server && state.server.name ? state.server.name : 'MCP app workspace';
    $('host-pill').textContent = state.provider || 'MCP App';
    $('connected-pill').textContent = String(state.connectedCount || 0) + ' connected';
    $('tool-count').textContent = String(state.toolCount || 0);
    var pendingApprovals = Number(state.pendingApprovals || 0);
    $('approval-count').textContent = String(pendingApprovals);
    $('approval-pill').textContent = String(pendingApprovals) + ' pending';
    $('approval-title').textContent = pendingApprovals > 0
      ? String(pendingApprovals) + ' pending approval' + (pendingApprovals === 1 ? '' : 's')
      : 'No pending approvals';
    $('approval-copy').textContent = pendingApprovals > 0
      ? 'Review pending actions before they continue.'
      : 'Requests waiting for your approval will appear here.';
    $('approval-card').classList.toggle('has-pending', pendingApprovals > 0);
    $('approvals-link').classList.toggle('primary', pendingApprovals > 0);
    $('approvals-link').textContent = pendingApprovals > 0 ? 'Review approvals' : 'Open approvals';
    $('tab-configured').classList.toggle('active', activeTab === 'configured');
    $('tab-add').classList.toggle('active', activeTab === 'add');
    $('tab-configured').setAttribute('aria-selected', activeTab === 'configured' ? 'true' : 'false');
    $('tab-add').setAttribute('aria-selected', activeTab === 'add' ? 'true' : 'false');
    $('configured-view').hidden = activeTab !== 'configured';
    $('add-view').hidden = activeTab !== 'add';
    renderApps();
    renderCatalog();
  }
  $('search').addEventListener('input', function (event) {
    query = event.target.value.trim().toLowerCase();
    resetConfiguredVisibleCount();
    renderApps();
    mcp.sendSize();
  });
  function searchCatalog(button) {
    catalogLoading = true;
    renderCatalog();
    var done = setButtonBusy(button, 'Searching');
    return callTool('weavz_search_integrations', { query: catalogQuery })
      .then(updateFromToolResult)
      .then(function () {
        catalogLoading = false;
        done();
        renderCatalog();
      })
      .catch(function (error) {
        catalogLoading = false;
        showError(error, 'Could not search integrations.');
        done();
        renderCatalog();
      });
  }
  $('tab-configured').onclick = function () {
    activeTab = 'configured';
    render();
    mcp.sendSize();
  };
  $('tab-add').onclick = function () {
    activeTab = 'add';
    render();
    mcp.sendSize();
    if (!catalogResults.length && !catalogLoading) searchCatalog($('catalog-search-button'));
  };
  $('catalog-search').addEventListener('input', function (event) {
    catalogQuery = event.target.value.trim();
    resetCatalogVisibleCount();
  });
  $('catalog-search').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') searchCatalog($('catalog-search-button'));
  });
  $('catalog-search-button').onclick = function () { searchCatalog($('catalog-search-button')); };
  $('refresh').onclick = function () { refreshConnectorState(); };
  $('dashboard').onclick = function () {
    var url = state && (state.mcpServerUrl || state.dashboardUrl) ? (state.mcpServerUrl || state.dashboardUrl) : boot.dashboardUrl;
    openUrl(url);
  };
  $('approvals-link').onclick = function () {
    var url = state && (state.approvalsUrl || state.dashboardUrl) ? (state.approvalsUrl || state.dashboardUrl) : boot.dashboardUrl;
    openUrl(url);
  };
  $('skills-link').onclick = function () {
    var url = state && state.skillsUrl ? state.skillsUrl : boot.dashboardUrl + '/skills';
    openUrl(url);
  };
  $('notice-dismiss').onclick = clearError;
  if (window.ResizeObserver) {
    var resizeObserver = new ResizeObserver(function () { mcp.sendSize(); });
    var shellEl = document.querySelector('.shell');
    if (shellEl) resizeObserver.observe(shellEl);
  }
  window.addEventListener('openai:set_globals', function (event) {
    if (event.detail && event.detail.globals) applyWeavzMcpHostContext(event.detail.globals);
    if (event.detail && event.detail.globals && event.detail.globals.toolOutput) {
      state = displayStateFrom(event.detail.globals.toolOutput);
      render();
      mcp.sendSize();
    }
  }, { passive: true });
  if (window.openai) applyWeavzMcpHostContext(window.openai);
  state = displayStateFrom(window.openai && window.openai.toolOutput ? window.openai.toolOutput : boot.initialState);
  render();
  mcp.sendSize();
})();
</script>
</body>
</html>`
}

export async function buildWeavzMcpAppUiMeta(config: RuntimeConfig, context: McpAppResourceContext = {}) {
  const connectorUrl = context.serverUrl || `${config.publicUrl.replace(/\/$/, '')}/mcp/weavz`
  const origins = [config.publicUrl, config.dashboardUrl].filter((value): value is string => !!value).map(value => new URL(value).origin)
  const domain = context.provider === 'claude'
    ? await claudeMcpContentDomain(connectorUrl)
    : context.provider === 'chatgpt' ? new URL(config.publicUrl).origin : undefined
  return {
    ...(domain ? { domain } : {}),
    prefersBorder: false,
    csp: {
      connectDomains: origins,
      resourceDomains: origins,
      baseUriDomains: origins,
    },
  }
}

export async function buildWeavzMcpAppResource(config: RuntimeConfig, initialState?: Record<string, unknown>, context?: McpAppResourceContext) {
  const origins = [config.publicUrl, config.dashboardUrl].filter((value): value is string => !!value).map(value => new URL(value).origin)
  const uiMeta = await buildWeavzMcpAppUiMeta(config, context)
  return {
    uri: WEAVZ_MCP_APP_RESOURCE_URI,
    mimeType: WEAVZ_MCP_APP_MIME_TYPE,
    text: renderWeavzMcpAppHtml(config, initialState),
    _meta: {
      ui: uiMeta,
      'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'] },
      'openai/widgetCSP': {
        connect_domains: origins,
        resource_domains: origins,
        redirect_domains: origins,
      },
      'openai/widgetDescription': 'Shows your Weavz MCP app workspace, connected integrations, approvals, and connection actions.',
    },
  }
}

export async function buildWeavzMcpPresentationResource(config: RuntimeConfig, context?: McpAppResourceContext) {
  const origins = [config.publicUrl, config.dashboardUrl].filter((value): value is string => !!value).map(value => new URL(value).origin)
  const uiMeta = await buildWeavzMcpAppUiMeta(config, context)
  return {
    uri: WEAVZ_MCP_PRESENTATION_RESOURCE_URI,
    mimeType: WEAVZ_MCP_APP_MIME_TYPE,
    text: renderWeavzMcpAppHtml(config, undefined, { presentationOnly: true }),
    _meta: {
      ui: uiMeta,
      'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'] },
      'openai/widgetCSP': {
        connect_domains: origins,
        resource_domains: origins,
        redirect_domains: origins,
      },
      'openai/widgetDescription': 'Shows Weavz approval and generated-link actions for a tool result.',
    },
  }
}
