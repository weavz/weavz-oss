export const DYNAMIC_DASHBOARD_TYPE = 'weavz.dynamic_dashboard'
export const DYNAMIC_DASHBOARD_VERSION = '1.0'
export const DYNAMIC_DASHBOARD_VIEW = 'dynamic_dashboard'

const MAX_DATASETS = 10
const MAX_DISPLAY_ROWS = 1000
const MAX_DISPLAY_CELLS = 20_000
const MAX_WIDGETS = 12
const MAX_STRING_CELL_LENGTH = 2_000
const MAX_ENVELOPE_BYTES = 256 * 1024
const MAX_FIELD_SUMMARIES = 80
const MAX_FIELD_EXAMPLES = 3
const MAX_SAMPLE_ROWS = 25
const MAX_SAMPLE_COLUMNS = 12
const PROFILE_SAMPLE_ROWS = 500
const SENSITIVE_FIELD_RE = /(password|passwd|pwd|token|secret|api[\s_-]?key|authorization|cookie|session|credential|private[\s_-]?key)/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

export type DashboardIntent = 'overview' | 'comparison' | 'trend' | 'operations' | 'funnel' | 'finance' | 'report'
export type DashboardDatasetRole = 'primary' | 'comparison' | 'baseline' | 'target' | 'detail' | 'reference'
export type DashboardWidgetType =
  | 'metric'
  | 'comparison_metric'
  | 'table'
  | 'bar'
  | 'grouped_bar'
  | 'stacked_bar'
  | 'line'
  | 'multi_line'
  | 'area'
  | 'pie'
  | 'donut'
  | 'scatter'
  | 'histogram'
  | 'heatmap'
  | 'timeline'
  | 'list'
  | 'text'
  | 'json'
  | 'alert'

export type DashboardFieldKind =
  | 'number'
  | 'currency'
  | 'percent'
  | 'date'
  | 'string'
  | 'enum'
  | 'boolean'
  | 'object'
  | 'array'
  | 'null'
  | 'mixed'

export type DashboardRedactionMode = 'default' | 'strict' | 'off'

export interface DashboardSource {
  alias?: string
  action?: string
  description?: string
}

export interface DashboardDatasetInput {
  id: string
  label?: string
  data: unknown
  source?: DashboardSource
  role?: DashboardDatasetRole
}

export interface DashboardHints {
  title?: string
  description?: string
  intent?: DashboardIntent
  audience?: string
  layoutHint?: 'compact' | 'balanced' | 'wide' | 'single_column'
  timeField?: string
  primaryMetric?: string
  primaryDimension?: string
  groupBy?: string
  compareBy?: string
  baselineDatasetId?: string
  maxRows?: number
  theme?: 'system' | 'light' | 'dark'
  redactionMode?: DashboardRedactionMode
}

export interface DashboardFieldProfile {
  name: string
  kind: DashboardFieldKind
  types: Record<string, number>
  nonNullCount: number
  nullCount: number
  uniqueCount: number
  examples: unknown[]
  min?: number
  max?: number
  sum?: number
  average?: number
  sensitive?: boolean
}

export interface DashboardDatasetProfile {
  id: string
  label: string
  role?: DashboardDatasetRole
  rowCount: number
  sampledRows: number
  fieldCount: number
  fields: DashboardFieldProfile[]
  warnings: string[]
  candidateDimensions: string[]
  candidateMetrics: string[]
  candidateTimeFields: string[]
}

export interface DashboardChartSuggestion {
  widgetType: DashboardWidgetType
  datasetId: string
  title: string
  confidence: number
  fields: Record<string, string | string[]>
  reason: string
}

export interface ProfileDataInput {
  datasets: DashboardDatasetInput[]
  hints?: DashboardHints
}

export interface ProfileDataResult {
  datasets: DashboardDatasetProfile[]
  suggestions: DashboardChartSuggestion[]
  warnings: string[]
  stats: {
    datasetCount: number
    totalRows: number
    sampledRows: number
  }
}

export interface DashboardLayoutSection {
  id: string
  title?: string
  columns: number
  widgetIds: string[]
}

export interface DashboardWidget {
  id: string
  type: DashboardWidgetType
  title: string
  description?: string
  datasetId?: string
  compareDatasetId?: string
  dimension?: string
  metric?: string
  metrics?: string[]
  timeField?: string
  groupBy?: string
  value?: unknown
  delta?: number
  deltaPercent?: number
  format?: 'number' | 'currency' | 'percent' | 'date' | 'text'
  data?: Array<Record<string, unknown>>
  columns?: string[]
  severity?: 'info' | 'warning' | 'error' | 'success'
  text?: string
}

export interface DashboardSpec {
  layout: {
    sections: DashboardLayoutSection[]
    columns?: number
  }
  widgets: DashboardWidget[]
  filters?: Array<{ id: string; label: string; field: string; datasetId: string; type: 'select' | 'date_range' | 'number_range' }>
  formatting?: Record<string, { type: 'number' | 'currency' | 'percent' | 'date' | 'text'; currency?: string; precision?: number }>
}

export interface DashboardEnvelope {
  type: typeof DYNAMIC_DASHBOARD_TYPE
  version: typeof DYNAMIC_DASHBOARD_VERSION
  title: string
  description?: string
  summary: string
  datasets: Array<{
    id: string
    label: string
    role?: DashboardDatasetRole
    source?: DashboardSource
    rowCount: number
    sampledRows: number
    fieldCount: number
    fields: DashboardFieldProfile[]
    sampleRows: Array<Record<string, unknown>>
    truncated: boolean
  }>
  spec: DashboardSpec
  warnings: string[]
  stats: {
    datasetCount: number
    rowCounts: Record<string, number>
    sampledRows: number
    fieldCounts: Record<string, number>
    widgetCount: number
  }
}

export interface SuggestDashboardInput extends ProfileDataInput {
  title?: string
  description?: string
  intent?: DashboardIntent
  audience?: string
  layoutHint?: DashboardHints['layoutHint']
  timeField?: string
  primaryMetric?: string
  primaryDimension?: string
  groupBy?: string
  compareBy?: string
  baselineDatasetId?: string
  maxRows?: number
  theme?: DashboardHints['theme']
  redactionMode?: DashboardHints['redactionMode']
}

export interface ValidateDashboardInput {
  datasets: DashboardDatasetInput[]
  spec: DashboardSpec
}

export interface ValidateDashboardResult {
  valid: boolean
  blockingIssues: string[]
  repairHints: string[]
  warnings: string[]
  stats: {
    widgetCount: number
    datasetCount: number
  }
}

export interface RenderDashboardInput extends SuggestDashboardInput {
  spec?: DashboardSpec
}

type NormalizedDataset = DashboardDatasetInput & {
  label: string
  rows: Array<Record<string, unknown>>
  originalRowCount: number
  truncated: boolean
}

const WIDGET_TYPES = new Set<DashboardWidgetType>([
  'metric', 'comparison_metric', 'table', 'bar', 'grouped_bar', 'stacked_bar', 'line', 'multi_line',
  'area', 'pie', 'donut', 'scatter', 'histogram', 'heatmap', 'timeline', 'list', 'text', 'json', 'alert',
])

export function isDynamicDashboardEnvelope(value: unknown): value is DashboardEnvelope {
  return !!value && typeof value === 'object' && (value as { type?: unknown }).type === DYNAMIC_DASHBOARD_TYPE
}

export function profileData(input: ProfileDataInput): ProfileDataResult {
  const hints = input.hints || {}
  const normalized = normalizeDatasets(input.datasets, hints)
  const profiles = normalized.map(dataset => profileDataset(dataset, hints))
  const suggestions = suggestChartsFromProfiles(profiles, hints)
  const warnings = [
    ...((input.datasets?.length || 0) > MAX_DATASETS ? [`Only the first ${MAX_DATASETS} datasets were used.`] : []),
    ...normalized.flatMap(dataset => dataset.truncated ? [`Dataset ${dataset.id} was truncated to ${dataset.rows.length} display rows.`] : []),
    ...profiles.flatMap(profile => profile.warnings),
  ]
  return {
    datasets: profiles,
    suggestions,
    warnings: uniqueStrings(warnings),
    stats: {
      datasetCount: profiles.length,
      totalRows: normalized.reduce((sum, dataset) => sum + dataset.originalRowCount, 0),
      sampledRows: profiles.reduce((sum, profile) => sum + profile.sampledRows, 0),
    },
  }
}

export function suggestDashboard(input: SuggestDashboardInput): { spec: DashboardSpec; profile: ProfileDataResult; warnings: string[] } {
  const hints = hintsFromInput(input)
  const normalized = normalizeDatasets(input.datasets, hints)
  const profile = profileData({ datasets: input.datasets, hints })
  const widgets = buildWidgets(normalized, profile.datasets, hints).slice(0, MAX_WIDGETS)
  const spec = buildSpec(widgets, hints)
  const validation = validateDashboard({ datasets: input.datasets, spec })
  return {
    spec,
    profile,
    warnings: uniqueStrings([...profile.warnings, ...validation.warnings, ...validation.blockingIssues]),
  }
}

export function validateDashboard(input: ValidateDashboardInput): ValidateDashboardResult {
  const datasetIds = new Set((input.datasets || []).map(dataset => dataset.id))
  const blockingIssues: string[] = []
  const repairHints: string[] = []
  const warnings: string[] = []
  const ids = new Set<string>()

  if (!input.spec || typeof input.spec !== 'object') {
    blockingIssues.push('Dashboard spec must be an object.')
    repairHints.push('Call suggest_dashboard with datasets to create a valid spec.')
    return { valid: false, blockingIssues, repairHints, warnings, stats: { widgetCount: 0, datasetCount: datasetIds.size } }
  }

  if (!Array.isArray(input.spec.widgets) || input.spec.widgets.length === 0) {
    blockingIssues.push('Dashboard spec must include at least one widget.')
    repairHints.push('Add a table or metric widget that references one of the datasets.')
  }
  if (input.spec.widgets.length > MAX_WIDGETS) {
    blockingIssues.push(`Dashboard spec supports at most ${MAX_WIDGETS} widgets.`)
    repairHints.push('Remove low-priority widgets or combine related charts.')
  }

  for (const widget of input.spec.widgets || []) {
    if (!widget || typeof widget !== 'object') {
      blockingIssues.push('Each widget must be an object.')
      continue
    }
    if (!widget.id || typeof widget.id !== 'string') {
      blockingIssues.push('Each widget needs a string id.')
    } else if (ids.has(widget.id)) {
      blockingIssues.push(`Duplicate widget id: ${widget.id}`)
    } else {
      ids.add(widget.id)
    }
    if (!WIDGET_TYPES.has(widget.type)) {
      blockingIssues.push(`Unknown widget type: ${String(widget.type)}`)
      repairHints.push('Use one of the supported dashboard widget types.')
    }
    if (widget.datasetId && !datasetIds.has(widget.datasetId)) {
      blockingIssues.push(`Widget ${widget.id || '(unknown)'} references unknown dataset ${widget.datasetId}.`)
    }
    if (widget.compareDatasetId && !datasetIds.has(widget.compareDatasetId)) {
      blockingIssues.push(`Widget ${widget.id || '(unknown)'} references unknown comparison dataset ${widget.compareDatasetId}.`)
    }
    if (!widget.title || typeof widget.title !== 'string') {
      warnings.push(`Widget ${widget.id || '(unknown)'} has no title.`)
    }
  }

  if (!input.spec.layout || !Array.isArray(input.spec.layout.sections)) {
    blockingIssues.push('Dashboard spec must include layout.sections.')
  } else {
    for (const section of input.spec.layout.sections) {
      for (const widgetId of section.widgetIds || []) {
        if (!ids.has(widgetId)) {
          blockingIssues.push(`Layout section ${section.id} references unknown widget ${widgetId}.`)
        }
      }
    }
  }

  if (datasetIds.size === 0) {
    blockingIssues.push('At least one dataset is required.')
    repairHints.push('Pass data as datasets: [{ id, label, data }].')
  }

  return {
    valid: blockingIssues.length === 0,
    blockingIssues,
    repairHints: uniqueStrings(repairHints),
    warnings: uniqueStrings(warnings),
    stats: {
      widgetCount: input.spec.widgets?.length || 0,
      datasetCount: datasetIds.size,
    },
  }
}

export function renderDashboard(input: RenderDashboardInput): DashboardEnvelope {
  const hints = hintsFromInput(input)
  const normalized = normalizeDatasets(input.datasets, hints)
  const suggested = input.spec
    ? { spec: input.spec, profile: profileData({ datasets: input.datasets, hints }), warnings: [] as string[] }
    : suggestDashboard(input)
  const validation = validateDashboard({ datasets: input.datasets, spec: suggested.spec })
  if (!validation.valid) {
    throw new Error(validation.blockingIssues.join('; '))
  }
  const profileById = new Map(suggested.profile.datasets.map(profile => [profile.id, profile]))
  const datasets = normalized.map(dataset => {
    const profile = profileById.get(dataset.id) || profileDataset(dataset, hints)
    const maxRows = clampInteger(hints.maxRows, 1, MAX_DISPLAY_ROWS, MAX_DISPLAY_ROWS)
    const sampleColumns = selectSampleColumns(profile, dataset.rows)
    return {
      id: dataset.id,
      label: dataset.label,
      role: dataset.role,
      source: sanitizeSource(dataset.source),
      rowCount: dataset.originalRowCount,
      sampledRows: Math.min(dataset.rows.length, maxRows),
      fieldCount: profile.fieldCount,
      fields: redactProfileFields(profile.fields, hints).slice(0, MAX_FIELD_SUMMARIES).map(trimFieldProfile),
      sampleRows: dataset.rows
        .slice(0, Math.min(MAX_SAMPLE_ROWS, maxRows))
        .map(row => pickKeys(row, sampleColumns)),
      truncated: dataset.truncated || dataset.rows.length > maxRows,
    }
  })
  const warnings = uniqueStrings([
    ...suggested.profile.warnings,
    ...suggested.warnings,
    ...validation.warnings,
    ...validation.blockingIssues.map(issue => `Spec issue: ${issue}`),
  ])
  const envelope: DashboardEnvelope = {
    type: DYNAMIC_DASHBOARD_TYPE,
    version: DYNAMIC_DASHBOARD_VERSION,
    title: truncateString(input.title || 'Dynamic Dashboard', 180),
    description: input.description ? truncateString(input.description, 800) : undefined,
    summary: buildSummary(datasets, suggested.spec, warnings),
    datasets,
    spec: trimSpecData(suggested.spec, hints),
    warnings,
    stats: {
      datasetCount: datasets.length,
      rowCounts: Object.fromEntries(datasets.map(dataset => [dataset.id, dataset.rowCount])),
      sampledRows: datasets.reduce((sum, dataset) => sum + dataset.sampledRows, 0),
      fieldCounts: Object.fromEntries(datasets.map(dataset => [dataset.id, dataset.fieldCount])),
      widgetCount: suggested.spec.widgets.length,
    },
  }
  return enforceEnvelopeLimit(envelope)
}

export function formatDashboardText(envelope: DashboardEnvelope): string {
  const lines = [
    `# ${envelope.title}`,
    envelope.description || '',
    envelope.summary,
    '',
    `Datasets: ${envelope.stats.datasetCount}. Widgets: ${envelope.stats.widgetCount}.`,
  ].filter(Boolean)
  if (envelope.warnings.length > 0) {
    lines.push('', 'Warnings:', ...envelope.warnings.slice(0, 8).map(warning => `- ${warning}`))
  }
  lines.push('', 'Rendered as a Weavz dynamic dashboard UI.')
  return lines.join('\n')
}

function hintsFromInput(input: SuggestDashboardInput): DashboardHints {
  return {
    title: input.title,
    description: input.description,
    intent: input.intent,
    audience: input.audience,
    layoutHint: input.layoutHint,
    timeField: input.timeField,
    primaryMetric: input.primaryMetric,
    primaryDimension: input.primaryDimension,
    groupBy: input.groupBy,
    compareBy: input.compareBy,
    baselineDatasetId: input.baselineDatasetId,
    maxRows: input.maxRows,
    theme: input.theme,
    redactionMode: input.redactionMode,
  }
}

function normalizeDatasets(datasets: DashboardDatasetInput[] | undefined, hints: DashboardHints): NormalizedDataset[] {
  if (!Array.isArray(datasets) || datasets.length === 0) throw new Error('At least one dataset is required.')
  const limited = datasets.slice(0, MAX_DATASETS)
  const maxRows = clampInteger(hints.maxRows, 1, MAX_DISPLAY_ROWS, MAX_DISPLAY_ROWS)
  return limited.map((dataset, index) => {
    const id = sanitizeId(dataset.id || `dataset_${index + 1}`)
    const rows = rowsFromData(dataset.data)
    const maxByCells = Math.max(1, Math.floor(MAX_DISPLAY_CELLS / Math.max(1, fieldNames(rows).length || 1)))
    const displayLimit = Math.min(maxRows, maxByCells, MAX_DISPLAY_ROWS)
    return {
      ...dataset,
      id,
      label: dataset.label || titleize(id),
      rows: rows.slice(0, displayLimit).map(row => redactRow(row, hints)),
      originalRowCount: rows.length,
      truncated: rows.length > displayLimit,
    }
  })
}

function rowsFromData(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data.map(rowFromValue)
  if (data && typeof data === 'object') {
    const object = data as Record<string, unknown>
    const arrayEntry = Object.entries(object).find(([, value]) => Array.isArray(value))
    if (arrayEntry && Array.isArray(arrayEntry[1])) return arrayEntry[1].map(rowFromValue)
    return [rowFromValue(object)]
  }
  return [{ value: data }]
}

function rowFromValue(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return { ...(value as Record<string, unknown>) }
  return { value }
}

function profileDataset(dataset: NormalizedDataset, hints: DashboardHints): DashboardDatasetProfile {
  const sample = dataset.rows.slice(0, PROFILE_SAMPLE_ROWS)
  const fields = fieldNames(sample).map(name => profileField(name, sample, hints))
  const warnings: string[] = []
  if (dataset.originalRowCount === 0) warnings.push(`Dataset ${dataset.id} is empty.`)
  if (dataset.truncated) warnings.push(`Dataset ${dataset.id} was truncated for display.`)
  const candidateDimensions = fields
    .filter(field => (field.kind === 'enum' || field.kind === 'string' || field.kind === 'boolean') && !field.sensitive)
    .filter(field => field.uniqueCount > 1 && field.uniqueCount <= 50)
    .map(field => field.name)
  const candidateMetrics = fields
    .filter(field => (field.kind === 'number' || field.kind === 'currency' || field.kind === 'percent') && !field.sensitive)
    .map(field => field.name)
  const candidateTimeFields = fields
    .filter(field => field.kind === 'date' && !field.sensitive)
    .map(field => field.name)
  if (candidateMetrics.length === 0) warnings.push(`Dataset ${dataset.id} has no clear numeric metrics.`)
  return {
    id: dataset.id,
    label: dataset.label,
    role: dataset.role,
    rowCount: dataset.originalRowCount,
    sampledRows: sample.length,
    fieldCount: fields.length,
    fields,
    warnings,
    candidateDimensions,
    candidateMetrics,
    candidateTimeFields,
  }
}

function profileField(name: string, rows: Array<Record<string, unknown>>, hints: DashboardHints): DashboardFieldProfile {
  const values = rows.map(row => row[name])
  const sensitive = isSensitiveField(name) || name === REDACTED_FIELD_NAME
  const nonNull = values.filter(value => value !== null && value !== undefined)
  const kinds = nonNull.map(classifyValue)
  const types = countStrings(kinds)
  const kind = dominantKind(kinds, values, name)
  const parsedNumbers = nonNull.map(value => parseNumberish(value)).filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  const examples = uniqueValues(nonNull.map(value => redactCell(name, value, hints))).slice(0, 5)
  return {
    name: redactFieldName(name, hints),
    kind,
    types,
    nonNullCount: nonNull.length,
    nullCount: values.length - nonNull.length,
    uniqueCount: uniqueValues(nonNull.map(value => normalizedScalar(value))).length,
    examples,
    ...(parsedNumbers.length ? {
      min: Math.min(...parsedNumbers),
      max: Math.max(...parsedNumbers),
      sum: roundNumber(parsedNumbers.reduce((sum, value) => sum + value, 0)),
      average: roundNumber(parsedNumbers.reduce((sum, value) => sum + value, 0) / parsedNumbers.length),
    } : {}),
    sensitive,
  }
}

function classifyValue(value: unknown): DashboardFieldKind {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'boolean'
  if (Array.isArray(value)) return 'array'
  if (value instanceof Date) return 'date'
  if (typeof value === 'object') return 'object'
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return 'string'
    if (/^[\$€£]\s?[-+]?\d/.test(trimmed)) return 'currency'
    if (/^[-+]?\d+(?:\.\d+)?%$/.test(trimmed)) return 'percent'
    if (DATE_RE.test(trimmed) && !Number.isNaN(Date.parse(trimmed))) return 'date'
    if (parseNumberish(trimmed) !== null) return 'number'
    return 'string'
  }
  return 'mixed'
}

function dominantKind(kinds: DashboardFieldKind[], values: unknown[], name: string): DashboardFieldKind {
  if (kinds.length === 0) return 'null'
  const counts = countStrings(kinds)
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1])
  const top = sorted[0][0] as DashboardFieldKind
  if (top === 'string') {
    const unique = uniqueValues(values.filter(value => value !== null && value !== undefined).map(normalizedScalar)).length
    const nonNull = values.filter(value => value !== null && value !== undefined).length
    if (unique <= Math.max(20, Math.ceil(nonNull * 0.35))) return 'enum'
  }
  if (isSensitiveField(name)) return 'string'
  return sorted.length > 1 && sorted[1][1] > Math.ceil(kinds.length * 0.25) ? 'mixed' : top
}

function suggestChartsFromProfiles(profiles: DashboardDatasetProfile[], hints: DashboardHints): DashboardChartSuggestion[] {
  const suggestions: DashboardChartSuggestion[] = []
  for (const profile of profiles) {
    const metric = hints.primaryMetric && profile.candidateMetrics.includes(hints.primaryMetric)
      ? hints.primaryMetric
      : profile.candidateMetrics[0]
    const dimension = hints.primaryDimension && profile.candidateDimensions.includes(hints.primaryDimension)
      ? hints.primaryDimension
      : profile.candidateDimensions[0]
    const timeField = hints.timeField && profile.candidateTimeFields.includes(hints.timeField)
      ? hints.timeField
      : profile.candidateTimeFields[0]
    if (timeField && metric) {
      suggestions.push({ widgetType: 'line', datasetId: profile.id, title: `${titleize(metric)} over time`, confidence: 0.9, fields: { timeField, metric }, reason: 'Dataset has a date-like field and numeric metric.' })
    }
    if (dimension && metric) {
      suggestions.push({ widgetType: 'bar', datasetId: profile.id, title: `${titleize(metric)} by ${titleize(dimension)}`, confidence: 0.84, fields: { dimension, metric }, reason: 'Dataset has a low-cardinality dimension and numeric metric.' })
    }
    if (profile.candidateMetrics.length > 0) {
      suggestions.push({ widgetType: 'metric', datasetId: profile.id, title: titleize(metric || profile.candidateMetrics[0]), confidence: 0.78, fields: { metric: metric || profile.candidateMetrics[0] }, reason: 'Dataset has a numeric metric suitable for a summary card.' })
    }
    suggestions.push({ widgetType: 'table', datasetId: profile.id, title: `${profile.label} details`, confidence: 0.7, fields: {}, reason: 'Tabular fallback is safe for direct inspection.' })
  }
  if (profiles.length >= 2 && compatibleProfiles(profiles[0], profiles[1])) {
    const metric = profiles[0].candidateMetrics[0]
    const dimension = profiles[0].candidateDimensions[0]
    if (metric) {
      suggestions.unshift({ widgetType: 'comparison_metric', datasetId: profiles[0].id, title: `${titleize(metric)} comparison`, confidence: 0.88, fields: { metric, comparisonDatasetId: profiles[1].id }, reason: 'Multiple datasets have compatible fields.' })
    }
    if (metric && dimension) {
      suggestions.unshift({ widgetType: 'grouped_bar', datasetId: profiles[0].id, title: `${titleize(metric)} comparison by ${titleize(dimension)}`, confidence: 0.82, fields: { dimension, metric, comparisonDatasetId: profiles[1].id }, reason: 'Multiple datasets can be compared by category.' })
    }
  }
  return suggestions.sort((a, b) => b.confidence - a.confidence).slice(0, MAX_WIDGETS)
}

function buildWidgets(normalized: NormalizedDataset[], profiles: DashboardDatasetProfile[], hints: DashboardHints): DashboardWidget[] {
  const widgets: DashboardWidget[] = []
  const byId = new Map(normalized.map(dataset => [dataset.id, dataset]))
  const profileById = new Map(profiles.map(profile => [profile.id, profile]))
  const primary = profiles[0]
  const baseline = profiles.find(profile => profile.id === hints.baselineDatasetId || profile.role === 'baseline') || profiles.find(profile => profile.role === 'comparison')

  if (primary && baseline && compatibleProfiles(primary, baseline)) {
    const metric = hints.primaryMetric || primary.candidateMetrics[0]
    const primaryDataset = byId.get(primary.id)
    const baselineDataset = byId.get(baseline.id)
    if (metric && primaryDataset && baselineDataset) {
      const current = aggregateMetric(primaryDataset.rows, metric)
      const previous = aggregateMetric(baselineDataset.rows, metric)
      widgets.push({
        id: 'comparison_metric_1',
        type: 'comparison_metric',
        title: `${titleize(metric)} vs baseline`,
        datasetId: primary.id,
        compareDatasetId: baseline.id,
        metric,
        value: current,
        delta: roundNumber(current - previous),
        deltaPercent: previous === 0 ? undefined : roundNumber(((current - previous) / Math.abs(previous)) * 100),
        format: formatForField(profileById.get(primary.id), metric),
      })
    }
  }

  for (const profile of profiles) {
    const dataset = byId.get(profile.id)
    if (!dataset) continue
    const metric = hints.primaryMetric && profile.candidateMetrics.includes(hints.primaryMetric) ? hints.primaryMetric : profile.candidateMetrics[0]
    const secondMetric = profile.candidateMetrics.find(field => field !== metric)
    const dimension = hints.primaryDimension && profile.candidateDimensions.includes(hints.primaryDimension) ? hints.primaryDimension : profile.candidateDimensions[0]
    const timeField = hints.timeField && profile.candidateTimeFields.includes(hints.timeField) ? hints.timeField : profile.candidateTimeFields[0]

    if (metric) {
      widgets.push({
        id: `metric_${widgets.length + 1}`,
        type: 'metric',
        title: titleize(metric),
        datasetId: profile.id,
        metric,
        value: aggregateMetric(dataset.rows, metric),
        format: formatForField(profile, metric),
      })
    }
    if (timeField && metric) {
      widgets.push({
        id: `line_${widgets.length + 1}`,
        type: secondMetric ? 'multi_line' : 'line',
        title: `${titleize(metric)} over time`,
        datasetId: profile.id,
        timeField,
        metric,
        metrics: secondMetric ? [metric, secondMetric] : [metric],
        data: aggregateByTime(dataset.rows, timeField, [metric, secondMetric].filter((value): value is string => Boolean(value))),
      })
    }
    if (dimension && metric) {
      const categoryData = aggregateByDimension(dataset.rows, dimension, metric)
      widgets.push({
        id: `bar_${widgets.length + 1}`,
        type: categoryData.length <= 7 && hints.intent !== 'operations' ? 'bar' : 'bar',
        title: `${titleize(metric)} by ${titleize(dimension)}`,
        datasetId: profile.id,
        dimension,
        metric,
        data: categoryData,
      })
      if (categoryData.length > 1 && categoryData.length <= 8 && hints.intent !== 'trend') {
        widgets.push({
          id: `donut_${widgets.length + 1}`,
          type: 'donut',
          title: `${titleize(dimension)} mix`,
          datasetId: profile.id,
          dimension,
          metric,
          data: categoryData,
        })
      }
    }
    if (secondMetric && metric && profile.candidateMetrics.length >= 2) {
      widgets.push({
        id: `scatter_${widgets.length + 1}`,
        type: 'scatter',
        title: `${titleize(metric)} vs ${titleize(secondMetric)}`,
        datasetId: profile.id,
        metric,
        metrics: [metric, secondMetric],
        data: dataset.rows.slice(0, 200).map(row => ({ x: parseNumberish(row[metric]) || 0, y: parseNumberish(row[secondMetric]) || 0 })),
      })
    }
    widgets.push({
      id: `table_${widgets.length + 1}`,
      type: 'table',
      title: `${profile.label} details`,
      datasetId: profile.id,
      columns: selectColumns(profile),
      data: dataset.rows.slice(0, 100).map(row => pickKeys(row, selectColumns(profile))),
    })
    if (widgets.length >= MAX_WIDGETS) break
  }

  if (widgets.length === 0) {
    const dataset = normalized[0]
    widgets.push({
      id: 'json_1',
      type: 'json',
      title: dataset ? `${dataset.label} summary` : 'Dataset summary',
      datasetId: dataset?.id,
      data: dataset?.rows.slice(0, 25) || [],
    })
  }
  return widgets.slice(0, MAX_WIDGETS)
}

function buildSpec(widgets: DashboardWidget[], hints: DashboardHints): DashboardSpec {
  const metricIds = widgets.filter(widget => widget.type === 'metric' || widget.type === 'comparison_metric').map(widget => widget.id)
  const chartIds = widgets.filter(widget => !metricIds.includes(widget.id) && widget.type !== 'table' && widget.type !== 'json').map(widget => widget.id)
  const tableIds = widgets.filter(widget => widget.type === 'table' || widget.type === 'json').map(widget => widget.id)
  const sections: DashboardLayoutSection[] = []
  if (metricIds.length) sections.push({ id: 'summary', title: 'Summary', columns: Math.min(4, Math.max(1, metricIds.length)), widgetIds: metricIds })
  if (chartIds.length) sections.push({ id: 'analysis', title: 'Analysis', columns: hints.layoutHint === 'single_column' ? 1 : 2, widgetIds: chartIds })
  if (tableIds.length) sections.push({ id: 'details', title: 'Details', columns: 1, widgetIds: tableIds })
  return {
    layout: {
      columns: hints.layoutHint === 'single_column' ? 1 : 12,
      sections: sections.length ? sections : [{ id: 'main', columns: 1, widgetIds: widgets.map(widget => widget.id) }],
    },
    widgets,
    filters: [],
    formatting: {},
  }
}

function trimSpecData(spec: DashboardSpec, hints: DashboardHints): DashboardSpec {
  const maxRows = clampInteger(hints.maxRows, 1, MAX_DISPLAY_ROWS, MAX_DISPLAY_ROWS)
  return {
    ...spec,
    widgets: spec.widgets.slice(0, MAX_WIDGETS).map(widget => ({
      ...widget,
      title: redactFreeText(widget.title, hints) || widget.title || widget.id,
      description: redactFreeText(widget.description, hints),
      text: redactFreeText(widget.text, hints),
      value: widget.value === undefined ? undefined : redactCell(widget.metric || 'value', widget.value, hints),
      columns: widget.columns?.map(column => redactFieldName(column, hints)),
      dimension: widget.dimension ? redactFieldName(widget.dimension, hints) : undefined,
      metric: widget.metric ? redactFieldName(widget.metric, hints) : undefined,
      metrics: widget.metrics?.map(metric => redactFieldName(metric, hints)),
      timeField: widget.timeField ? redactFieldName(widget.timeField, hints) : undefined,
      groupBy: widget.groupBy ? redactFieldName(widget.groupBy, hints) : undefined,
      data: widget.data?.slice(0, Math.min(maxRows, widget.type === 'table' ? 100 : 200)).map(row => redactRow(row, hints)),
    })),
  }
}

function enforceEnvelopeLimit(envelope: DashboardEnvelope): DashboardEnvelope {
  let next = envelope
  for (let i = 0; i < 30 && jsonByteLength(next) > MAX_ENVELOPE_BYTES; i += 1) {
    const previousSize = jsonByteLength(next)
    next = shrinkEnvelopeOnce(next)
    if (jsonByteLength(next) >= previousSize) break
  }
  return jsonByteLength(next) <= MAX_ENVELOPE_BYTES ? next : compactEnvelope(next)
}

function shrinkEnvelopeOnce(envelope: DashboardEnvelope): DashboardEnvelope {
  const next = {
    ...envelope,
    warnings: uniqueStrings([...envelope.warnings, 'Dashboard envelope exceeded the 256 KB limit; display data was truncated.']).slice(0, 20),
  }

  const largestWidget = [...next.spec.widgets]
    .filter(widget => widget.data && widget.data.length > 10)
    .sort((a, b) => (b.data?.length || 0) - (a.data?.length || 0))[0]
  if (largestWidget) {
    return {
      ...next,
      spec: {
        ...next.spec,
        widgets: next.spec.widgets.map(widget => widget.id === largestWidget.id
          ? { ...widget, data: widget.data?.slice(0, Math.max(10, Math.floor((widget.data?.length || 0) / 2))) }
          : widget),
      },
    }
  }

  const datasetWithRows = [...next.datasets]
    .filter(dataset => dataset.sampleRows.length > 0)
    .sort((a, b) => b.sampleRows.length - a.sampleRows.length)[0]
  if (datasetWithRows) {
    return {
      ...next,
      datasets: next.datasets.map(dataset => dataset.id === datasetWithRows.id
        ? { ...dataset, sampleRows: dataset.sampleRows.slice(0, Math.floor(dataset.sampleRows.length / 2)) }
        : dataset),
    }
  }

  if (next.datasets.some(dataset => dataset.fields.some(field => field.examples.length > 0))) {
    return {
      ...next,
      datasets: next.datasets.map(dataset => ({
        ...dataset,
        fields: dataset.fields.map(field => ({ ...field, examples: [] })),
      })),
    }
  }

  const datasetWithFields = [...next.datasets]
    .filter(dataset => dataset.fields.length > 20)
    .sort((a, b) => b.fields.length - a.fields.length)[0]
  if (datasetWithFields) {
    return {
      ...next,
      datasets: next.datasets.map(dataset => dataset.id === datasetWithFields.id
        ? { ...dataset, fields: dataset.fields.slice(0, Math.max(20, Math.floor(dataset.fields.length / 2))) }
        : dataset),
    }
  }

  return next
}

function compactEnvelope(envelope: DashboardEnvelope): DashboardEnvelope {
  const widgets = envelope.spec.widgets.slice(0, 4).map(widget => ({
    id: widget.id,
    type: widget.type === 'metric' || widget.type === 'comparison_metric' ? widget.type : 'alert',
    title: truncateString(widget.title || widget.id, 120),
    datasetId: widget.datasetId,
    value: widget.type === 'metric' || widget.type === 'comparison_metric' ? widget.value : undefined,
    delta: widget.type === 'comparison_metric' ? widget.delta : undefined,
    deltaPercent: widget.type === 'comparison_metric' ? widget.deltaPercent : undefined,
    format: widget.format,
    severity: widget.type === 'metric' || widget.type === 'comparison_metric' ? undefined : 'warning',
    text: widget.type === 'metric' || widget.type === 'comparison_metric'
      ? undefined
      : 'Chart data was omitted because the dashboard exceeded the envelope size limit.',
  } satisfies DashboardWidget))

  const compact: DashboardEnvelope = {
    ...envelope,
    description: envelope.description ? truncateString(envelope.description, 240) : undefined,
    summary: 'Dashboard output was compacted because it exceeded the 256 KB envelope limit.',
    datasets: envelope.datasets.map(dataset => ({
      ...dataset,
      fields: [],
      sampleRows: [],
      truncated: true,
    })),
    spec: {
      ...envelope.spec,
      layout: {
        columns: 1,
        sections: [{ id: 'summary', title: 'Summary', columns: 1, widgetIds: widgets.map(widget => widget.id) }],
      },
      widgets,
    },
    warnings: ['Dashboard envelope exceeded the 256 KB limit; large display data was omitted.'],
    stats: {
      ...envelope.stats,
      sampledRows: 0,
      widgetCount: widgets.length,
    },
  }

  if (jsonByteLength(compact) <= MAX_ENVELOPE_BYTES) return compact

  return {
    ...compact,
    title: truncateString(compact.title, 80),
    description: undefined,
    datasets: compact.datasets.map(dataset => ({
      id: dataset.id,
      label: truncateString(dataset.label, 80),
      role: dataset.role,
      source: dataset.source,
      rowCount: dataset.rowCount,
      sampledRows: 0,
      fieldCount: dataset.fieldCount,
      fields: [],
      sampleRows: [],
      truncated: true,
    })),
  }
}

function aggregateMetric(rows: Array<Record<string, unknown>>, metric: string): number {
  const values = rows.map(row => parseNumberish(row[metric])).filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  return roundNumber(values.reduce((sum, value) => sum + value, 0))
}

function aggregateByDimension(rows: Array<Record<string, unknown>>, dimension: string, metric: string): Array<Record<string, unknown>> {
  const map = new Map<string, number>()
  for (const row of rows) {
    const key = stringLabel(row[dimension])
    map.set(key, (map.get(key) || 0) + (parseNumberish(row[metric]) || 0))
  }
  return [...map.entries()]
    .map(([label, value]) => ({ label, value: roundNumber(value) }))
    .sort((a, b) => Number(b.value) - Number(a.value))
    .slice(0, 20)
}

function aggregateByTime(rows: Array<Record<string, unknown>>, timeField: string, metrics: string[]): Array<Record<string, unknown>> {
  const map = new Map<string, Record<string, number>>()
  for (const row of rows) {
    const date = parseDateBucket(row[timeField])
    if (!date) continue
    const bucket = map.get(date) || {}
    for (const metric of metrics) {
      bucket[metric] = (bucket[metric] || 0) + (parseNumberish(row[metric]) || 0)
    }
    map.set(date, bucket)
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-120)
    .map(([date, values]) => ({ date, ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, roundNumber(value)])) }))
}

function compatibleProfiles(a: DashboardDatasetProfile, b: DashboardDatasetProfile): boolean {
  const bFields = new Set(b.fields.map(field => field.name))
  const common = a.fields.filter(field => bFields.has(field.name)).length
  return common >= Math.min(2, a.fields.length)
}

function selectColumns(profile: DashboardDatasetProfile): string[] {
  return [
    ...profile.candidateTimeFields.slice(0, 1),
    ...profile.candidateDimensions.slice(0, 4),
    ...profile.candidateMetrics.slice(0, 5),
    ...profile.fields.filter(field => !field.sensitive).map(field => field.name).slice(0, 6),
  ].filter(uniqueFilter).slice(0, 8)
}

function selectSampleColumns(profile: DashboardDatasetProfile, rows: Array<Record<string, unknown>>): string[] {
  const preferred = selectColumns(profile)
  if (preferred.length > 0) return preferred.slice(0, MAX_SAMPLE_COLUMNS)
  return fieldNames(rows)
    .filter(name => name !== REDACTED_FIELD_NAME && !isSensitiveField(name))
    .slice(0, MAX_SAMPLE_COLUMNS)
}

function trimFieldProfile(field: DashboardFieldProfile): DashboardFieldProfile {
  return {
    ...field,
    examples: field.examples.slice(0, MAX_FIELD_EXAMPLES),
  }
}

function fieldNames(rows: Array<Record<string, unknown>>): string[] {
  const names: string[] = []
  for (const row of rows) {
    for (const name of Object.keys(row)) {
      if (!names.includes(name)) names.push(name)
    }
  }
  return names
}

function redactRow(row: Record<string, unknown>, hints: DashboardHints): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) out[redactFieldName(key, hints)] = redactCell(key, value, hints)
  return out
}

function redactCell(key: string, value: unknown, hints: DashboardHints, depth = 0): unknown {
  if (hints.redactionMode === 'off') return truncateValue(value)
  if (isSensitiveField(key) || (hints.redactionMode === 'strict' && typeof value === 'string' && looksSensitiveValue(value))) return '[redacted]'
  if (value && typeof value === 'object') {
    if (depth >= 4) return '[nested value omitted]'
    if (Array.isArray(value)) return value.slice(0, 10).map(item => redactCell(key, item, hints, depth + 1))
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 20).map(([childKey, childValue]) => [redactFieldName(childKey, hints), redactCell(childKey, childValue, hints, depth + 1)]))
  }
  return truncateValue(value)
}

function redactProfileFields(fields: DashboardFieldProfile[], hints: DashboardHints): DashboardFieldProfile[] {
  if (hints.redactionMode === 'off') return fields
  return fields.map(field => field.sensitive ? { ...field, name: REDACTED_FIELD_NAME } : field)
}

const REDACTED_FIELD_NAME = '[redacted_field]'

function redactFieldName(name: string, hints: DashboardHints): string {
  if (hints.redactionMode === 'off') return name
  return isSensitiveField(name) ? REDACTED_FIELD_NAME : name
}

function redactFreeText(value: string | undefined, hints: DashboardHints): string | undefined {
  if (!value || hints.redactionMode === 'off') return value
  if (SENSITIVE_FIELD_RE.test(value)) return value.replace(SENSITIVE_FIELD_RE, REDACTED_FIELD_NAME)
  if (hints.redactionMode === 'strict' && looksSensitiveValue(value)) return '[redacted]'
  return value
}

function truncateValue(value: unknown): unknown {
  if (typeof value === 'string') return truncateString(value, MAX_STRING_CELL_LENGTH)
  return value
}

function truncateString(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength)}...` : value
}

function sanitizeSource(source: DashboardSource | undefined): DashboardSource | undefined {
  if (!source) return undefined
  const clean: DashboardSource = {}
  if (source.alias) clean.alias = String(source.alias).slice(0, 120)
  if (source.action) clean.action = String(source.action).slice(0, 120)
  if (source.description) clean.description = String(source.description).slice(0, 500)
  return clean
}

function isSensitiveField(name: string): boolean {
  return SENSITIVE_FIELD_RE.test(name)
}

function looksSensitiveValue(value: string): boolean {
  return /^(bearer\s+)?[A-Za-z0-9._~+/=-]{32,}$/.test(value.trim())
}

function parseNumberish(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const cleaned = value.trim().replace(/^[\$€£]\s?/, '').replace(/%$/, '').replace(/,/g, '')
  if (!cleaned) return null
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : null
}

function parseDateBucket(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10)
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString().slice(0, 10)
}

function stringLabel(value: unknown): string {
  if (value === null || value === undefined || value === '') return '(blank)'
  if (typeof value === 'string') return value.slice(0, 120)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value).slice(0, 120)
}

function normalizedScalar(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function countStrings(values: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const value of values) out[value] = (out[value] || 0) + 1
  return out
}

function uniqueValues<T>(values: T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const value of values) {
    const key = JSON.stringify(value)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
  }
  return out
}

function uniqueStrings(values: string[]): string[] {
  return values.filter(Boolean).filter(uniqueFilter)
}

function uniqueFilter<T>(value: T, index: number, array: T[]): boolean {
  return array.indexOf(value) === index
}

function sanitizeId(value: string): string {
  const clean = String(value).trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
  return clean || 'dataset'
}

function titleize(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, char => char.toUpperCase())
}

function pickKeys(row: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of keys) out[key] = row[key]
  return out
}

function formatForField(profile: DashboardDatasetProfile | undefined, field: string): DashboardWidget['format'] {
  const kind = profile?.fields.find(item => item.name === field)?.kind
  if (kind === 'currency') return 'currency'
  if (kind === 'percent') return 'percent'
  if (kind === 'date') return 'date'
  if (kind === 'number') return 'number'
  return 'text'
}

function buildSummary(
  datasets: DashboardEnvelope['datasets'],
  spec: DashboardSpec,
  warnings: string[],
): string {
  const rowCount = datasets.reduce((sum, dataset) => sum + dataset.rowCount, 0)
  const chartCount = spec.widgets.filter(widget => widget.type !== 'metric' && widget.type !== 'comparison_metric' && widget.type !== 'table').length
  return [
    `Generated ${spec.widgets.length} read-only widget${spec.widgets.length === 1 ? '' : 's'} across ${datasets.length} dataset${datasets.length === 1 ? '' : 's'} and ${rowCount} source row${rowCount === 1 ? '' : 's'}.`,
    chartCount > 0 ? `${chartCount} chart${chartCount === 1 ? '' : 's'} were inferred from detected dimensions, metrics, and dates.` : 'Data is shown as summary/table because chart confidence was low.',
    warnings.length > 0 ? `${warnings.length} warning${warnings.length === 1 ? '' : 's'} were produced.` : '',
  ].filter(Boolean).join(' ')
}

function jsonByteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.floor(parsed)))
}

function roundNumber(value: number): number {
  return Math.round(value * 1000) / 1000
}
