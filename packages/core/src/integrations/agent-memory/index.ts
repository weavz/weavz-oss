import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

// ============================================================================
// Agent Memory — Knowledge graph memory for AI agents
// ============================================================================

interface Entity {
  name: string
  type: string
  observations: string[]
}

interface Relation {
  from: string
  to: string
  type: string
}

const ENTITIES_INDEX_KEY = '__entities_index'
const RELATIONS_INDEX_KEY = '__relations_index'

function getKvStore(context: any) {
  const kvStore = (context as any).__kvStore
  if (!kvStore) throw new Error('State KV not available')
  return kvStore
}

async function getEntitiesIndex(kvStore: any): Promise<string[]> {
  const index = await kvStore.get(ENTITIES_INDEX_KEY)
  return Array.isArray(index) ? index : []
}

async function getRelationsIndex(kvStore: any): Promise<Relation[]> {
  const index = await kvStore.get(RELATIONS_INDEX_KEY)
  return Array.isArray(index) ? index : []
}

async function getEntity(kvStore: any, name: string): Promise<Entity | null> {
  const entity = await kvStore.get('entity:' + name)
  return entity || null
}

const createEntitiesAction = createAction({
  name: 'create_entities',
  displayName: 'Create Entities',
  description: 'Create one or more entities in the knowledge graph.',
  requireAuth: false,
  props: {
    entities: Property.Json({
      displayName: 'Entities',
      description: 'Array of entities to create. Each entity: { name: string, type: string, observations?: string[] }',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const entities = context.propsValue.entities as unknown as Array<{ name: string; type: string; observations?: string[] }>

    if (!Array.isArray(entities)) throw new Error('entities must be an array')

    const index = await getEntitiesIndex(kvStore)
    const created: string[] = []

    for (const e of entities) {
      if (!e.name || !e.type) continue
      const entity: Entity = {
        name: e.name,
        type: e.type,
        observations: e.observations || [],
      }
      await kvStore.put('entity:' + e.name, entity)
      if (!index.includes(e.name)) {
        index.push(e.name)
      }
      created.push(e.name)
    }

    await kvStore.put(ENTITIES_INDEX_KEY, index)
    return { success: true, created, count: created.length }
  },
})

const addObservationsAction = createAction({
  name: 'add_observations',
  displayName: 'Add Observations',
  description: 'Add observations to existing entities in the knowledge graph.',
  requireAuth: false,
  props: {
    observations: Property.Json({
      displayName: 'Observations',
      description: 'Array of observation batches. Each: { entityName: string, contents: string[] }',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const observations = context.propsValue.observations as unknown as Array<{ entityName: string; contents: string[] }>

    if (!Array.isArray(observations)) throw new Error('observations must be an array')

    const results: Array<{ entityName: string; added: number }> = []

    for (const obs of observations) {
      if (!obs.entityName || !Array.isArray(obs.contents)) continue
      const entity = await getEntity(kvStore, obs.entityName)
      if (!entity) {
        results.push({ entityName: obs.entityName, added: 0 })
        continue
      }
      const newObs = obs.contents.filter((c: string) => !entity.observations.includes(c))
      entity.observations.push(...newObs)
      await kvStore.put('entity:' + obs.entityName, entity)
      results.push({ entityName: obs.entityName, added: newObs.length })
    }

    return { success: true, results }
  },
})

const createRelationsAction = createAction({
  name: 'create_relations',
  displayName: 'Create Relations',
  description: 'Create relations between entities in the knowledge graph.',
  requireAuth: false,
  props: {
    relations: Property.Json({
      displayName: 'Relations',
      description: 'Array of relations. Each: { from: string, to: string, type: string }',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const relations = context.propsValue.relations as unknown as Relation[]

    if (!Array.isArray(relations)) throw new Error('relations must be an array')

    const index = await getRelationsIndex(kvStore)
    let added = 0

    for (const r of relations) {
      if (!r.from || !r.to || !r.type) continue
      const exists = index.some(
        (existing: Relation) => existing.from === r.from && existing.to === r.to && existing.type === r.type
      )
      if (!exists) {
        index.push({ from: r.from, to: r.to, type: r.type })
        added++
      }
    }

    await kvStore.put(RELATIONS_INDEX_KEY, index)
    return { success: true, added }
  },
})

const searchAction = createAction({
  name: 'search',
  displayName: 'Search',
  description: 'Search entities by query string across names, types, and observations.',
  requireAuth: false,
  props: {
    query: Property.ShortText({
      displayName: 'Query',
      description: 'Text to search for in entity names, types, and observations',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const query = (context.propsValue.query as string).toLowerCase()

    const index = await getEntitiesIndex(kvStore)
    const matches: Entity[] = []

    for (const name of index) {
      const entity = await getEntity(kvStore, name)
      if (!entity) continue

      const nameMatch = entity.name.toLowerCase().includes(query)
      const typeMatch = entity.type.toLowerCase().includes(query)
      const obsMatch = entity.observations.some((o: string) => o.toLowerCase().includes(query))

      if (nameMatch || typeMatch || obsMatch) {
        matches.push(entity)
      }
    }

    return { matches, count: matches.length, query }
  },
})

const readGraphAction = createAction({
  name: 'read_graph',
  displayName: 'Read Graph',
  description: 'Read the entire knowledge graph including all entities and relations.',
  requireAuth: false,
  props: {
  },
  async run(context) {
    const kvStore = getKvStore(context)

    const entityNames = await getEntitiesIndex(kvStore)
    const entities: Entity[] = []

    for (const name of entityNames) {
      const entity = await getEntity(kvStore, name)
      if (entity) entities.push(entity)
    }

    const relations = await getRelationsIndex(kvStore)

    return { entities, relations, entityCount: entities.length, relationCount: relations.length }
  },
})

const getEntityAction = createAction({
  name: 'get_entity',
  displayName: 'Get Entity',
  description: 'Get a specific entity by name from the knowledge graph.',
  requireAuth: false,
  props: {
    name: Property.ShortText({
      displayName: 'Entity Name',
      description: 'Name of the entity to retrieve',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const name = context.propsValue.name as string

    const entity = await getEntity(kvStore, name)
    if (!entity) return { entity: null, exists: false }
    return { entity, exists: true }
  },
})

const deleteEntitiesAction = createAction({
  name: 'delete_entities',
  displayName: 'Delete Entities',
  description: 'Delete entities by name from the knowledge graph. Also removes related relations.',
  requireAuth: false,
  props: {
    names: Property.Json({
      displayName: 'Entity Names',
      description: 'Array of entity names to delete (string array)',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const names = context.propsValue.names as unknown as string[]

    if (!Array.isArray(names)) throw new Error('names must be an array of strings')

    const entityIndex = await getEntitiesIndex(kvStore)
    const relationsIndex = await getRelationsIndex(kvStore)
    const namesSet = new Set(names)

    // Remove entities from KV and index
    const remaining = entityIndex.filter((n: string) => !namesSet.has(n))
    for (const name of names) {
      await kvStore.delete('entity:' + name)
    }
    await kvStore.put(ENTITIES_INDEX_KEY, remaining)

    // Remove related relations
    const remainingRelations = relationsIndex.filter(
      (r: Relation) => !namesSet.has(r.from) && !namesSet.has(r.to)
    )
    await kvStore.put(RELATIONS_INDEX_KEY, remainingRelations)

    return {
      success: true,
      deletedEntities: names.length,
      deletedRelations: relationsIndex.length - remainingRelations.length,
    }
  },
})

const deleteObservationsAction = createAction({
  name: 'delete_observations',
  displayName: 'Delete Observations',
  description: 'Remove specific observations from an entity.',
  requireAuth: false,
  props: {
    entityName: Property.ShortText({
      displayName: 'Entity Name',
      description: 'Name of the entity to remove observations from',
      required: true,
    }),
    observations: Property.Json({
      displayName: 'Observations',
      description: 'Array of observation strings to remove',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const entityName = context.propsValue.entityName as string
    const toRemove = context.propsValue.observations as unknown as string[]

    if (!Array.isArray(toRemove)) throw new Error('observations must be an array of strings')

    const entity = await getEntity(kvStore, entityName)
    if (!entity) return { success: false, error: 'Entity not found' }

    const removeSet = new Set(toRemove)
    const before = entity.observations.length
    entity.observations = entity.observations.filter((o: string) => !removeSet.has(o))
    await kvStore.put('entity:' + entityName, entity)

    return { success: true, entityName, removed: before - entity.observations.length }
  },
})

const deleteRelationsAction = createAction({
  name: 'delete_relations',
  displayName: 'Delete Relations',
  description: 'Delete specific relations from the knowledge graph.',
  requireAuth: false,
  props: {
    relations: Property.Json({
      displayName: 'Relations',
      description: 'Array of relations to delete. Each: { from: string, to: string, type: string }',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const toRemove = context.propsValue.relations as unknown as Relation[]

    if (!Array.isArray(toRemove)) throw new Error('relations must be an array')

    const index = await getRelationsIndex(kvStore)
    const before = index.length

    const remaining = index.filter((r: Relation) => {
      return !toRemove.some(
        (rm: Relation) => rm.from === r.from && rm.to === r.to && rm.type === r.type
      )
    })

    await kvStore.put(RELATIONS_INDEX_KEY, remaining)
    return { success: true, deleted: before - remaining.length }
  },
})

export const agentMemory = createPiece({
  displayName: 'Agent Memory',
  description: 'Knowledge graph memory for AI agents. Create entities, observations, and relations to build persistent understanding across executions. Persistence scope is configured on the workspace integration.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/store.svg',
  authors: [],
  categories: [PieceCategory.CORE],
  auth: PieceAuth.None(),
  actions: [
    createEntitiesAction,
    addObservationsAction,
    createRelationsAction,
    searchAction,
    readGraphAction,
    getEntityAction,
    deleteEntitiesAction,
    deleteObservationsAction,
    deleteRelationsAction,
  ],
  triggers: [],
})
