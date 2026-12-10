import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://web-api.tp.entsoe.eu/api'

const auth = PieceAuth.SecretText({
  displayName: 'Security Token',
  description: 'ENTSO-E Transparency Platform security token generated from the Transparency Platform account page.',
  required: true,
})

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function clean(values: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => hasValue(value)))
}

function addParams(params: JsonObject): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (hasValue(value)) query.set(key, String(value))
  }
  return query.toString()
}

async function entsoeRequest(authValue: unknown, params: JsonObject): Promise<{ contentType: string; body: string }> {
  const response = await fetch(`${BASE_URL}?${addParams({ securityToken: secretTextValue(authValue, 'ENTSO-E security token'), ...params })}`, {
    headers: { Accept: 'application/xml,text/xml,*/*' },
  })
  const body = await response.text()
  if (!response.ok) throw new Error(`ENTSO-E API error (${response.status}): ${body || response.statusText}`)
  return { contentType: response.headers.get('content-type') ?? 'application/xml', body }
}

function commonParams(props: JsonObject): JsonObject {
  return clean({
    documentType: props.documentType,
    processType: props.processType,
    in_Domain: props.inDomain,
    out_Domain: props.outDomain,
    biddingZone_Domain: props.biddingZoneDomain,
    controlArea_Domain: props.controlAreaDomain,
    periodStart: props.periodStart,
    periodEnd: props.periodEnd,
    businessType: props.businessType,
    psrType: props.psrType,
  })
}

const periodProps = {
  periodStart: Property.ShortText({ displayName: 'Period Start', description: 'UTC timestamp in ENTSO-E format YYYYMMDDHHmm.', required: true }),
  periodEnd: Property.ShortText({ displayName: 'Period End', description: 'UTC timestamp in ENTSO-E format YYYYMMDDHHmm.', required: true }),
}

const queryTransparencyDataAction = createAction({
  name: 'query_transparency_data',
  displayName: 'Query Transparency Data',
  description: 'Query the ENTSO-E Transparency Platform REST API with explicit document, process, domain, and time parameters.',
  requireAuth: true,
  props: {
    documentType: Property.ShortText({ displayName: 'Document Type', description: 'ENTSO-E document type code, such as A44, A65, or A75.', required: true }),
    processType: Property.ShortText({ displayName: 'Process Type', description: 'Optional ENTSO-E process type code, such as A01 or A16.', required: false }),
    inDomain: Property.ShortText({ displayName: 'In Domain EIC', required: false }),
    outDomain: Property.ShortText({ displayName: 'Out Domain EIC', required: false }),
    biddingZoneDomain: Property.ShortText({ displayName: 'Bidding Zone Domain EIC', required: false }),
    controlAreaDomain: Property.ShortText({ displayName: 'Control Area Domain EIC', required: false }),
    businessType: Property.ShortText({ displayName: 'Business Type', required: false }),
    psrType: Property.ShortText({ displayName: 'PSR Type', description: 'Optional production-source type code.', required: false }),
    ...periodProps,
  },
  async run(context) {
    return entsoeRequest(context.auth, commonParams(context.propsValue as JsonObject))
  },
})

const getDayAheadPricesAction = createAction({
  name: 'get_day_ahead_prices',
  displayName: 'Get Day-Ahead Prices',
  description: 'Get ENTSO-E day-ahead price documents for a bidding zone and period.',
  requireAuth: true,
  props: {
    domainEic: Property.ShortText({ displayName: 'Bidding Zone EIC', description: 'Use the same EIC for in_Domain and out_Domain.', required: true }),
    ...periodProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return entsoeRequest(context.auth, clean({
      documentType: 'A44',
      in_Domain: props.domainEic,
      out_Domain: props.domainEic,
      periodStart: props.periodStart,
      periodEnd: props.periodEnd,
    }))
  },
})

const getTotalLoadAction = createAction({
  name: 'get_total_load',
  displayName: 'Get Total Load',
  description: 'Get ENTSO-E total load documents for an area and process type.',
  requireAuth: true,
  props: {
    domainEic: Property.ShortText({ displayName: 'Domain EIC', required: true }),
    processType: Property.StaticDropdown({
      displayName: 'Process Type',
      required: true,
      defaultValue: 'A16',
      options: { options: [{ label: 'Realised', value: 'A16' }, { label: 'Day ahead', value: 'A01' }] },
    }),
    ...periodProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return entsoeRequest(context.auth, clean({
      documentType: 'A65',
      processType: props.processType ?? 'A16',
      outBiddingZone_Domain: props.domainEic,
      periodStart: props.periodStart,
      periodEnd: props.periodEnd,
    }))
  },
})

const getGenerationForecastAction = createAction({
  name: 'get_generation_forecast',
  displayName: 'Get Generation Forecast',
  description: 'Get ENTSO-E generation forecast documents for a bidding zone and period.',
  requireAuth: true,
  props: {
    domainEic: Property.ShortText({ displayName: 'Bidding Zone EIC', required: true }),
    psrType: Property.ShortText({ displayName: 'PSR Type', description: 'Optional production-source type code.', required: false }),
    ...periodProps,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return entsoeRequest(context.auth, clean({
      documentType: 'A69',
      processType: 'A01',
      in_Domain: props.domainEic,
      psrType: props.psrType,
      periodStart: props.periodStart,
      periodEnd: props.periodEnd,
    }))
  },
})

const transparencyDocumentChangedTrigger = createTrigger({
  name: 'transparency_document_changed',
  displayName: 'Transparency Document Changed',
  description: 'Triggers when the XML response body for an ENTSO-E query changes after the initial baseline.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    documentType: Property.ShortText({ displayName: 'Document Type', required: true }),
    processType: Property.ShortText({ displayName: 'Process Type', required: false }),
    inDomain: Property.ShortText({ displayName: 'In Domain EIC', required: false }),
    outDomain: Property.ShortText({ displayName: 'Out Domain EIC', required: false }),
    biddingZoneDomain: Property.ShortText({ displayName: 'Bidding Zone Domain EIC', required: false }),
    controlAreaDomain: Property.ShortText({ displayName: 'Control Area Domain EIC', required: false }),
    ...periodProps,
  },
  sampleData: { contentType: 'application/xml', body: '<Publication_MarketDocument />' },
  async onEnable(context) {
    const result = await entsoeRequest(context.auth, commonParams(context.propsValue as JsonObject))
    await context.store.put('lastBody', result.body)
  },
  async onDisable(context) {
    await context.store.put('lastBody', '')
  },
  async run(context) {
    const result = await entsoeRequest(context.auth, commonParams(context.propsValue as JsonObject))
    const lastBody = await context.store.get('lastBody') as string | undefined
    await context.store.put('lastBody', result.body)
    return lastBody && lastBody !== result.body ? [result] : []
  },
})

export const entsoE = createPiece({
  displayName: 'ENTSO-E Transparency Platform',
  description: 'ENTSO-E Transparency Platform REST API data extraction for European electricity market documents.',
  logoUrl: 'https://weavz.io/integrations/entso-e.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [queryTransparencyDataAction, getDayAheadPricesAction, getTotalLoadAction, getGenerationForecastAction],
  triggers: [transparencyDocumentChangedTrigger],
})
