type JsonObject = Record<string, unknown>

const API_BASE_URL = 'https://api.figma.com'
const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 15_000
const OUTLINE_OUTPUT_BYTES = 24 * 1024
const CONTEXT_OUTPUT_BYTES = 48 * 1024
const HARD_OUTPUT_BYTES = 96 * 1024
const MAX_FIELD_STRING = 2_048
const MAX_ARRAY_ITEMS = 12
const MAX_OBJECT_FIELDS = 32

export type DesignContextOptions = {
  fileKey: string
  version?: string
  nodeIds?: string
  parentNodeId?: string
  depth?: number
  maxNodes?: number
}

type ParsedFileInput = { fileKey: string; urlNodeIds: string[] }
type Truncation = { value: unknown; truncated: boolean }

function asObject(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function validateNodeId(value: string): string {
  const nodeId = value.trim()
  // The REST schema treats node IDs as strings. Keep the selection delimiter
  // unambiguous while allowing IDs beyond the common numeric page:node form.
  if (nodeId.length > 256 || !/^[A-Za-z0-9_:.\-;]+$/.test(nodeId)) throw new Error('Figma node IDs must be 1 to 256 URL-safe identifier characters.')
  return nodeId
}

function boundedVersion(value: string | undefined): string | undefined {
  if (value === undefined || value === '') return undefined
  if (value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Version ID must be at most 256 characters and contain no control characters.')
  return value
}

function parseFileInput(value: string): ParsedFileInput {
  const input = value.trim()
  if (!input) throw new Error('Figma fileKey is required.')

  let fileKey = input
  let urlNodeIds: string[] = []
  if (/^https?:\/\//i.test(input)) {
    let url: URL
    try {
      url = new URL(input)
    } catch {
      throw new Error('Figma file URL is invalid.')
    }
    if (url.protocol !== 'https:' || !['figma.com', 'www.figma.com'].includes(url.hostname)
      || (url.port && url.port !== '443') || url.username || url.password) {
      throw new Error('Figma file URLs must use HTTPS on figma.com or www.figma.com without credentials or a custom port.')
    }
    const match = url.pathname.match(/^\/(?:design|file|proto)\/([^/]+)(?:\/|$)/)
    if (!match) throw new Error('Figma URL must identify a design, file, or prototype.')
    fileKey = decodeURIComponent(match[1])
    const queryNodeId = url.searchParams.get('node-id')
    if (queryNodeId) {
      // Standard Figma node links encode the colon separator as a hyphen.
      // Preserve richer string/path IDs that already use REST separators.
      const apiNodeId = queryNodeId.includes(':') || queryNodeId.includes(';')
        ? queryNodeId
        : queryNodeId.replace(/-/g, ':')
      urlNodeIds = [validateNodeId(apiNodeId)]
    }
  }
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(fileKey)) throw new Error('Figma fileKey contains unsupported characters.')
  return { fileKey, urlNodeIds }
}

function parseNodeIds(value: unknown, urlNodeIds: string[], required: boolean): string[] {
  const supplied = typeof value === 'string' ? value.split(',').map(item => item.trim()).filter(Boolean) : []
  const nodeIds = supplied.length ? supplied : urlNodeIds
  if (!nodeIds.length && required) throw new Error('Provide 1 to 10 node IDs, or include one validated node-id in the Figma file URL.')
  if (nodeIds.length > 10) throw new Error('Select at most 10 Figma node IDs per request.')
  const validated = nodeIds.map(validateNodeId)
  if (new Set(validated).size !== validated.length) throw new Error('Figma node IDs must be unique.')
  return validated
}

function boundedDepth(value: unknown): number {
  if (value === undefined || value === null || value === '') return 1
  const depth = Number(value)
  if (!Number.isInteger(depth) || depth < 1 || depth > 2) throw new Error('Depth must be the integer 1 or 2.')
  return depth
}

function boundedMaxNodes(value: unknown): number {
  if (value === undefined || value === null || value === '') return 100
  const maxNodes = Number(value)
  if (!Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 200) throw new Error('maxNodes must be an integer from 1 to 200.')
  return maxNodes
}

async function readBoundedBody(response: Response, controller: AbortController): Promise<unknown> {
  if (!response.body) {
    return {}
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  const abortRead = new Promise<never>((_, reject) => {
    if (controller.signal.aborted) reject(new Error('Figma request timed out while reading the response.'))
    else controller.signal.addEventListener('abort', () => reject(new Error('Figma request timed out while reading the response.')), { once: true })
  })
  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), abortRead])
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > MAX_UPSTREAM_BYTES) {
        controller.abort('Figma response exceeded the read limit')
        void reader.cancel().catch(() => undefined)
        throw new Error('Figma response exceeded the 2 MiB read limit; narrow the selection and retry.')
      }
      chunks.push(value)
    }
  } finally {
    if (controller.signal.aborted) void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  const bytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  const text = new TextDecoder().decode(bytes)
  try { return text ? JSON.parse(text) : {} } catch {
    if (response.ok) throw new Error('Figma returned an invalid JSON response.')
    return {}
  }
}

async function boundedFigmaRequest(token: string, path: string, query: Record<string, string>): Promise<{ data: unknown; version?: string }> {
  const url = new URL(`${API_BASE_URL}${path}`)
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort('Figma request timed out'), REQUEST_TIMEOUT_MS)
  try {
    let response: Response
    try {
      response = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      })
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Figma request timed out after 15 seconds.')
      throw new Error('Figma request failed due to a network error.')
    }

    const retryAfter = response.headers.get('retry-after')
    const version = response.headers.get('etag') ?? undefined
    let data: unknown
    try {
      data = await readBoundedBody(response, controller)
    } catch (error) {
      if (controller.signal.aborted && !(error instanceof Error && error.message.includes('2 MiB'))) {
        throw new Error('Figma request timed out after 15 seconds while reading the response.')
      }
      throw error
    }
    if (!response.ok) {
      const status = response.status
      const guidance = status === 403 ? 'Check that this file is accessible and the connection has file_content:read permission.'
        : status === 404 ? 'Check the file key, node IDs, and access to the file.'
            : status === 429 ? `Figma rate limit reached${formatRetryAfter(retryAfter) ? ` (${formatRetryAfter(retryAfter)})` : ''}.`
            : `Figma request failed with status ${status}.`
      throw new Error(guidance)
    }
    return { data, version }
  } finally {
    clearTimeout(timer)
  }
}

function formatRetryAfter(value: string | null): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (trimmed.length > 128) return undefined
  if (/^\d{1,6}$/.test(trimmed)) return `Retry-After: ${trimmed} seconds`
  const timestamp = Date.parse(trimmed)
  return Number.isFinite(timestamp) ? `Retry-After: ${new Date(timestamp).toISOString()}` : undefined
}

const NODE_SUMMARY_FIELDS = [
  'id', 'name', 'type', 'visible', 'locked', 'absoluteBoundingBox', 'relativeTransform', 'size', 'constraints',
  'componentId', 'componentSetId', 'componentProperties', 'componentPropertyReferences', 'variantProperties',
] as const

const NODE_CONTEXT_FIELDS = [
  ...NODE_SUMMARY_FIELDS,
  'characters', 'style', 'characterStyleOverrides', 'styleOverrideTable', 'fills', 'strokes', 'strokeWeight',
  'strokeAlign', 'effects', 'cornerRadius', 'rectangleCornerRadii', 'opacity', 'blendMode', 'clipsContent',
  'layoutMode', 'layoutWrap', 'layoutAlign', 'layoutGrow', 'layoutPositioning', 'layoutSizingHorizontal',
  'layoutSizingVertical', 'layoutSizingMode', 'primaryAxisSizingMode',
  'counterAxisSizingMode', 'primaryAxisAlignItems', 'counterAxisAlignItems', 'itemSpacing', 'counterAxisSpacing',
  'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'itemReverseZIndex', 'strokesIncludedInLayout',
  'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'gridRowCount', 'gridColumnCount', 'gridRowGap',
  'gridColumnGap', 'gridRowsSizing', 'gridColumnsSizing', 'gridRowSpan', 'gridColumnSpan', 'styles',
  'boundVariables', 'explicitVariableModes', 'isMask', 'exportSettings',
] as const

function boundedValue(value: unknown, level = 0): Truncation {
  if (typeof value === 'string') return value.length > MAX_FIELD_STRING
    ? { value: `${value.slice(0, MAX_FIELD_STRING)}…`, truncated: true }
    : { value, truncated: false }
  if (value === null || typeof value !== 'object') return { value, truncated: false }
  if (level >= 5) return { value: '[nested value omitted at depth limit]', truncated: true }
  let truncated = false
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY_ITEMS).map(item => {
      const result = boundedValue(item, level + 1)
      truncated ||= result.truncated
      return result.value
    })
    if (value.length > items.length) truncated = true
    return { value: items, truncated }
  }
  const entries = Object.entries(value as JsonObject)
  const output: JsonObject = {}
  for (const [key, entry] of entries.slice(0, MAX_OBJECT_FIELDS)) {
    const result = boundedValue(entry, level + 1)
    output[key.length > 256 ? `${key.slice(0, 256)}…` : key] = result.value
    truncated ||= result.truncated
    truncated ||= key.length > 256
  }
  if (entries.length > MAX_OBJECT_FIELDS) truncated = true
  return { value: output, truncated }
}

function nodeSummary(rawNode: unknown): { node: JsonObject; truncated: boolean } | undefined {
  const source = asObject(rawNode)
  if (!source) return undefined
  const node: JsonObject = {}
  for (const key of NODE_SUMMARY_FIELDS) {
    if (!(key in source)) continue
    const result = boundedValue(source[key])
    node[key] = result.value
    if (result.truncated) node.truncatedFields = [...(node.truncatedFields as string[] ?? []), key]
  }
  if (Array.isArray(source.children)) {
    node.childCount = source.children.length
    node.childIds = source.children.slice(0, 40).flatMap(child => {
      const childNode = asObject(child)
      return typeof childNode?.id === 'string' ? [boundedValue(childNode.id).value] : []
    })
    if (source.children.length > 40) node.childIdsTruncated = true
  }
  return { node, truncated: Boolean(node.truncatedFields) || Boolean(node.childIdsTruncated) }
}

function contextNode(rawNode: unknown, depth: number): { node: JsonObject; truncated: boolean } | undefined {
  const source = asObject(rawNode)
  if (!source) return undefined
  const node: JsonObject = {}
  const truncatedFields: string[] = []
  for (const key of NODE_CONTEXT_FIELDS) {
    if (!(key in source)) continue
    const result = boundedValue(source[key])
    node[key] = result.value
    if (result.truncated) truncatedFields.push(key)
  }
  if (Array.isArray(source.children)) {
    const childResults = source.children.slice(0, 40).map(child => depth > 1
      ? contextNode(child, depth - 1)
      : nodeSummary(child))
    node.childCount = source.children.length
    node.children = childResults.map(child => child?.node ?? null)
    if (source.children.length > childResults.length || childResults.some(child => child?.truncated)) truncatedFields.push('children')
  }
  if (truncatedFields.length) node.truncatedFields = truncatedFields
  return { node, truncated: truncatedFields.length > 0 }
}

function collectNodes(root: unknown): unknown[] {
  const document = asObject(root)?.document
  if (!asObject(document)) return []
  const nodes: unknown[] = []
  const stack: unknown[] = [document]
  while (stack.length) {
    const node = stack.shift()
    const source = asObject(node)
    if (!source) continue
    nodes.push(node)
    if (Array.isArray(source.children)) stack.push(...source.children)
  }
  return nodes
}

function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

function fitResult<T extends JsonObject>(result: T, initialLimit: number, hardLimit: number, itemsKey: 'nodes' | 'requestedNodes'): T {
  const limit = Math.min(initialLimit, hardLimit)
  const mutable = result as JsonObject
  const items = mutable[itemsKey] as unknown[]
  let removed = 0
  const omittedNodeIds: string[] = Array.isArray(mutable.omittedNodeIds)
    ? (mutable.omittedNodeIds as unknown[]).filter((id): id is string => typeof id === 'string')
    : []
  const extraNodes = Array.isArray(mutable.additionalNodes) ? mutable.additionalNodes as unknown[] : undefined
  const addHint = (hint: string): void => {
    const hints = Array.isArray(mutable.hints) ? mutable.hints as string[] : []
    if (!hints.includes(hint)) mutable.hints = [...hints, hint]
  }

  // Reference metadata is useful, but selected node facts take priority in the
  // advertised response budget. Drop ancillary metadata before selected nodes.
  if (byteLength(mutable) > limit) {
    let omitted = false
    for (const key of ['components', 'componentSets', 'styles']) {
      if (key in mutable) {
        delete mutable[key]
        omitted = true
      }
    }
    if (omitted) {
      mutable.referenceMetadataOmitted = true
      mutable.truncated = true
      addHint('Some component or style metadata was omitted to fit the output byte limit; selected node facts are retained first.')
    }
  }
  while (extraNodes && byteLength(mutable) > limit && extraNodes.length > 0) {
    extraNodes.pop()
    mutable.omittedAdditionalNodeCount = Number(mutable.omittedAdditionalNodeCount ?? 0) + 1
    mutable.truncated = true
  }
  while (byteLength(result) > limit && items.length > 0) {
    const omitted = items.pop()
    const omittedId = asObject(omitted)?.requestedId ?? asObject(omitted)?.id
    if (typeof omittedId === 'string' && omittedNodeIds.length < 40 && !omittedNodeIds.includes(omittedId)) omittedNodeIds.push(omittedId)
    removed += 1
    mutable.truncated = true
    mutable.omittedNodeCount = Number(mutable.omittedNodeCount ?? 0) + 1
    if (itemsKey === 'nodes') mutable.nodeCount = items.length
  }
  if (removed) {
    if (omittedNodeIds.length) mutable.omittedNodeIds = omittedNodeIds
    if (Number(mutable.omittedNodeCount ?? 0) > omittedNodeIds.length && omittedNodeIds.length === 40) mutable.omittedNodeIdsTruncated = true
  }
  if (removed || Number(mutable.omittedAdditionalNodeCount ?? 0) > 0) {
    addHint('Some nodes were omitted to fit the output byte limit. Request narrower selections or expand returned node IDs individually.')
  }
  // Ancillary unresolved/truncation lists also count toward the byte budget.
  if (byteLength(mutable) > limit) {
    for (const key of ['unresolvedReferenceIds', 'truncatedReferenceMetadata']) {
      if (key in mutable) {
        delete mutable[key]
        mutable[`${key}Omitted`] = true
        mutable.truncated = true
      }
    }
  }
  if (byteLength(mutable) > limit) {
    const minimal: JsonObject = {
      fileKey: typeof mutable.fileKey === 'string' ? mutable.fileKey : '',
      truncated: true,
      omittedNodeCount: Number(mutable.omittedNodeCount ?? items.length),
      hints: ['Output exceeded the selected response byte limit. Request fewer nodes or a narrower selection.'],
    }
    if (Array.isArray(mutable.requestedIds)) minimal.requestedIds = mutable.requestedIds
    if (Number(mutable.omittedAdditionalNodeCount ?? 0) > 0) minimal.omittedAdditionalNodeCount = mutable.omittedAdditionalNodeCount
    // All caller-provided strings in this fallback are already length-bounded.
    return minimal as T
  }
  return mutable as T
}

function nodeReferenceMetadata(nodeEntries: Record<string, unknown>, requestedNodes: unknown[]): { metadata: JsonObject; truncated: boolean } {
  const refs = { components: new Set<string>(), componentSets: new Set<string>(), styles: new Set<string>() }
  const visit = (value: unknown): void => {
    const node = asObject(value)
    if (!node) {
      if (Array.isArray(value)) value.forEach(visit)
      return
    }
    if (typeof node.componentId === 'string') refs.components.add(node.componentId)
    if (typeof node.componentSetId === 'string') refs.componentSets.add(node.componentSetId)
    const styles = asObject(node.styles)
    for (const id of Object.values(styles ?? {})) if (typeof id === 'string') refs.styles.add(id)
    if (Array.isArray(node.children)) node.children.forEach(visit)
  }
  requestedNodes.forEach(visit)
  const metadata: JsonObject = {}
  const unresolved: string[] = []
  const truncatedMetadata: string[] = []
  let truncated = false
  for (const [bucket, key] of [['components', 'components'], ['componentSets', 'componentSets'], ['styles', 'styles']] as const) {
    const matches: JsonObject = {}
    for (const id of refs[bucket]) {
      let value: unknown
      for (const entryValue of Object.values(nodeEntries)) {
        const source = asObject(asObject(entryValue)?.[key])
        if (source && Object.hasOwn(source, id) && source[id] !== null) {
          value = source[id]
          break
        }
      }
      if (value === undefined || value === null) unresolved.push(id)
      else {
        const bounded = boundedValue(value)
        matches[id] = bounded.value
        if (bounded.truncated) {
          truncated = true
          truncatedMetadata.push(`${key}.${id}`)
        }
      }
    }
    if (Object.keys(matches).length) metadata[key] = matches
  }
  if (unresolved.length) metadata.unresolvedReferenceIds = unresolved.slice(0, 40)
  if (unresolved.length > 40) {
    metadata.unresolvedReferenceIdsTruncated = true
    truncated = true
  }
  if (truncatedMetadata.length) metadata.truncatedReferenceMetadata = truncatedMetadata.slice(0, 40)
  if (truncatedMetadata.length > 40) {
    metadata.truncatedReferenceMetadataTruncated = true
    truncated = true
  }
  return { metadata, truncated }
}

export async function getFileOutline(token: string, options: DesignContextOptions): Promise<JsonObject> {
  const parsed = parseFileInput(options.fileKey)
  const maxNodes = boundedMaxNodes(options.maxNodes)
  const versionId = boundedVersion(options.version)
  const parentNodeId = options.parentNodeId ? validateNodeId(options.parentNodeId) : parsed.urlNodeIds[0]
  const query: Record<string, string> = { depth: parentNodeId ? String(boundedDepth(options.depth)) : '2' }
  if (versionId) query.version = versionId
  if (parentNodeId) query.ids = parentNodeId
  const endpoint = `/v1/files/${encodeURIComponent(parsed.fileKey)}${parentNodeId ? '/nodes' : ''}`
  const { data, version } = await boundedFigmaRequest(token, endpoint, query)
  const payload = asObject(data) ?? {}
  const requestedNodes = parentNodeId ? payload.nodes : undefined
  const rawRoot = parentNodeId ? asObject(requestedNodes)?.[parentNodeId] : payload
  const document = asObject(rawRoot)?.document
  const found = collectNodes({ document })
  const allSummaries = found.map(nodeSummary).filter((item): item is { node: JsonObject; truncated: boolean } => Boolean(item))
  const included = allSummaries.slice(0, maxNodes)
  const omittedNodeIds = allSummaries.slice(maxNodes).flatMap(({ node }) => typeof node.id === 'string' ? [node.id] : []).slice(0, 40)
  const result: JsonObject = {
    fileKey: parsed.fileKey,
    ...(version ? { responseEtag: version } : {}),
    ...(payload.version ? { version: payload.version } : {}),
    ...(parentNodeId ? { parentNodeId } : {}),
    nodes: included.map(({ node }) => node),
    nodeCount: included.length,
    requestedNodeFound: !parentNodeId || Boolean(document),
    ...(parentNodeId && !document ? { missingNodeIds: [parentNodeId] } : {}),
    truncated: allSummaries.length > included.length || allSummaries.some(({ truncated }) => truncated),
    ...(allSummaries.length > included.length ? {
      omittedNodeCount: allSummaries.length - included.length,
      omittedNodeIds,
      ...(allSummaries.length - included.length > omittedNodeIds.length ? { omittedNodeIdsTruncated: true } : {}),
    } : {}),
    hints: [
      'Expand a returned node by passing its ID as parentNodeId; this is caller-directed expansion, not API pagination.',
      'Figma may include ancestor or dependency nodes beyond the requested selection.',
      'Use render_images or list_image_fills separately for expiring asset URLs; this action does not fetch image bodies.',
    ],
  }
  return fitResult(result, OUTLINE_OUTPUT_BYTES, HARD_OUTPUT_BYTES, 'nodes')
}

export async function getNodeDesignContext(token: string, options: DesignContextOptions): Promise<JsonObject> {
  const parsed = parseFileInput(options.fileKey)
  const requestedIds = parseNodeIds(options.nodeIds, parsed.urlNodeIds, true)
  const depth = boundedDepth(options.depth)
  const versionId = boundedVersion(options.version)
  const { data, version } = await boundedFigmaRequest(token, `/v1/files/${encodeURIComponent(parsed.fileKey)}/nodes`, {
    ids: requestedIds.join(','),
    depth: String(depth),
    ...(versionId ? { version: versionId } : {}),
  })
  const payload = asObject(data) ?? {}
  const rawNodes = asObject(payload.nodes) ?? {}
  const requestedNodes: unknown[] = []
  const missingNodeIds: string[] = []
  const extraNodes: JsonObject[] = []
  let omittedExtraNodeCount = 0
  let truncated = false
  for (const id of requestedIds) {
    const entry = asObject(rawNodes[id])
    const document = entry?.document
    if (!document) {
      missingNodeIds.push(id)
      requestedNodes.push({ requestedId: id, status: Object.hasOwn(rawNodes, id) ? 'null_node' : 'missing_from_response' })
      continue
    }
    const shaped = contextNode(document, depth)
    if (shaped) {
      truncated ||= shaped.truncated
      requestedNodes.push({ requestedId: id, status: 'found', node: shaped.node })
    } else {
      missingNodeIds.push(id)
      requestedNodes.push({ requestedId: id, status: 'null_node' })
    }
  }
  for (const [id, entry] of Object.entries(rawNodes)) {
    if (requestedIds.includes(id)) continue
    const document = asObject(entry)?.document
    const summary = nodeSummary(document)
    if (summary) {
      if (extraNodes.length < 40) extraNodes.push({ ...summary.node, inclusionReason: 'Figma returned an ancestor or dependency outside the requested IDs.' })
      else omittedExtraNodeCount += 1
    }
  }
  const referenceMetadata = nodeReferenceMetadata(rawNodes, requestedNodes.flatMap(item => {
    const node = asObject(asObject(item)?.node)
    return node ? [node] : []
  }))
  const result: JsonObject = {
    fileKey: parsed.fileKey,
    requestedIds,
    ...(versionId ? { requestedVersion: versionId } : {}),
    ...(version ? { responseEtag: version } : {}),
    ...(payload.version ? { version: payload.version } : {}),
    depth,
    requestedNodes,
    ...(missingNodeIds.length ? { missingNodeIds } : {}),
    ...(extraNodes.length ? { additionalNodes: extraNodes } : {}),
    ...(omittedExtraNodeCount ? { omittedAdditionalNodeCount: omittedExtraNodeCount } : {}),
    ...referenceMetadata.metadata,
    truncated: truncated || referenceMetadata.truncated || omittedExtraNodeCount > 0 || extraNodes.some(node => Boolean(node.truncatedFields) || Boolean(node.childIdsTruncated)),
    hints: [
      'References such as styles, component IDs, variant properties, and bound-variable IDs are reported as returned; this action does not resolve libraries or variable values.',
      'For rendered assets use render_images or list_image_fills separately; no image URL is fetched here.',
      'This is REST design data, not Code Connect mapping or generated implementation code.',
    ],
  }
  return fitResult(result, CONTEXT_OUTPUT_BYTES, HARD_OUTPUT_BYTES, 'requestedNodes')
}

