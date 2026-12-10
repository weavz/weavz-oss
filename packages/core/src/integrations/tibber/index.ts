import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const GRAPHQL_URL = 'https://api.tibber.com/v1-beta/gql'

const auth = PieceAuth.SecretText({
  displayName: 'Access Token',
  description: 'Tibber personal access token from the Tibber Developer API Explorer.',
  required: true,
})

function token(authValue: unknown): string {
  if (typeof authValue !== 'string' || !authValue.trim()) throw new Error('Tibber access token is required.')
  return authValue.trim()
}

async function gql(authValue: unknown, query: string, variables?: JsonObject): Promise<JsonObject> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token(authValue)}`,
    },
    body: JSON.stringify({ query, variables: variables ?? {} }),
  })
  const text = await response.text()
  const parsed = text ? JSON.parse(text) : {}
  if (!response.ok || parsed.errors) throw new Error(`Tibber API error (${response.status}): ${JSON.stringify(parsed.errors ?? parsed)}`)
  return parsed.data as JsonObject
}

function homes(data: JsonObject): JsonObject[] {
  const viewer = data.viewer
  if (!viewer || typeof viewer !== 'object') return []
  const value = (viewer as JsonObject).homes
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object') as JsonObject[] : []
}

function selectedHome(data: JsonObject, homeId?: unknown): JsonObject | undefined {
  const all = homes(data)
  if (!homeId) return all[0]
  return all.find(home => String(home.id) === String(homeId))
}

function priceInfo(home: JsonObject | undefined): JsonObject | undefined {
  const subscription = home?.currentSubscription
  if (!subscription || typeof subscription !== 'object') return undefined
  const info = (subscription as JsonObject).priceInfo
  return info && typeof info === 'object' ? info as JsonObject : undefined
}

const viewerQuery = `
query ViewerHomes {
  viewer {
    name
    login
    homes {
      id
      appNickname
      size
      type
      address { address1 address2 address3 postalCode city country }
      currentSubscription {
        priceInfo {
          current { total energy tax startsAt level currency }
          today { total energy tax startsAt level currency }
          tomorrow { total energy tax startsAt level currency }
        }
      }
    }
  }
}`

const consumptionQuery = `
query HomeConsumption($homeId: ID!, $last: Int!, $resolution: EnergyResolution!) {
  viewer {
    home(id: $homeId) {
      id
      consumption(resolution: $resolution, last: $last) {
        nodes {
          from
          to
          cost
          unitPrice
          unitPriceVAT
          consumption
          consumptionUnit
        }
      }
    }
  }
}`

const listHomesAction = createAction({
  name: 'list_homes',
  displayName: 'List Homes',
  description: 'List Tibber homes with address and current subscription price information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return gql(context.auth, viewerQuery)
  },
})

const getCurrentPriceAction = createAction({
  name: 'get_current_price',
  displayName: 'Get Current Price',
  description: 'Get current, today, and tomorrow electricity prices for a Tibber home.',
  requireAuth: true,
  props: {
    homeId: Property.ShortText({ displayName: 'Home ID', description: 'Optional. Defaults to the first home returned by Tibber.', required: false }),
  },
  async run(context) {
    const data = await gql(context.auth, viewerQuery)
    const home = selectedHome(data, (context.propsValue as JsonObject).homeId)
    if (!home) throw new Error('No Tibber home was found for this token.')
    return { homeId: home.id, appNickname: home.appNickname, priceInfo: priceInfo(home) }
  },
})

const listConsumptionAction = createAction({
  name: 'list_consumption',
  displayName: 'List Consumption',
  description: 'List recent Tibber consumption intervals for a home.',
  requireAuth: true,
  props: {
    homeId: Property.ShortText({ displayName: 'Home ID', required: true }),
    resolution: Property.StaticDropdown({
      displayName: 'Resolution',
      required: true,
      defaultValue: 'HOURLY',
      options: { options: [{ label: 'Hourly', value: 'HOURLY' }, { label: 'Daily', value: 'DAILY' }, { label: 'Weekly', value: 'WEEKLY' }, { label: 'Monthly', value: 'MONTHLY' }, { label: 'Annual', value: 'ANNUAL' }] },
    }),
    last: Property.Number({ displayName: 'Last Intervals', required: false, defaultValue: 24 }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return gql(context.auth, consumptionQuery, {
      homeId: String(props.homeId),
      resolution: props.resolution ?? 'HOURLY',
      last: Number(props.last ?? 24),
    })
  },
})

const priceThresholdTrigger = createTrigger({
  name: 'price_threshold',
  displayName: 'Price Threshold Met',
  description: 'Triggers when the current Tibber total price crosses a threshold.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    homeId: Property.ShortText({ displayName: 'Home ID', required: false }),
    threshold: Property.Number({ displayName: 'Threshold', description: 'Compared to current.priceInfo.current.total.', required: true }),
    comparison: Property.StaticDropdown({
      displayName: 'Comparison',
      required: true,
      defaultValue: 'below',
      options: { options: [{ label: 'Below or equal', value: 'below' }, { label: 'Above or equal', value: 'above' }] },
    }),
  },
  sampleData: { total: 0.12, energy: 0.08, tax: 0.04, level: 'CHEAP', startsAt: '2026-06-22T10:00:00+02:00' },
  async onEnable(context) {
    await context.store.put('wasMet', false)
  },
  async onDisable(context) {
    await context.store.put('wasMet', false)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const data = await gql(context.auth, viewerQuery)
    const current = priceInfo(selectedHome(data, props.homeId))?.current
    if (!current || typeof current !== 'object' || typeof (current as JsonObject).total !== 'number') return []
    const total = (current as JsonObject).total as number
    const met = props.comparison === 'above' ? total >= Number(props.threshold) : total <= Number(props.threshold)
    const wasMet = await context.store.get('wasMet') as boolean | undefined
    await context.store.put('wasMet', met)
    return met && !wasMet ? [current as JsonObject] : []
  },
})

export const tibber = createPiece({
  displayName: 'Tibber',
  description: 'Tibber home electricity prices and consumption through the GraphQL API',
  logoUrl: 'https://weavz.io/integrations/tibber.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth,
  actions: [listHomesAction, getCurrentPriceAction, listConsumptionAction],
  triggers: [priceThresholdTrigger],
})
