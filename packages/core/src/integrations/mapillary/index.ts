import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

type QueryValue = string | number | boolean | undefined | null

const BASE_URL = 'https://graph.mapillary.com'
const DEFAULT_IMAGE_FIELDS = 'id,geometry,computed_geometry,captured_at,compass_angle,sequence,thumb_1024_url,thumb_2048_url'
const DEFAULT_FEATURE_FIELDS = 'id,geometry,first_seen_at,last_seen_at,object_value,object_type,images'

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function appendQuery(url: URL, params: Record<string, QueryValue>): void {
  for (const [key, value] of Object.entries(params)) {
    if (hasValue(value)) url.searchParams.set(key, String(value))
  }
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function mapillaryGet(auth: unknown, path: string, params: Record<string, QueryValue>): Promise<unknown> {
  const url = new URL(path, BASE_URL)
  appendQuery(url, { ...params, access_token: secretTextValue(auth, 'Mapillary access token') })
  const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } })
  const body = await parseResponse(response)
  if (!response.ok || (body && typeof body === 'object' && 'error' in body)) {
    throw new Error(`Mapillary API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

const listImagesAction = createAction({
  name: 'list_images',
  displayName: 'List Images',
  description: 'List Mapillary API v4 images by bounding box, organization, sequence, creator, or capture time.',
  requireAuth: true,
  props: {
    bbox: Property.ShortText({ displayName: 'Bounding Box', description: 'minLon,minLat,maxLon,maxLat.', required: false }),
    startCapturedAt: Property.ShortText({ displayName: 'Start Captured At', required: false }),
    endCapturedAt: Property.ShortText({ displayName: 'End Captured At', required: false }),
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: false }),
    sequenceId: Property.ShortText({ displayName: 'Sequence ID', required: false }),
    creatorId: Property.ShortText({ displayName: 'Creator ID', required: false }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: DEFAULT_IMAGE_FIELDS }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return mapillaryGet(context.auth, '/images', {
      bbox: props.bbox,
      start_captured_at: props.startCapturedAt,
      end_captured_at: props.endCapturedAt,
      organization_id: props.organizationId,
      sequence_id: props.sequenceId,
      creator_id: props.creatorId,
      fields: props.fields || DEFAULT_IMAGE_FIELDS,
      limit: props.limit ?? 50,
    })
  },
})

const getImageAction = createAction({
  name: 'get_image',
  displayName: 'Get Image',
  description: 'Get a Mapillary image entity by ID with explicit fields.',
  requireAuth: true,
  props: {
    imageId: Property.ShortText({ displayName: 'Image ID', required: true }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: DEFAULT_IMAGE_FIELDS }),
  },
  async run(context) {
    const props = context.propsValue as { imageId: string; fields?: string }
    return mapillaryGet(context.auth, `/${encodeURIComponent(props.imageId)}`, { fields: props.fields || DEFAULT_IMAGE_FIELDS })
  },
})

const listMapFeaturesAction = createAction({
  name: 'list_map_features',
  displayName: 'List Map Features',
  description: 'List Mapillary map features, such as detected traffic signs or objects, inside a bounding box.',
  requireAuth: true,
  props: {
    bbox: Property.ShortText({ displayName: 'Bounding Box', description: 'minLon,minLat,maxLon,maxLat.', required: true }),
    objectValue: Property.ShortText({ displayName: 'Object Value', required: false }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: DEFAULT_FEATURE_FIELDS }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    return mapillaryGet(context.auth, '/map_features', {
      bbox: props.bbox,
      object_value: props.objectValue,
      fields: props.fields || DEFAULT_FEATURE_FIELDS,
      limit: props.limit ?? 50,
    })
  },
})

const getMapFeatureAction = createAction({
  name: 'get_map_feature',
  displayName: 'Get Map Feature',
  description: 'Get one Mapillary map feature entity by ID.',
  requireAuth: true,
  props: {
    featureId: Property.ShortText({ displayName: 'Feature ID', required: true }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: DEFAULT_FEATURE_FIELDS }),
  },
  async run(context) {
    const props = context.propsValue as { featureId: string; fields?: string }
    return mapillaryGet(context.auth, `/${encodeURIComponent(props.featureId)}`, { fields: props.fields || DEFAULT_FEATURE_FIELDS })
  },
})

const newImagesTrigger = createTrigger({
  name: 'new_images',
  displayName: 'New Images',
  description: 'Poll Mapillary for newly captured images in a bounding box after the last poll.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    bbox: Property.ShortText({ displayName: 'Bounding Box', description: 'minLon,minLat,maxLon,maxLat.', required: true }),
    organizationId: Property.ShortText({ displayName: 'Organization ID', required: false }),
    fields: Property.LongText({ displayName: 'Fields', required: false, defaultValue: DEFAULT_IMAGE_FIELDS }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  sampleData: { id: '123', captured_at: '2026-01-01T00:00:00Z' },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable(context) {
    await context.store.put('lastPoll', undefined)
  },
  async run(context) {
    const props = context.propsValue as Record<string, QueryValue>
    const previous = (await context.store.get('lastPoll') as string | undefined) ?? new Date().toISOString()
    const next = new Date().toISOString()
    await context.store.put('lastPoll', next)
    const data = await mapillaryGet(context.auth, '/images', {
      bbox: props.bbox,
      organization_id: props.organizationId,
      start_captured_at: previous,
      end_captured_at: next,
      fields: props.fields || DEFAULT_IMAGE_FIELDS,
      limit: props.limit ?? 50,
    }) as { data?: unknown[] }
    return Array.isArray(data.data) ? data.data : []
  },
})

export const mapillary = createPiece({
  displayName: 'Mapillary',
  description: 'Search street-level imagery and map features through Mapillary API v4.',
  logoUrl: 'https://weavz.io/integrations/mapillary.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({ displayName: 'Access Token', description: 'Mapillary API v4 access token.', required: true }),
  actions: [listImagesAction, getImageAction, listMapFeaturesAction, getMapFeatureAction],
  triggers: [newImagesTrigger],
})
