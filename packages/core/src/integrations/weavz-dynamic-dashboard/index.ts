import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  profileData,
  renderDashboard,
  suggestDashboard,
  validateDashboard,
  type DashboardDatasetInput,
  type DashboardHints,
  type DashboardIntent,
  type DashboardSpec,
} from '@weavz/dashboard-core'

const intentOptions = [
  { label: 'Overview', value: 'overview' },
  { label: 'Comparison', value: 'comparison' },
  { label: 'Trend', value: 'trend' },
  { label: 'Operations', value: 'operations' },
  { label: 'Funnel', value: 'funnel' },
  { label: 'Finance', value: 'finance' },
  { label: 'Report', value: 'report' },
]

const layoutOptions = [
  { label: 'Balanced', value: 'balanced' },
  { label: 'Compact', value: 'compact' },
  { label: 'Wide', value: 'wide' },
  { label: 'Single column', value: 'single_column' },
]

const themeOptions = [
  { label: 'System', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
]

const redactionOptions = [
  { label: 'Default', value: 'default' },
  { label: 'Strict', value: 'strict' },
  { label: 'Off', value: 'off' },
]

function datasetsProp(required = true) {
  return Property.Json({
    displayName: 'Datasets',
    description:
      'Array of named datasets: [{ id, label?, data, source?, role? }]. Data should be JSON from other tools. Do not include credentials, raw request headers, or secrets.',
    required,
  })
}

function dashboardHintProps() {
  return {
    title: Property.ShortText({
      displayName: 'Title',
      description: 'Optional dashboard title.',
      required: false,
    }),
    description: Property.LongText({
      displayName: 'Description',
      description: 'Optional dashboard description.',
      required: false,
    }),
    intent: Property.StaticDropdown({
      displayName: 'Intent',
      description: 'Dashboard shape to optimize for.',
      required: false,
      options: { options: intentOptions },
    }),
    audience: Property.ShortText({
      displayName: 'Audience',
      description: 'Who will read this dashboard, such as ops, finance, support, or leadership.',
      required: false,
    }),
    layoutHint: Property.StaticDropdown({
      displayName: 'Layout Hint',
      description: 'Preferred layout density.',
      required: false,
      options: { options: layoutOptions },
    }),
    timeField: Property.ShortText({
      displayName: 'Time Field',
      description: 'Preferred date/time field for trend charts.',
      required: false,
    }),
    primaryMetric: Property.ShortText({
      displayName: 'Primary Metric',
      description: 'Preferred numeric field for metric cards and charts.',
      required: false,
    }),
    primaryDimension: Property.ShortText({
      displayName: 'Primary Dimension',
      description: 'Preferred category field for breakdown charts.',
      required: false,
    }),
    groupBy: Property.ShortText({
      displayName: 'Group By',
      description: 'Optional grouping field for grouped or stacked charts.',
      required: false,
    }),
    compareBy: Property.ShortText({
      displayName: 'Compare By',
      description: 'Optional comparison field for multi-series charts.',
      required: false,
    }),
    baselineDatasetId: Property.ShortText({
      displayName: 'Baseline Dataset ID',
      description: 'Dataset id to use as a baseline for comparisons.',
      required: false,
    }),
    maxRows: Property.Number({
      displayName: 'Max Rows',
      description: 'Maximum display rows per dataset. Default and maximum are 1000.',
      required: false,
    }),
    theme: Property.StaticDropdown({
      displayName: 'Theme',
      description: 'Renderer theme preference.',
      required: false,
      options: { options: themeOptions },
      defaultValue: 'system',
    }),
    redactionMode: Property.StaticDropdown({
      displayName: 'Redaction Mode',
      description: 'Default masks sensitive field names; strict also masks token-like values. Use off only for already sanitized data.',
      required: false,
      options: { options: redactionOptions },
      defaultValue: 'default',
    }),
  }
}

function toDatasets(value: unknown): DashboardDatasetInput[] {
  if (!Array.isArray(value)) throw new Error('datasets must be an array of { id, label?, data, source?, role? } objects')
  return value as DashboardDatasetInput[]
}

function hintsFromProps(props: Record<string, unknown>): DashboardHints {
  return {
    title: stringValue(props.title),
    description: stringValue(props.description),
    intent: stringValue(props.intent) as DashboardIntent | undefined,
    audience: stringValue(props.audience),
    layoutHint: stringValue(props.layoutHint) as DashboardHints['layoutHint'],
    timeField: stringValue(props.timeField),
    primaryMetric: stringValue(props.primaryMetric),
    primaryDimension: stringValue(props.primaryDimension),
    groupBy: stringValue(props.groupBy),
    compareBy: stringValue(props.compareBy),
    baselineDatasetId: stringValue(props.baselineDatasetId),
    maxRows: typeof props.maxRows === 'number' ? props.maxRows : undefined,
    theme: stringValue(props.theme) as DashboardHints['theme'],
    redactionMode: stringValue(props.redactionMode) as DashboardHints['redactionMode'],
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

const profileDataAction = createAction({
  name: 'profile_data',
  displayName: 'Profile Data',
  description:
    'Inspect one or more named datasets and return field types, quality warnings, candidate dimensions/metrics/time fields, and chart suggestions. Use this before rendering when the data shape is uncertain.',
  requireAuth: false,
  props: {
    datasets: datasetsProp(),
    redactionMode: dashboardHintProps().redactionMode,
    maxRows: dashboardHintProps().maxRows,
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return profileData({
      datasets: toDatasets(props.datasets),
      hints: hintsFromProps(props),
    })
  },
})

const suggestDashboardAction = createAction({
  name: 'suggest_dashboard',
  displayName: 'Suggest Dashboard',
  description:
    'Create a deterministic dashboard spec from datasets and hints. Recipes: time + numeric fields become line or area charts; category + metric becomes bar charts; baseline/current datasets become comparison metrics and grouped bars; high-cardinality rows get summary plus table.',
  requireAuth: false,
  props: {
    datasets: datasetsProp(),
    ...dashboardHintProps(),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const hints = hintsFromProps(props)
    return suggestDashboard({
      ...hints,
      datasets: toDatasets(props.datasets),
    })
  },
})

const validateDashboardAction = createAction({
  name: 'validate_dashboard',
  displayName: 'Validate Dashboard',
  description:
    'Validate an explicit dashboard spec without rendering UI. Use this when an agent has modified a suggested spec and wants blocking issues plus repair hints.',
  requireAuth: false,
  props: {
    datasets: datasetsProp(),
    spec: Property.Json({
      displayName: 'Dashboard Spec',
      description: 'Dashboard spec with layout sections, widgets, filters, and formatting.',
      required: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    return validateDashboard({
      datasets: toDatasets(props.datasets),
      spec: props.spec as DashboardSpec,
    })
  },
})

const renderDashboardAction = createAction({
  name: 'render_dashboard',
  displayName: 'Render Dashboard',
  description:
    'Render a read-only dynamic dashboard from named datasets. If no spec is passed, the tool profiles and suggests one internally. The result is an MCP UI dashboard envelope; this tool does not fetch data or call other tools.',
  requireAuth: false,
  props: {
    datasets: datasetsProp(),
    spec: Property.Json({
      displayName: 'Dashboard Spec',
      description: 'Optional dashboard spec. If omitted, Weavz infers one from datasets and hints.',
      required: false,
    }),
    ...dashboardHintProps(),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const hints = hintsFromProps(props)
    return renderDashboard({
      ...hints,
      datasets: toDatasets(props.datasets),
      spec: props.spec ? props.spec as DashboardSpec : undefined,
    })
  },
})

export const weavzDynamicDashboardActions = [
  profileDataAction,
  suggestDashboardAction,
  validateDashboardAction,
  renderDashboardAction,
]

export const weavzDynamicDashboard = createPiece({
  displayName: 'Weavz Dynamic Dashboard',
  description:
    'Experimental read-only dashboard renderer that turns outputs from other tools into charts, metrics, tables, and comparisons. Collect and normalize upstream tool results into named datasets, use profile_data or suggest_dashboard when the data shape is uncertain, validate_dashboard for custom specs, and render_dashboard for the final visual result. Recipes: time plus numeric fields become line or area charts; category plus metric becomes bar charts; current and baseline datasets become comparison widgets; high-cardinality rows get summary plus table.',
  logoUrl: 'https://weavz.io/integrations/weavz-dynamic-dashboard.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: weavzDynamicDashboardActions,
  triggers: [],
})
