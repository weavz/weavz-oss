import type { RuntimeConfig } from '@weavz/core/providers'
import { MCP_APP_BRIDGE_SOURCE } from './app-bridge'
import { buildWeavzMcpAppUiMeta, WEAVZ_MCP_APP_MIME_TYPE, type McpAppResourceContext } from './app-ui'

export const WEAVZ_DYNAMIC_DASHBOARD_RESOURCE_URI = 'ui://weavz/dynamic-dashboard-v2.html'

export function dynamicDashboardPresentationMeta() {
  return {
    ui: { resourceUri: WEAVZ_DYNAMIC_DASHBOARD_RESOURCE_URI, visibility: ['model', 'app'] },
    'ui/resourceUri': WEAVZ_DYNAMIC_DASHBOARD_RESOURCE_URI,
    'openai/outputTemplate': WEAVZ_DYNAMIC_DASHBOARD_RESOURCE_URI,
    'openai/widgetAccessible': false,
    'openai/widgetDescription': 'Shows a read-only Weavz dynamic dashboard with charts, metrics, comparisons, and tables.',
    'openai/visibility': 'public',
  }
}

export async function buildDynamicDashboardResource(config: RuntimeConfig, context?: McpAppResourceContext) {
  const origins = [config.publicUrl, config.dashboardUrl].filter((value): value is string => !!value).map(value => new URL(value).origin)
  const uiMeta = await buildWeavzMcpAppUiMeta(config, context)
  return {
    uri: WEAVZ_DYNAMIC_DASHBOARD_RESOURCE_URI,
    mimeType: WEAVZ_MCP_APP_MIME_TYPE,
    text: renderDynamicDashboardHtml(),
    _meta: {
      ui: uiMeta,
      'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'] },
      'openai/widgetCSP': {
        connect_domains: origins,
        resource_domains: origins,
        redirect_domains: origins,
      },
      'openai/widgetDescription': 'Shows a read-only Weavz dynamic dashboard with charts, metrics, comparisons, and tables.',
    },
  }
}

function renderDynamicDashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
:root {
  color-scheme: light dark;
  --bg: var(--color-background-primary, light-dark(#f8fafc, #0b1117));
  --panel: var(--color-background-primary, light-dark(#ffffff, #111923));
  --panel-2: var(--color-background-secondary, light-dark(#f1f5f9, #151f2a));
  --fg: var(--color-text-primary, light-dark(#111827, #eef4f8));
  --muted: var(--color-text-secondary, light-dark(#64748b, #98a6b3));
  --border: var(--color-border-primary, light-dark(#dbe3ec, #243140));
  --accent: #2563eb;
  --accent-2: #0891b2;
  --ok: #16a34a;
  --warn: #d97706;
  --danger: #dc2626;
  --purple: #7c3aed;
  --pink: #db2777;
  --radius: 8px;
  font-family: var(--font-sans, Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 0; background: transparent; color: var(--fg); }
body { padding: 12px; }
.wrap { display: flex; flex-direction: column; gap: 12px; max-width: 1180px; margin: 0 auto; }
.header { display: flex; gap: 12px; justify-content: space-between; align-items: flex-start; border: 1px solid var(--border); background: var(--panel); border-radius: var(--radius); padding: 14px; }
.title { margin: 0; font-size: 18px; line-height: 1.25; letter-spacing: 0; }
.desc, .summary, .meta, .empty { margin: 4px 0 0; color: var(--muted); font-size: 12px; line-height: 1.45; }
.stats { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.pill { border: 1px solid var(--border); border-radius: 999px; padding: 4px 8px; font-size: 11px; color: var(--muted); background: var(--panel-2); white-space: nowrap; }
.warnings { border: 1px solid color-mix(in srgb, var(--warn) 35%, var(--border)); background: color-mix(in srgb, var(--warn) 9%, transparent); border-radius: var(--radius); padding: 10px 12px; }
.warnings h2, .section-title { margin: 0; font-size: 12px; letter-spacing: 0; }
.warnings ul { margin: 6px 0 0; padding-left: 16px; color: var(--muted); font-size: 12px; }
.section { display: flex; flex-direction: column; gap: 8px; }
.grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 8px; }
.widget { min-width: 0; grid-column: span 6; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); padding: 10px; overflow: hidden; }
.widget.metric { grid-column: span 3; min-height: 92px; }
.widget.table, .widget.json { grid-column: span 12; }
.widget.chart { min-height: 250px; }
.widget h3 { margin: 0; font-size: 12px; line-height: 1.3; letter-spacing: 0; color: var(--fg); }
.widget .sub { color: var(--muted); font-size: 11px; margin-top: 2px; }
.metric-value { margin-top: 14px; font-size: 26px; line-height: 1; font-variant-numeric: tabular-nums; font-weight: 650; }
.delta { margin-top: 8px; font-size: 12px; font-variant-numeric: tabular-nums; }
.delta.pos { color: var(--ok); }
.delta.neg { color: var(--danger); }
.svgbox { margin-top: 8px; width: 100%; height: 190px; }
svg { width: 100%; height: 100%; display: block; overflow: visible; }
.axis, .label { fill: var(--muted); font-size: 10px; }
.bar { fill: var(--accent); }
.bar.alt { fill: var(--accent-2); }
.line { fill: none; stroke: var(--accent); stroke-width: 2.5; }
.line.alt { stroke: var(--purple); }
.point { fill: var(--accent); opacity: .8; }
.slice-0 { fill: var(--accent); } .slice-1 { fill: var(--accent-2); } .slice-2 { fill: var(--purple); } .slice-3 { fill: var(--pink); } .slice-4 { fill: var(--ok); } .slice-5 { fill: var(--warn); }
.legend { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; color: var(--muted); font-size: 11px; }
.legend i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
th, td { border-bottom: 1px solid var(--border); text-align: left; padding: 7px 6px; vertical-align: top; }
th { color: var(--muted); font-weight: 600; cursor: pointer; user-select: none; }
td { color: var(--fg); max-width: 260px; overflow-wrap: anywhere; }
.pager { display: flex; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 8px; color: var(--muted); font-size: 11px; }
button { border: 1px solid var(--border); border-radius: 6px; background: var(--panel-2); color: var(--fg); padding: 4px 7px; font: inherit; cursor: pointer; }
button:disabled { opacity: .45; cursor: default; }
pre { margin: 8px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--fg); background: var(--panel-2); border: 1px solid var(--border); border-radius: 6px; padding: 8px; font-size: 11px; max-height: 360px; overflow: auto; }
@media (max-width: 760px) {
  body { padding: 8px; }
  .header { flex-direction: column; }
  .stats { justify-content: flex-start; }
  .grid { grid-template-columns: 1fr; }
  .widget, .widget.table, .widget.json { grid-column: auto !important; }
  .metric-value { font-size: 22px; }
}
</style>
</head>
<body>
<main class="wrap" id="app" aria-live="polite"></main>
<script>
${MCP_APP_BRIDGE_SOURCE}
const colors = ['var(--accent)','var(--accent-2)','var(--purple)','var(--pink)','var(--ok)','var(--warn)'];
let current = null;
function h(tag, attrs, children) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v == null ? '' : String(v);
    else el.setAttribute(k, String(v));
  }
  for (const child of children || []) el.append(child);
  return el;
}
function fmt(v, format) {
  if (v == null) return '';
  const n = Number(v);
  if (Number.isFinite(n)) {
    if (format === 'currency') return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(n);
    if (format === 'percent') return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(n / 100);
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n);
  }
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}
function getOutput() {
  return (window.openai && window.openai.toolOutput) || current || null;
}
function render(output) {
  current = output;
  queueMicrotask(() => bridge.notify('ui/notifications/size-changed', { width: window.innerWidth, height: document.documentElement.scrollHeight }));
  const app = document.getElementById('app');
  app.textContent = '';
  if (!output || output.type !== 'weavz.dynamic_dashboard') {
    app.append(h('div', { class: 'widget' }, [h('h3', { text: 'Waiting for dashboard results' }), h('p', { class: 'empty', text: 'Dashboard data will appear here when the tool finishes. A text summary is also available in the conversation.' })]));
    return;
  }
  const header = h('section', { class: 'header' }, [
    h('div', null, [h('h1', { class: 'title', text: output.title || 'Dynamic Dashboard' }), output.description ? h('p', { class: 'desc', text: output.description }) : document.createTextNode(''), h('p', { class: 'summary', text: output.summary || '' })]),
    h('div', { class: 'stats' }, [
      h('span', { class: 'pill', text: (output.stats?.datasetCount || 0) + ' datasets' }),
      h('span', { class: 'pill', text: (output.stats?.widgetCount || 0) + ' widgets' }),
      h('span', { class: 'pill', text: (output.stats?.sampledRows || 0) + ' rows shown' })
    ])
  ]);
  app.append(header);
  if (output.warnings && output.warnings.length) {
    app.append(h('section', { class: 'warnings' }, [h('h2', { text: 'Warnings' }), h('ul', null, output.warnings.slice(0, 8).map(w => h('li', { text: w }))) ]));
  }
  const spec = output.spec || { layout: { sections: [] }, widgets: [] };
  const byId = new Map((spec.widgets || []).map(w => [w.id, w]));
  for (const section of spec.layout?.sections || [{ id: 'main', widgetIds: (spec.widgets || []).map(w => w.id), columns: 2 }]) {
    const el = h('section', { class: 'section' }, []);
    if (section.title) el.append(h('h2', { class: 'section-title', text: section.title }));
    const grid = h('div', { class: 'grid' }, []);
    for (const id of section.widgetIds || []) {
      const widget = byId.get(id);
      if (widget) grid.append(renderWidget(widget));
    }
    el.append(grid);
    app.append(el);
  }
}
function widgetClass(widget) {
  if (widget.type === 'metric' || widget.type === 'comparison_metric') return 'widget metric';
  if (widget.type === 'table' || widget.type === 'json') return 'widget ' + widget.type;
  return 'widget chart';
}
function renderWidget(widget) {
  const el = h('article', { class: widgetClass(widget) }, [h('h3', { text: widget.title || widget.id }), widget.description ? h('div', { class: 'sub', text: widget.description }) : document.createTextNode('')]);
  if (widget.type === 'metric' || widget.type === 'comparison_metric') return renderMetric(el, widget);
  if (widget.type === 'table') return renderTable(el, widget);
  if (widget.type === 'json') { el.append(h('pre', { text: JSON.stringify(widget.data || widget.value || {}, null, 2) })); return el; }
  if (widget.type === 'alert' || widget.type === 'text' || widget.type === 'list') { el.append(h('p', { class: 'empty', text: widget.text || JSON.stringify(widget.data || '') })); return el; }
  renderChart(el, widget);
  return el;
}
function renderMetric(el, widget) {
  el.append(h('div', { class: 'metric-value', text: fmt(widget.value, widget.format) }));
  if (widget.delta != null) {
    const cls = Number(widget.delta) >= 0 ? 'delta pos' : 'delta neg';
    const pct = widget.deltaPercent == null ? '' : ' (' + fmt(widget.deltaPercent, 'number') + '%)';
    el.append(h('div', { class: cls, text: (Number(widget.delta) >= 0 ? '+' : '') + fmt(widget.delta, widget.format) + pct }));
  }
  return el;
}
function renderChart(el, widget) {
  const box = h('div', { class: 'svgbox' }, []);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 640 220');
  if (widget.type === 'line' || widget.type === 'multi_line' || widget.type === 'area' || widget.type === 'timeline') drawLine(svg, widget);
  else if (widget.type === 'pie' || widget.type === 'donut') drawDonut(svg, widget);
  else if (widget.type === 'scatter') drawScatter(svg, widget);
  else drawBars(svg, widget);
  box.append(svg);
  el.append(box);
}
function nums(rows, key) { return (rows || []).map(r => Number(r[key] ?? r.value)).filter(Number.isFinite); }
function maxVal(values) { return Math.max(1, ...values.map(v => Math.abs(v))); }
function drawBars(svg, widget) {
  const rows = (widget.data || []).slice(0, 18);
  const values = rows.map(r => Number(r.value ?? r[widget.metric] ?? 0));
  const max = maxVal(values);
  rows.forEach((row, i) => {
    const w = Math.max(8, 560 / Math.max(1, rows.length) - 6);
    const x = 50 + i * (560 / Math.max(1, rows.length));
    const hgt = Math.max(1, Math.abs(values[i]) / max * 145);
    const y = 172 - hgt;
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', x); rect.setAttribute('y', y); rect.setAttribute('width', w); rect.setAttribute('height', hgt); rect.setAttribute('rx', '3'); rect.setAttribute('class', i % 2 ? 'bar alt' : 'bar');
    svg.append(rect);
    text(svg, x, 200, String(row.label ?? row[widget.dimension] ?? '').slice(0, 9), 'label');
  });
  text(svg, 50, 24, fmt(max, widget.format), 'axis');
}
function drawLine(svg, widget) {
  const rows = widget.data || [];
  const metric = (widget.metrics && widget.metrics[0]) || widget.metric || 'value';
  const values = nums(rows, metric);
  const max = maxVal(values);
  const pts = rows.map((row, i) => [50 + i * (540 / Math.max(1, rows.length - 1)), 175 - (Number(row[metric] || 0) / max * 145)]);
  path(svg, pts, 'line');
  if (widget.metrics && widget.metrics[1]) {
    const metric2 = widget.metrics[1];
    const values2 = nums(rows, metric2);
    const max2 = maxVal(values2);
    path(svg, rows.map((row, i) => [50 + i * (540 / Math.max(1, rows.length - 1)), 175 - (Number(row[metric2] || 0) / max2 * 145)]), 'line alt');
  }
  pts.filter((_, i) => i % Math.ceil(Math.max(1, pts.length / 16)) === 0).forEach(([x, y]) => circle(svg, x, y, 2.6));
  text(svg, 50, 24, fmt(max, widget.format), 'axis');
}
function drawScatter(svg, widget) {
  const rows = widget.data || [];
  const xs = nums(rows, 'x'); const ys = nums(rows, 'y');
  const maxX = maxVal(xs); const maxY = maxVal(ys);
  rows.slice(0, 180).forEach(row => circle(svg, 50 + Number(row.x || 0) / maxX * 540, 175 - Number(row.y || 0) / maxY * 145, 3.2));
}
function drawDonut(svg, widget) {
  const rows = (widget.data || []).slice(0, 8);
  const total = rows.reduce((s, r) => s + Math.max(0, Number(r.value || 0)), 0) || 1;
  let start = -Math.PI / 2;
  rows.forEach((row, i) => {
    const value = Math.max(0, Number(row.value || 0));
    const end = start + (value / total) * Math.PI * 2;
    const p = arc(320, 100, 72, widget.type === 'donut' ? 38 : 0, start, end);
    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.setAttribute('d', p); pathEl.setAttribute('class', 'slice-' + (i % 6));
    svg.append(pathEl);
    start = end;
  });
  text(svg, 286, 106, fmt(total, widget.format), 'axis');
}
function text(svg, x, y, value, cls) { const t = document.createElementNS('http://www.w3.org/2000/svg', 'text'); t.setAttribute('x', x); t.setAttribute('y', y); t.setAttribute('class', cls); t.textContent = value; svg.append(t); }
function circle(svg, x, y, r) { const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', r); c.setAttribute('class', 'point'); svg.append(c); }
function path(svg, points, cls) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', points.map((pt, i) => (i ? 'L' : 'M') + pt[0].toFixed(1) + ' ' + pt[1].toFixed(1)).join(' ')); p.setAttribute('class', cls); svg.append(p); }
function polar(cx, cy, r, a) { return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
function arc(cx, cy, r, inner, start, end) {
  const large = end - start > Math.PI ? 1 : 0; const p1 = polar(cx, cy, r, start); const p2 = polar(cx, cy, r, end);
  if (!inner) return 'M ' + cx + ' ' + cy + ' L ' + p1.join(' ') + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + p2.join(' ') + ' Z';
  const q1 = polar(cx, cy, inner, end); const q2 = polar(cx, cy, inner, start);
  return 'M ' + p1.join(' ') + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + p2.join(' ') + ' L ' + q1.join(' ') + ' A ' + inner + ' ' + inner + ' 0 ' + large + ' 0 ' + q2.join(' ') + ' Z';
}
function renderTable(el, widget) {
  let rows = (widget.data || []).slice();
  const columns = widget.columns || Object.keys(rows[0] || {}).slice(0, 8);
  let page = 0; let sortKey = null; let dir = 1; const size = 25;
  const container = h('div', null, []); el.append(container);
  function draw() {
    container.textContent = '';
    const table = h('table', null, []);
    const head = h('thead', null, [h('tr', null, columns.map(col => {
      const th = h('th', { text: col }, []);
      th.addEventListener('click', () => { dir = sortKey === col ? -dir : 1; sortKey = col; rows.sort((a,b) => String(a[col] ?? '').localeCompare(String(b[col] ?? '')) * dir); page = 0; draw(); });
      return th;
    }))]);
    const bodyRows = rows.slice(page * size, page * size + size).map(row => h('tr', null, columns.map(col => h('td', { text: fmt(row[col]) }, []))));
    table.append(head, h('tbody', null, bodyRows));
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const prev = h('button', { text: 'Prev' }, []); prev.disabled = page === 0; prev.onclick = () => { page = Math.max(0, page - 1); draw(); };
    const next = h('button', { text: 'Next' }, []); next.disabled = page >= pages - 1; next.onclick = () => { page = Math.min(pages - 1, page + 1); draw(); };
    container.append(table, h('div', { class: 'pager' }, [prev, h('span', { text: 'Page ' + (page + 1) + ' of ' + pages }, []), next]));
  }
  draw();
  return el;
}
const bridge = createWeavzMcpAppBridge({
  name: 'weavz-dashboard',
  onToolResult: result => render(result && result.structuredContent ? result.structuredContent : result),
  onHostContext: applyWeavzMcpHostContext,
});
bridge.connect().catch(() => {
  if (!(window.openai && window.openai.toolOutput)) document.getElementById('app').textContent = 'This client could not load the dashboard view. Read the text summary in the conversation or ask for a table.';
});
window.addEventListener('openai:set_globals', event => {
  if (event.detail && event.detail.globals && event.detail.globals.toolOutput) render(event.detail.globals.toolOutput);
});
render(getOutput());
</script>
</body>
</html>`
}
