import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'
import { normalizePublicHttpsServiceUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type QueryValue = string | number | boolean | undefined | null
type MedplumAuth = {
  accessToken: string
  baseUrl?: string
}

const DEFAULT_BASE_URL = 'https://api.medplum.com/fhir/R4'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getAuth(auth: unknown): MedplumAuth {
  const value = customAuthProps<MedplumAuth>(auth, 'Medplum authentication')
  if (!value.accessToken?.trim()) throw new Error('Medplum access token is required.')
  return value
}

function medplumBaseUrl(auth: MedplumAuth): string {
  return normalizePublicHttpsServiceUrl(auth.baseUrl, 'Medplum base URL', DEFAULT_BASE_URL)
}

function appendQuery(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (hasValue(value)) params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as JsonObject
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array.`)
}

function compact(value: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => hasValue(entry)))
}

function resourceSummary(resource: JsonObject): JsonObject {
  return compact({
    resourceType: resource.resourceType,
    id: resource.id,
    meta: resource.meta,
    status: resource.status,
    code: resource.code,
    subject: resource.subject,
    patient: resource.patient,
    identifier: resource.identifier,
    effectiveDateTime: resource.effectiveDateTime,
    authoredOn: resource.authoredOn,
    recordedDate: resource.recordedDate,
  })
}

function bundleResponse(data: unknown, includeFullResources?: boolean): unknown {
  if (includeFullResources || !data || typeof data !== 'object' || Array.isArray(data)) return data
  const bundle = data as JsonObject
  if (bundle.resourceType !== 'Bundle' || !Array.isArray(bundle.entry)) return data
  return {
    resourceType: bundle.resourceType,
    type: bundle.type,
    total: bundle.total,
    link: bundle.link,
    entry: bundle.entry.map((entry) => {
      const value = entry as JsonObject
      const resource = value.resource && typeof value.resource === 'object' && !Array.isArray(value.resource)
        ? resourceSummary(value.resource as JsonObject)
        : value.resource
      return { fullUrl: value.fullUrl, search: value.search, resource }
    }),
  }
}

async function medplumRequest(
  authInput: unknown,
  path: string,
  options: { method?: string; query?: Record<string, QueryValue>; body?: unknown; contentType?: string; includeFullResources?: boolean } = {},
) {
  const auth = getAuth(authInput)
  const method = options.method ?? 'GET'
  const response = await fetch(`${medplumBaseUrl(auth)}${appendQuery(path, options.query)}`, {
    method,
    headers: {
      Authorization: `Bearer ${auth.accessToken.trim()}`,
      Accept: 'application/fhir+json, application/json',
      ...(options.body !== undefined ? { 'Content-Type': options.contentType ?? 'application/fhir+json' } : {}),
    },
    ...(options.body !== undefined && method !== 'GET' ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`Medplum FHIR API error (${response.status}): ${text || response.statusText}`)
  return bundleResponse(data, options.includeFullResources)
}

const searchResourceAction = createAction({
  name: 'search_resource',
  displayName: 'Search FHIR Resource',
  description: 'Search one Medplum FHIR R4 resource type with explicit patient, identifier, code, status, or updated filters.',
  requireAuth: true,
  props: {
    resourceType: Property.ShortText({ displayName: 'Resource Type', description: 'FHIR resource type such as Patient, Observation, MedicationRequest, ServiceRequest, DiagnosticReport, or Task.', required: true }),
    patientId: Property.ShortText({ displayName: 'Patient ID', description: 'Adds patient=Patient/{id} for resource types that support it.', required: false }),
    subjectPatientId: Property.ShortText({ displayName: 'Subject Patient ID', description: 'Adds subject=Patient/{id} for resource types that support it.', required: false }),
    identifier: Property.ShortText({ displayName: 'Identifier', required: false }),
    code: Property.ShortText({ displayName: 'Code', description: 'FHIR token search value such as system|code or code.', required: false }),
    status: Property.ShortText({ displayName: 'Status', required: false }),
    lastUpdatedSince: Property.ShortText({ displayName: 'Last Updated Since', description: 'ISO date/time. Sent as _lastUpdated=gt...', required: false }),
    count: Property.Number({ displayName: 'Count', description: '1 to 100 resources.', required: false, defaultValue: 25 }),
    includeFullResources: Property.Checkbox({ displayName: 'Include Full Resources', description: 'Return full FHIR resources instead of narrow summaries.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      resourceType: string
      patientId?: string
      subjectPatientId?: string
      identifier?: string
      code?: string
      status?: string
      lastUpdatedSince?: string
      count?: number
      includeFullResources?: boolean
    }
    if (!props.patientId && !props.subjectPatientId && !props.identifier && !props.code && !props.status && !props.lastUpdatedSince) {
      throw new Error('Provide at least one FHIR search filter.')
    }
    return medplumRequest(context.auth, `/${encodeURIComponent(props.resourceType)}`, {
      query: {
        patient: props.patientId ? `Patient/${props.patientId}` : undefined,
        subject: props.subjectPatientId ? `Patient/${props.subjectPatientId}` : undefined,
        identifier: props.identifier,
        code: props.code,
        status: props.status,
        _lastUpdated: props.lastUpdatedSince ? `gt${props.lastUpdatedSince}` : undefined,
        _count: Math.max(1, Math.min(100, Number(props.count ?? 25))),
      },
      includeFullResources: props.includeFullResources,
    })
  },
})

const getResourceAction = createAction({
  name: 'get_resource',
  displayName: 'Get FHIR Resource',
  description: 'Get one Medplum FHIR resource by exact resource type and ID.',
  requireAuth: true,
  props: {
    resourceType: Property.ShortText({ displayName: 'Resource Type', required: true }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { resourceType: string; resourceId: string }
    return medplumRequest(context.auth, `/${encodeURIComponent(props.resourceType)}/${encodeURIComponent(props.resourceId)}`, { includeFullResources: true })
  },
})

const createResourceAction = createAction({
  name: 'create_resource',
  displayName: 'Create FHIR Resource',
  description: 'Create a Medplum FHIR resource from a provider-shaped JSON body.',
  requireAuth: true,
  props: {
    resourceType: Property.ShortText({ displayName: 'Resource Type', required: true }),
    resource: Property.Json({ displayName: 'FHIR Resource JSON', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { resourceType: string; resource: unknown }
    const body = { ...jsonObject(props.resource, 'FHIR Resource JSON'), resourceType: props.resourceType }
    return medplumRequest(context.auth, `/${encodeURIComponent(props.resourceType)}`, { method: 'POST', body, includeFullResources: true })
  },
})

const updateResourceAction = createAction({
  name: 'update_resource',
  displayName: 'Update FHIR Resource',
  description: 'Replace a Medplum FHIR resource by resource type and ID.',
  requireAuth: true,
  props: {
    resourceType: Property.ShortText({ displayName: 'Resource Type', required: true }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
    resource: Property.Json({ displayName: 'FHIR Resource JSON', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { resourceType: string; resourceId: string; resource: unknown }
    const body = { ...jsonObject(props.resource, 'FHIR Resource JSON'), resourceType: props.resourceType, id: props.resourceId }
    return medplumRequest(context.auth, `/${encodeURIComponent(props.resourceType)}/${encodeURIComponent(props.resourceId)}`, { method: 'PUT', body, includeFullResources: true })
  },
})

const patchResourceAction = createAction({
  name: 'patch_resource',
  displayName: 'Patch FHIR Resource',
  description: 'Patch a Medplum FHIR resource with a JSON Patch array.',
  requireAuth: true,
  props: {
    resourceType: Property.ShortText({ displayName: 'Resource Type', required: true }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
    patch: Property.Json({ displayName: 'JSON Patch Array', description: 'FHIR JSON Patch operations array.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { resourceType: string; resourceId: string; patch: unknown }
    return medplumRequest(context.auth, `/${encodeURIComponent(props.resourceType)}/${encodeURIComponent(props.resourceId)}`, {
      method: 'PATCH',
      body: jsonArray(props.patch, 'JSON Patch Array'),
      contentType: 'application/json-patch+json',
      includeFullResources: true,
    })
  },
})

const deleteResourceAction = createAction({
  name: 'delete_resource',
  displayName: 'Delete FHIR Resource',
  description: 'Delete one Medplum FHIR resource by exact resource type and ID.',
  requireAuth: true,
  props: {
    resourceType: Property.ShortText({ displayName: 'Resource Type', required: true }),
    resourceId: Property.ShortText({ displayName: 'Resource ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { resourceType: string; resourceId: string }
    return medplumRequest(context.auth, `/${encodeURIComponent(props.resourceType)}/${encodeURIComponent(props.resourceId)}`, { method: 'DELETE', includeFullResources: true })
  },
})

const resourceUpdatedTrigger = createTrigger({
  name: 'resource_updated',
  displayName: 'FHIR Resource Updated',
  description: 'Poll Medplum for resources updated after the trigger baseline. First poll records the baseline without emitting.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    resourceType: Property.ShortText({ displayName: 'Resource Type', required: true, defaultValue: 'Observation' }),
    patientId: Property.ShortText({ displayName: 'Patient ID', required: false }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 25 }),
    includeFullResources: Property.Checkbox({ displayName: 'Include Full Resources', required: false, defaultValue: false }),
  },
  sampleData: {
    resourceType: 'Observation',
    id: 'example',
    meta: { lastUpdated: '2026-06-22T00:00:00Z' },
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.delete('lastPoll')
  },
  async run(context) {
    const props = context.propsValue as unknown as { resourceType: string; patientId?: string; count?: number; includeFullResources?: boolean }
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const now = new Date().toISOString()
    await context.store.put('lastPoll', now)
    if (!lastPoll) return []
    const response = await medplumRequest(context.auth, `/${encodeURIComponent(props.resourceType)}`, {
      query: {
        patient: props.patientId ? `Patient/${props.patientId}` : undefined,
        _lastUpdated: `gt${lastPoll}`,
        _sort: '_lastUpdated',
        _count: Math.max(1, Math.min(100, Number(props.count ?? 25))),
      },
      includeFullResources: props.includeFullResources,
    })
    const bundle = response as JsonObject
    return Array.isArray(bundle.entry) ? bundle.entry.map((entry) => (entry as JsonObject).resource ?? entry) : []
  },
})

export const medplum = createPiece({
  displayName: 'Medplum',
  description: 'FHIR-native healthcare data platform for patients, observations, diagnostic reports, service requests, medications, and care workflows.',
  logoUrl: 'https://weavz.io/integrations/medplum.svg',
  authors: [],
  categories: [PieceCategory.PRODUCTIVITY, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    displayName: 'Medplum Access Token',
    description: 'Use a Medplum OAuth/SMART access token or bot-issued bearer token. App credentials stay outside this connection.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({ displayName: 'Access Token', required: true }),
      baseUrl: Property.ShortText({ displayName: 'FHIR Base URL', description: 'Defaults to https://api.medplum.com/fhir/R4.', required: false, defaultValue: DEFAULT_BASE_URL }),
    },
  }),
  actions: [searchResourceAction, getResourceAction, createResourceAction, updateResourceAction, patchResourceAction, deleteResourceAction],
  triggers: [resourceUpdatedTrigger],
})
