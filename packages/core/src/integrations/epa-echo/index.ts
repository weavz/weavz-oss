import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://echodata.epa.gov/echo'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function appendQuery(path: string, params?: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (hasValue(value)) query.set(key, String(value))
  }
  return `${path}?${query.toString()}`
}

async function echoRequest(path: string, params?: JsonObject): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${appendQuery(path, { output: 'JSON', ...params })}`, { headers: { Accept: 'application/json' } })
  const text = await response.text()
  const data = text ? JSON.parse(text) : {}
  if (!response.ok) throw new Error(`EPA ECHO API error (${response.status}): ${text || response.statusText}`)
  return data
}

function facilityRows(data: unknown): JsonObject[] {
  if (!data || typeof data !== 'object') return []
  const object = data as JsonObject
  for (const key of ['Results', 'Facilities', 'rows']) {
    const value = object[key]
    if (Array.isArray(value)) return value as JsonObject[]
  }
  return []
}

function facilityKey(row: JsonObject): string {
  return String(row.RegistryID ?? row.CWARegistryID ?? row.FacilityID ?? row.SourceID ?? row.PGM_SYS_ID ?? row.FacName ?? '')
}

const facilitySearchProps = {
  facilityName: Property.ShortText({ displayName: 'Facility Name', description: 'Facility name search text.', required: false }),
  city: Property.ShortText({ displayName: 'City', required: false }),
  state: Property.ShortText({ displayName: 'State', description: 'Two-letter state code.', required: false }),
  zip: Property.ShortText({ displayName: 'ZIP Code', required: false }),
  county: Property.ShortText({ displayName: 'County', required: false }),
  latitude: Property.ShortText({ displayName: 'Latitude', required: false }),
  longitude: Property.ShortText({ displayName: 'Longitude', required: false }),
  radius: Property.Number({ displayName: 'Radius Miles', required: false }),
  rows: Property.Number({ displayName: 'Rows', required: false, defaultValue: 100 }),
}

function mappedFacilityParams(props: JsonObject): JsonObject {
  return clean({
    p_fn: props.facilityName,
    p_ct: props.city,
    p_st: props.state,
    p_zip: props.zip,
    p_co: props.county,
    p_lat: props.latitude,
    p_long: props.longitude,
    p_radius: props.radius,
    responseset: props.rows ?? 100,
  })
}

const searchAllMediaFacilitiesAction = createAction({
  name: 'search_all_media_facilities',
  displayName: 'Search All Media Facilities',
  description: 'Search EPA ECHO all-program facility records across available environmental programs.',
  requireAuth: false,
  props: facilitySearchProps,
  async run(context) {
    return echoRequest('/combined_data.get_facilities', mappedFacilityParams(context.propsValue as JsonObject))
  },
})

const searchCleanWaterFacilitiesAction = createAction({
  name: 'search_clean_water_facilities',
  displayName: 'Search Clean Water Facilities',
  description: 'Search ECHO Clean Water Act NPDES wastewater, stormwater, and biosolids facilities.',
  requireAuth: false,
  props: {
    ...facilitySearchProps,
    npdesId: Property.ShortText({ displayName: 'NPDES ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return echoRequest('/cwa_rest_services.get_facilities', clean({ ...mappedFacilityParams(props), p_id: props.npdesId }))
  },
})

const searchAirFacilitiesAction = createAction({
  name: 'search_air_facilities',
  displayName: 'Search Air Facilities',
  description: 'Search ECHO Clean Air Act stationary-source facility records.',
  requireAuth: false,
  props: {
    ...facilitySearchProps,
    airProgramId: Property.ShortText({ displayName: 'Air Program ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return echoRequest('/air_rest_services.get_facilities', clean({ ...mappedFacilityParams(props), p_id: props.airProgramId }))
  },
})

const searchHazardousWasteFacilitiesAction = createAction({
  name: 'search_hazardous_waste_facilities',
  displayName: 'Search Hazardous Waste Facilities',
  description: 'Search ECHO RCRA hazardous waste handler facilities.',
  requireAuth: false,
  props: {
    ...facilitySearchProps,
    rcraId: Property.ShortText({ displayName: 'RCRA ID', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return echoRequest('/rcra_rest_services.get_facilities', clean({ ...mappedFacilityParams(props), p_id: props.rcraId }))
  },
})

const getDetailedFacilityReportAction = createAction({
  name: 'get_detailed_facility_report',
  displayName: 'Get Detailed Facility Report',
  description: 'Get EPA ECHO detailed facility report data by registry, facility, permit, or system ID.',
  requireAuth: false,
  props: {
    facilityId: Property.ShortText({ displayName: 'Facility or Permit ID', required: true }),
    section: Property.StaticDropdown({
      displayName: 'Report Section',
      required: true,
      defaultValue: 'get_facility_info',
      options: {
        options: [
          { label: 'Facility info', value: 'get_facility_info' },
          { label: 'Compliance summary', value: 'get_compliance_summary' },
          { label: 'Enforcement actions', value: 'get_formal_actions' },
          { label: 'Air quality context', value: 'get_air_quality' },
          { label: 'Demographics', value: 'get_demographics' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return echoRequest(`/dfr_rest_services.${String(props.section)}`, { p_id: props.facilityId })
  },
})

const newFacilitySearchResultsTrigger = createTrigger({
  name: 'new_facility_search_results',
  displayName: 'New Facility Search Results',
  description: 'Triggers when new EPA ECHO facility identifiers appear for the configured search after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: facilitySearchProps,
  sampleData: { RegistryID: '110000000000', FacName: 'Example Facility', FacState: 'CA' },
  async onEnable(context) {
    const data = await echoRequest('/combined_data.get_facilities', mappedFacilityParams(context.propsValue as JsonObject))
    await context.store.put('seenIds', facilityRows(data).map(facilityKey).filter(Boolean))
  },
  async onDisable(context) {
    await context.store.put('seenIds', [])
  },
  async run(context) {
    const data = await echoRequest('/combined_data.get_facilities', mappedFacilityParams(context.propsValue as JsonObject))
    const items = facilityRows(data)
    const seen = new Set((await context.store.get('seenIds') as string[] | undefined) ?? [])
    const ids = items.map(facilityKey).filter(Boolean)
    await context.store.put('seenIds', ids)
    return items.filter(item => !seen.has(facilityKey(item)))
  },
})

export const epaEcho = createPiece({
  displayName: 'EPA ECHO',
  description: 'EPA Enforcement and Compliance History Online facility search and detailed facility report data.',
  logoUrl: 'https://weavz.io/integrations/epa-echo.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.None(),
  actions: [searchAllMediaFacilitiesAction, searchCleanWaterFacilitiesAction, searchAirFacilitiesAction, searchHazardousWasteFacilitiesAction, getDetailedFacilityReportAction],
  triggers: [newFacilitySearchResultsTrigger],
})
