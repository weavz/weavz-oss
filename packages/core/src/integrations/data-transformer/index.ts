import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

// ============================================================================
// Data Transformer — JSON transformation, object merging, array filtering
// ============================================================================

// JSONPath-like accessor (simple dot notation)
function getNestedValue(obj: unknown, path: string): unknown {
  if (!path.startsWith('$.')) return undefined
  const keys = path.slice(2).split('.')
  let current: unknown = obj
  for (const key of keys) {
    if (current && typeof current === 'object' && key in current) {
      current = (current as Record<string, unknown>)[key]
    } else {
      return undefined
    }
  }
  return current
}

// Deep merge helper
function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const result = { ...target }
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === 'object' &&
      !Array.isArray(target[key])
    ) {
      result[key] = deepMerge(target[key] as Record<string, unknown>, source[key] as Record<string, unknown>)
    } else {
      result[key] = source[key]
    }
  }
  return result
}

// MongoDB-style operator filtering
function matchesCondition(value: unknown, condition: unknown): boolean {
  if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
    const operators = condition as Record<string, unknown>
    for (const [op, opValue] of Object.entries(operators)) {
      switch (op) {
        case '$gt':
          if (typeof value !== 'number' || typeof opValue !== 'number') return false
          if (!(value > opValue)) return false
          break
        case '$gte':
          if (typeof value !== 'number' || typeof opValue !== 'number') return false
          if (!(value >= opValue)) return false
          break
        case '$lt':
          if (typeof value !== 'number' || typeof opValue !== 'number') return false
          if (!(value < opValue)) return false
          break
        case '$lte':
          if (typeof value !== 'number' || typeof opValue !== 'number') return false
          if (!(value <= opValue)) return false
          break
        case '$ne':
          if (value === opValue) return false
          break
        case '$in':
          if (!Array.isArray(opValue)) return false
          if (!opValue.includes(value)) return false
          break
        case '$nin':
          if (!Array.isArray(opValue)) return false
          if (opValue.includes(value)) return false
          break
        default:
          return false
      }
    }
    return true
  } else {
    // Direct equality
    return value === condition
  }
}

function filterItem(item: unknown, conditions: Record<string, unknown>): boolean {
  if (!item || typeof item !== 'object') return false
  const obj = item as Record<string, unknown>

  for (const [key, condition] of Object.entries(conditions)) {
    if (!matchesCondition(obj[key], condition)) return false
  }
  return true
}

const transformJsonAction = createAction({
  name: 'transform_json',
  displayName: 'Transform JSON',
  description: 'Transform JSON using JSONPath-like mapping. Map input fields to output fields using dot notation (e.g., $.user.email).',
  requireAuth: false,
  props: {
    input: Property.Json({
      displayName: 'Input',
      description: 'Input JSON object to transform',
      required: true,
    }),
    mapping: Property.Json({
      displayName: 'Mapping',
      description: 'Mapping object where keys are output field names and values are JSONPath selectors (e.g., {"name": "$.user.firstName", "email": "$.user.email"})',
      required: true,
    }),
  },
  async run(context) {
    const input = context.propsValue.input
    const mapping = context.propsValue.mapping as Record<string, unknown>

    const output: Record<string, unknown> = {}

    for (const [outputKey, selector] of Object.entries(mapping)) {
      if (typeof selector === 'string') {
        output[outputKey] = getNestedValue(input, selector)
      } else {
        output[outputKey] = selector
      }
    }

    return { success: true, output }
  },
})

const mergeObjectsAction = createAction({
  name: 'merge_objects',
  displayName: 'Merge Objects',
  description: 'Merge multiple objects using a specified strategy.',
  requireAuth: false,
  props: {
    objects: Property.Array({
      displayName: 'Objects',
      description: 'Array of objects to merge',
      required: true,
    }),
    strategy: Property.StaticDropdown({
      displayName: 'Merge Strategy',
      description: 'How to merge the objects',
      required: true,
      options: {
        options: [
          { label: 'Deep Merge', value: 'deep' },
          { label: 'Shallow Merge', value: 'shallow' },
          { label: 'First Wins', value: 'first' },
          { label: 'Last Wins', value: 'last' },
        ],
      },
      defaultValue: 'shallow',
    }),
  },
  async run(context) {
    const objects = context.propsValue.objects as unknown[]
    const strategy = context.propsValue.strategy as string

    if (!Array.isArray(objects) || objects.length === 0) {
      return { success: false, error: 'Objects must be a non-empty array' }
    }

    const validObjects = objects.filter(
      (obj): obj is Record<string, unknown> => obj !== null && typeof obj === 'object' && !Array.isArray(obj)
    )

    if (validObjects.length === 0) {
      return { success: false, error: 'No valid objects to merge' }
    }

    let result: Record<string, unknown> = {}

    switch (strategy) {
      case 'deep':
        for (const obj of validObjects) {
          result = deepMerge(result, obj)
        }
        break
      case 'shallow':
        for (const obj of validObjects) {
          result = { ...result, ...obj }
        }
        break
      case 'first':
        result = validObjects[0]
        break
      case 'last':
        result = validObjects[validObjects.length - 1]
        break
      default:
        return { success: false, error: `Unknown strategy: ${strategy}` }
    }

    return { success: true, result, mergedCount: validObjects.length }
  },
})

const filterArrayAction = createAction({
  name: 'filter_array',
  displayName: 'Filter Array',
  description: 'Filter array items using MongoDB-style query operators ($gt, $lt, $in, etc.).',
  requireAuth: false,
  props: {
    array: Property.Array({
      displayName: 'Array',
      description: 'Array to filter',
      required: true,
    }),
    conditions: Property.Json({
      displayName: 'Conditions',
      description: 'Filter conditions as key-value pairs. Supports operators: $gt, $gte, $lt, $lte, $ne, $in, $nin (e.g., {"age": {"$gte": 18}, "status": "active"})',
      required: true,
    }),
  },
  async run(context) {
    const array = context.propsValue.array as unknown[]
    const conditions = context.propsValue.conditions as Record<string, unknown>

    if (!Array.isArray(array)) {
      return { success: false, error: 'Input must be an array' }
    }

    const filtered = array.filter((item) => filterItem(item, conditions))

    return { success: true, filtered, originalCount: array.length, filteredCount: filtered.length }
  },
})

const batchArrayAction = createAction({
  name: 'batch_array',
  displayName: 'Batch Array',
  description: 'Split an array into batches of a specified size.',
  requireAuth: false,
  props: {
    array: Property.Array({
      displayName: 'Array',
      description: 'Array to batch',
      required: true,
    }),
    batchSize: Property.Number({
      displayName: 'Batch Size',
      description: 'Number of items per batch',
      required: true,
    }),
  },
  async run(context) {
    const array = context.propsValue.array as unknown[]
    const batchSize = context.propsValue.batchSize as number

    if (!Array.isArray(array)) {
      return { success: false, error: 'Input must be an array' }
    }

    if (batchSize <= 0) {
      return { success: false, error: 'Batch size must be greater than 0' }
    }

    const batches: unknown[][] = []
    for (let i = 0; i < array.length; i += batchSize) {
      batches.push(array.slice(i, i + batchSize))
    }

    return { success: true, batches, batchCount: batches.length, itemCount: array.length }
  },
})

export const dataTransformer = createPiece({
  displayName: 'Data Transformer',
  description: 'Transform, merge, filter, and batch JSON data. Simple JSONPath mapping, MongoDB-style filtering, and flexible merge strategies.',
  logoUrl: 'https://weavz.io/integrations/data-transformer.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [transformJsonAction, mergeObjectsAction, filterArrayAction, batchArrayAction],
  triggers: [],
})
