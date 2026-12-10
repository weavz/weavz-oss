import { useMemo, useState } from 'react'
import { AlertTriangle, BarChart3, Table2 } from 'lucide-react'
import { cn } from '@/lib/utils'

const DASHBOARD_TYPE = 'weavz.dynamic_dashboard'

type Widget = {
  id: string
  type: string
  title: string
  description?: string
  value?: unknown
  delta?: number
  deltaPercent?: number
  format?: string
  metric?: string
  metrics?: string[]
  dimension?: string
  data?: Array<Record<string, unknown>>
  columns?: string[]
  text?: string
}

type DashboardEnvelope = {
  type: typeof DASHBOARD_TYPE
  title: string
  description?: string
  summary?: string
  warnings?: string[]
  stats?: Record<string, unknown>
  spec?: {
    layout?: {
      sections?: Array<{ id: string; title?: string; columns?: number; widgetIds: string[] }>
    }
    widgets?: Widget[]
  }
}

export function extractDynamicDashboardEnvelope(value: unknown): DashboardEnvelope | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record.type === DASHBOARD_TYPE) return record as DashboardEnvelope
  if (record.output && typeof record.output === 'object' && (record.output as Record<string, unknown>).type === DASHBOARD_TYPE) {
    return record.output as DashboardEnvelope
  }
  if (record.data && typeof record.data === 'object') return extractDynamicDashboardEnvelope(record.data)
  if (record.structuredContent && typeof record.structuredContent === 'object') return extractDynamicDashboardEnvelope(record.structuredContent)
  if (record.dashboard && typeof record.dashboard === 'object') return extractDynamicDashboardEnvelope(record.dashboard)
  return null
}

export function DynamicDashboardPreview({ dashboard, className }: { dashboard: DashboardEnvelope; className?: string }) {
  const widgets = dashboard.spec?.widgets ?? []
  const byId = new Map(widgets.map(widget => [widget.id, widget]))
  const sections = dashboard.spec?.layout?.sections?.length
    ? dashboard.spec.layout.sections
    : [{ id: 'main', widgetIds: widgets.map(widget => widget.id), columns: 2 }]

  return (
    <div className={cn('space-y-3 rounded-md border border-border bg-background p-3', className)}>
      <div className="flex flex-col gap-3 border-b border-border pb-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">{dashboard.title || 'Dynamic Dashboard'}</h3>
          {dashboard.description && <p className="mt-1 text-xs text-muted-foreground">{dashboard.description}</p>}
          {dashboard.summary && <p className="mt-1 text-xs leading-5 text-muted-foreground">{dashboard.summary}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          <span className="rounded-full border border-border bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground">
            {String(dashboard.stats?.widgetCount ?? widgets.length)} widgets
          </span>
          <span className="rounded-full border border-border bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground">
            {String(dashboard.stats?.datasetCount ?? 0)} datasets
          </span>
        </div>
      </div>

      {dashboard.warnings?.length ? (
        <div className="rounded-md border border-amber-500/25 bg-amber-500/5 p-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
            <AlertTriangle className="size-3.5" /> Warnings
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
            {dashboard.warnings.slice(0, 5).map((warning, index) => <li key={index}>{warning}</li>)}
          </ul>
        </div>
      ) : null}

      {sections.map(section => (
        <section key={section.id} className="space-y-2">
          {section.title && <h4 className="text-xs font-medium text-muted-foreground">{section.title}</h4>}
          <div className="grid gap-2 md:grid-cols-12">
            {section.widgetIds.map(id => {
              const widget = byId.get(id)
              if (!widget) return null
              return <PreviewWidget key={id} widget={widget} />
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

function PreviewWidget({ widget }: { widget: Widget }) {
  const isMetric = widget.type === 'metric' || widget.type === 'comparison_metric'
  const isTable = widget.type === 'table' || widget.type === 'json'
  return (
    <div className={cn(
      'min-w-0 rounded-md border border-border bg-card p-2',
      isMetric ? 'md:col-span-3' : isTable ? 'md:col-span-12' : 'md:col-span-6',
    )}>
      <div className="flex items-center gap-1.5">
        {isTable ? <Table2 className="size-3.5 text-muted-foreground" /> : !isMetric ? <BarChart3 className="size-3.5 text-muted-foreground" /> : null}
        <h5 className="truncate text-xs font-medium">{widget.title}</h5>
      </div>
      {widget.description && <p className="mt-1 text-[11px] text-muted-foreground">{widget.description}</p>}
      {isMetric ? <MetricWidget widget={widget} /> : isTable ? <TableWidget widget={widget} /> : <ChartWidget widget={widget} />}
    </div>
  )
}

function MetricWidget({ widget }: { widget: Widget }) {
  const delta = typeof widget.delta === 'number' ? widget.delta : null
  return (
    <div className="pt-4">
      <div className="truncate text-2xl font-semibold tabular-nums">{formatValue(widget.value, widget.format)}</div>
      {delta !== null && (
        <div className={cn('mt-1 text-xs tabular-nums', delta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive')}>
          {delta >= 0 ? '+' : ''}{formatValue(delta, widget.format)}
          {typeof widget.deltaPercent === 'number' ? ` (${formatValue(widget.deltaPercent, 'number')}%)` : ''}
        </div>
      )}
    </div>
  )
}

function ChartWidget({ widget }: { widget: Widget }) {
  const rows = widget.data ?? []
  if (rows.length === 0) return <p className="mt-8 text-center text-xs text-muted-foreground">No chart data</p>
  if (widget.type === 'line' || widget.type === 'multi_line' || widget.type === 'area' || widget.type === 'timeline') {
    return <LineChart rows={rows} widget={widget} />
  }
  if (widget.type === 'scatter') return <ScatterChart rows={rows} />
  return <BarChart rows={rows} widget={widget} />
}

function BarChart({ rows, widget }: { rows: Array<Record<string, unknown>>; widget: Widget }) {
  const data = rows.slice(0, 14)
  const values = data.map(row => numberValue(row.value ?? (widget.metric ? row[widget.metric] : undefined)))
  const max = Math.max(1, ...values.map(v => Math.abs(v)))
  return (
    <svg viewBox="0 0 420 160" className="mt-2 h-44 w-full overflow-visible">
      {data.map((row, index) => {
        const width = Math.max(8, 330 / Math.max(1, data.length) - 5)
        const x = 42 + index * (330 / Math.max(1, data.length))
        const height = Math.max(1, Math.abs(values[index]) / max * 96)
        return (
          <g key={index}>
            <rect x={x} y={120 - height} width={width} height={height} rx={3} className={index % 2 ? 'fill-cyan-600/80' : 'fill-blue-600/80'} />
            <text x={x} y={146} className="fill-muted-foreground text-[9px]">{String(row.label ?? '').slice(0, 8)}</text>
          </g>
        )
      })}
      <text x={42} y={18} className="fill-muted-foreground text-[10px]">{formatValue(max, widget.format)}</text>
    </svg>
  )
}

function LineChart({ rows, widget }: { rows: Array<Record<string, unknown>>; widget: Widget }) {
  const metric = widget.metrics?.[0] || widget.metric || 'value'
  const values = rows.map(row => numberValue(row[metric]))
  const max = Math.max(1, ...values.map(v => Math.abs(v)))
  const points = rows.map((row, index) => [
    38 + index * (344 / Math.max(1, rows.length - 1)),
    122 - (numberValue(row[metric]) / max) * 96,
  ])
  return (
    <svg viewBox="0 0 420 160" className="mt-2 h-44 w-full overflow-visible">
      <polyline points={points.map(([x, y]) => `${x},${y}`).join(' ')} className="fill-none stroke-blue-600 stroke-[2.5]" />
      {points.filter((_, index) => index % Math.ceil(Math.max(1, points.length / 16)) === 0).map(([x, y], index) => (
        <circle key={index} cx={x} cy={y} r={2.8} className="fill-blue-600" />
      ))}
      <text x={38} y={18} className="fill-muted-foreground text-[10px]">{formatValue(max, widget.format)}</text>
    </svg>
  )
}

function ScatterChart({ rows }: { rows: Array<Record<string, unknown>> }) {
  const maxX = Math.max(1, ...rows.map(row => Math.abs(numberValue(row.x))))
  const maxY = Math.max(1, ...rows.map(row => Math.abs(numberValue(row.y))))
  return (
    <svg viewBox="0 0 420 160" className="mt-2 h-44 w-full overflow-visible">
      {rows.slice(0, 120).map((row, index) => (
        <circle key={index} cx={38 + (numberValue(row.x) / maxX) * 344} cy={122 - (numberValue(row.y) / maxY) * 96} r={3} className="fill-blue-600/70" />
      ))}
    </svg>
  )
}

function TableWidget({ widget }: { widget: Widget }) {
  const rows = widget.data ?? []
  const columns = widget.columns?.length ? widget.columns : Object.keys(rows[0] ?? {}).slice(0, 8)
  const [sortKey, setSortKey] = useState(columns[0] || '')
  const [direction, setDirection] = useState(1)
  const sorted = useMemo(() => {
    const copy = rows.slice(0, 100)
    if (!sortKey) return copy
    return copy.sort((a, b) => String(a[sortKey] ?? '').localeCompare(String(b[sortKey] ?? '')) * direction)
  }, [rows, sortKey, direction])

  if (rows.length === 0) return <p className="mt-8 text-center text-xs text-muted-foreground">No rows</p>
  return (
    <div className="mt-2 max-h-72 overflow-auto rounded-md border border-border">
      <table className="w-full border-collapse text-xs">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {columns.map(column => (
              <th
                key={column}
                className="cursor-pointer whitespace-nowrap border-b border-border px-2 py-1.5 text-left font-medium text-muted-foreground"
                onClick={() => {
                  setDirection(sortKey === column ? direction * -1 : 1)
                  setSortKey(column)
                }}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.slice(0, 25).map((row, index) => (
            <tr key={index}>
              {columns.map(column => (
                <td key={column} className="max-w-48 border-b border-border px-2 py-1.5 align-top text-foreground/85 break-words">
                  {formatValue(row[column])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function numberValue(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function formatValue(value: unknown, format?: string): string {
  if (value === null || value === undefined) return ''
  const numeric = numberValue(value)
  if (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))) {
    if (format === 'currency') return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(numeric)
    if (format === 'percent') return new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(numeric / 100)
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(numeric)
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}
