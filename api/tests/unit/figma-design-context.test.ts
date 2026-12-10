import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { clearIntegrationCache, getIntegrationAction, registerEmbeddedIntegrations } from '@weavz/core/integrations'
import { figma } from '../../../packages/core/src/integrations/figma'
import { fixtureNode, outlineResponse, selectedNodesResponse } from '../fixtures/figma-design-context'

const originalFetch = globalThis.fetch
const token = 'synthetic-figma-token'

function jsonResponse(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  })
}

async function runAction(name: string, propsValue: Record<string, unknown>) {
  const action = await getIntegrationAction('figma', name)
  if (!action) throw new Error(`Missing Figma action: ${name}`)
  return action.run({ auth: { access_token: token }, propsValue } as never)
}

describe('Figma bounded design context actions', () => {
  beforeAll(() => registerEmbeddedIntegrations({ figma }))

  afterEach(() => {
    clearIntegrationCache()
    vi.restoreAllMocks()
    vi.useRealTimers()
    globalThis.fetch = originalFetch
    registerEmbeddedIntegrations({ figma })
  })

  it('maps a file at depth 2 and expands only the caller-selected node at positive depth', async () => {
    const requests: Array<{ url: URL; init?: RequestInit }> = []
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      requests.push({ url, init })
      return jsonResponse(url.pathname.endsWith('/nodes')
        ? { version: 'v42', nodes: { '1:0': { document: { id: '1:0', name: 'Components', type: 'CANVAS', children: [fixtureNode()] } } } }
        : outlineResponse(), { headers: { etag: 'synthetic-etag' } })
    }) as typeof fetch

    const outline = await runAction('get_file_outline', { fileKey: 'file_key-1' }) as Record<string, unknown>
    expect(outline.nodes).toEqual(expect.arrayContaining([expect.objectContaining({ id: '12:34', name: 'Primary Button', type: 'COMPONENT' })]))
    expect(outline.hints).toEqual(expect.arrayContaining([expect.stringContaining('not API pagination')]))
    await runAction('get_file_outline', { fileKey: 'file_key-1', parentNodeId: '1:0', depth: 2, version: 'v41' })

    expect(requests[0].url.pathname).toBe('/v1/files/file_key-1')
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({ depth: '2' })
    expect(requests[1].url.pathname).toBe('/v1/files/file_key-1/nodes')
    expect(Object.fromEntries(requests[1].url.searchParams)).toEqual({ depth: '2', version: 'v41', ids: '1:0' })
    expect(new Headers(requests[0].init?.headers).get('authorization')).toBe(`Bearer ${token}`)
    expect(requests.every(({ init }) => init?.redirect === 'manual')).toBe(true)
    expect((outline.responseEtag)).toBe('synthetic-etag')
  })

  it('accepts a safe Figma URL and carries the selected node, version and bounded depth', async () => {
    let requestUrl: URL | undefined
    globalThis.fetch = vi.fn(async input => {
      requestUrl = new URL(String(input))
      return jsonResponse(selectedNodesResponse())
    }) as typeof fetch

    const context = await runAction('get_node_design_context', {
      fileKey: 'https://www.figma.com/design/file_key-1/Buttons?node-id=12-34',
      version: 'v42',
      depth: 2,
    }) as Record<string, unknown>

    expect(requestUrl?.pathname).toBe('/v1/files/file_key-1/nodes')
    expect(requestUrl?.searchParams.get('ids')).toBe('12:34')
    expect(requestUrl?.searchParams.get('depth')).toBe('2')
    expect(requestUrl?.searchParams.get('version')).toBe('v42')
    expect(context.requestedIds).toEqual(['12:34'])
    expect(context.requestedVersion).toBe('v42')
  })

  it('returns layout, typography, paint, component, style, and variable references without inventing resolutions', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse(selectedNodesResponse())) as typeof fetch
    const result = await runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: '12:34' }) as Record<string, unknown>
    const selected = (result.requestedNodes as Array<{ node: Record<string, unknown> }>)[0].node

    expect(selected).toMatchObject({
      id: '12:34',
      layoutMode: 'HORIZONTAL',
      primaryAxisSizingMode: 'AUTO',
      layoutSizingHorizontal: 'HUG',
      gridColumnCount: 2,
      characters: 'Save changes',
      componentId: 'comp-key-real',
      componentSetId: 'set-key-real',
      variantProperties: { Size: 'Medium', State: 'Default' },
      styles: { fill: 'style-id-brand-fill', text: 'style-id-label' },
      boundVariables: { fills: [{ id: 'VariableID:fill:1', alias: 'Color/Brand' }] },
      explicitVariableModes: { 'VariableCollectionId:colors': 'mode-dark' },
    })
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining('does not resolve libraries or variable values')]))
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining('not Code Connect')]))
    expect(result.components).toEqual({ 'comp-key-real': { key: 'comp-key-real', name: 'Button/Primary' } })
    expect(result.componentSets).toEqual({ 'set-key-real': { key: 'set-key-real', name: 'Button' } })
    expect(result.styles).toEqual({
      'style-id-brand-fill': { key: 'style-id-brand-fill', name: 'Color/Brand' },
      'style-id-label': { key: 'style-id-label', name: 'Typography/Label' },
    })
    expect(JSON.stringify(result)).not.toContain('importPath')
  })

  it('accepts bounded REST string node IDs and preserves instance-path separators', async () => {
    let requestUrl: URL | undefined
    globalThis.fetch = vi.fn(async input => {
      requestUrl = new URL(String(input))
      return jsonResponse({ nodes: { 'Iabc:12;34:56': { document: fixtureNode({ id: 'Iabc:12;34:56' }) } } })
    }) as typeof fetch

    const result = await runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: 'Iabc:12;34:56' }) as Record<string, unknown>
    expect(requestUrl?.searchParams.get('ids')).toBe('Iabc:12;34:56')
    expect(result.requestedIds).toEqual(['Iabc:12;34:56'])
  })

  it('reports null nodes, missing IDs, and Figma dependency or ancestor extras explicitly', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({
      nodes: {
        '12:34': { document: fixtureNode() },
        '12:35': null,
        '99:99': { document: { id: '99:99', name: 'Returned dependency', type: 'COMPONENT' } },
      },
    })) as typeof fetch

    const result = await runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: '12:34,12:35,12:36' }) as Record<string, unknown>
    expect(result.missingNodeIds).toEqual(['12:35', '12:36'])
    expect(result.requestedNodes).toEqual(expect.arrayContaining([
      { requestedId: '12:35', status: 'null_node' },
      { requestedId: '12:36', status: 'missing_from_response' },
    ]))
    expect(result.additionalNodes).toEqual([expect.objectContaining({ id: '99:99', inclusionReason: expect.stringContaining('ancestor or dependency') })])
  })

  it('rejects unsafe URLs, malformed selections, duplicate IDs, and runtime limit violations before fetch', async () => {
    const fetch = vi.fn()
    globalThis.fetch = fetch as typeof globalThis.fetch
    for (const fileKey of [
      'http://figma.com/design/file-1/Name',
      'https://evil.example/design/file-1/Name',
      'https://user@figma.com/design/file-1/Name',
      'https://figma.com:444/design/file-1/Name',
    ]) {
      await expect(runAction('get_file_outline', { fileKey })).rejects.toThrow()
    }
    await expect(runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: 'bad id' })).rejects.toThrow('URL-safe identifier')
    await expect(runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: '1:2,1:2' })).rejects.toThrow('unique')
    await expect(runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: Array.from({ length: 11 }, (_, i) => `${i + 1}:1`).join(',') })).rejects.toThrow('at most 10')
    await expect(runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: '1:2', depth: 0 })).rejects.toThrow('Depth must')
    await expect(runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: '1:2', depth: 3 })).rejects.toThrow('Depth must')
    await expect(runAction('get_file_outline', { fileKey: 'file-1', maxNodes: 201 })).rejects.toThrow('maxNodes')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('caps outline nodes and output bytes and reports omitted IDs without a fake cursor', async () => {
    const children = Array.from({ length: 200 }, (_, index) => ({
      id: `${index + 1}:1`,
      name: `Node ${index} ${'x'.repeat(2_000)}`,
      type: 'FRAME',
    }))
    globalThis.fetch = vi.fn(async () => jsonResponse({ document: { id: '0:0', name: 'Doc', type: 'DOCUMENT', children } })) as typeof fetch

    const result = await runAction('get_file_outline', { fileKey: 'file-1', maxNodes: 200 }) as Record<string, unknown>
    expect(new TextEncoder().encode(JSON.stringify(result)).byteLength).toBeLessThanOrEqual(24 * 1024)
    expect(result.truncated).toBe(true)
    expect(Number(result.omittedNodeCount)).toBeGreaterThan(0)
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining('not API pagination')]))
  })

  it('bounds large nested fields and selected-node output with explicit truncation markers', async () => {
    const noisy = fixtureNode({
      characters: 'x'.repeat(25_000),
      fills: Array.from({ length: 20 }, (_, index) => ({ type: 'SOLID', metadata: 'y'.repeat(1_000), index })),
      children: Array.from({ length: 200 }, (_, index) => ({ id: `20:${index}`, name: `Child ${index}`, type: 'FRAME' })),
    })
    globalThis.fetch = vi.fn(async () => jsonResponse({
      nodes: Object.fromEntries(Array.from({ length: 10 }, (_, index) => [
        `${index + 1}:1`,
        { document: { ...noisy, id: `${index + 1}:1` } },
      ])),
    })) as typeof fetch

    const ids = Array.from({ length: 10 }, (_, index) => `${index + 1}:1`).join(',')
    const result = await runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: ids, depth: 2 }) as Record<string, unknown>
    const size = new TextEncoder().encode(JSON.stringify(result)).byteLength
    expect(size).toBeLessThanOrEqual(48 * 1024)
    expect(result.truncated).toBe(true)
    expect(result.hints).toEqual(expect.arrayContaining([expect.stringContaining('byte limit')]))
  })

  it('enforces the default output byte cap after ancillary component metadata and hints', async () => {
    const nodes = Object.fromEntries(Array.from({ length: 4 }, (_, index) => {
      const id = `${index + 1}:1`
      const componentId = `component-${index}`
      return [id, {
        document: fixtureNode({ id, componentId, componentSetId: undefined, styles: {} }),
        components: {
          [componentId]: {
            key: componentId,
            description: 'component description '.repeat(100),
            documentationLinks: Array.from({ length: 12 }, (_, linkIndex) => ({
              uri: `https://example.test/${linkIndex}/${'x'.repeat(1_000)}`,
            })),
          },
        },
      }]
    }))
    globalThis.fetch = vi.fn(async () => jsonResponse({ nodes })) as typeof fetch

    const ids = Object.keys(nodes).join(',')
    const result = await runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: ids }) as Record<string, unknown>
    expect(new TextEncoder().encode(JSON.stringify(result)).byteLength).toBeLessThanOrEqual(48 * 1024)
    expect((result.requestedNodes as unknown[])).toHaveLength(4)
    expect(result.referenceMetadataOmitted).toBe(true)
    expect(result.truncated).toBe(true)
  })

  it('propagates nested child truncation and clipped unresolved-reference lists', async () => {
    const child = fixtureNode({
      id: '12:35',
      type: 'TEXT',
      characters: 'x'.repeat(3_000),
      componentId: undefined,
      componentSetId: undefined,
      styles: {},
    })
    const tree = fixtureNode({ children: [child], componentId: undefined, componentSetId: undefined, styles: {} })
    const unresolvedStyles = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`FILL_${index}`, `missing-style-${index}`]))
    globalThis.fetch = vi.fn(async () => jsonResponse({ nodes: {
      '12:34': { document: { ...tree, styles: unresolvedStyles } },
      '12:36': { document: { ...fixtureNode({ id: '12:36', componentId: undefined, componentSetId: undefined }), styles: Object.fromEntries(Object.keys(unresolvedStyles).map(key => [key, `missing-style-${key}-second`])) } },
    } })) as typeof fetch

    const result = await runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: '12:34,12:36', depth: 2 }) as Record<string, unknown>
    const selected = (result.requestedNodes as Array<{ node: Record<string, unknown> }>)[0].node
    const nested = (selected.children as Array<Record<string, unknown>>)[0]
    expect(nested.truncatedFields).toContain('characters')
    expect(selected.truncatedFields).toContain('children')
    expect(result.truncated).toBe(true)
    expect(result.unresolvedReferenceIdsTruncated).toBe(true)
    expect((result.unresolvedReferenceIds as string[]).length).toBe(40)
  })

  it('cancels a streamed upstream body after the 2 MiB ceiling', async () => {
    let cancelled = false
    globalThis.fetch = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(2 * 1024 * 1024 + 1))
      },
      cancel() { cancelled = true },
    }), { headers: { 'Content-Type': 'application/json' } })) as typeof fetch

    await expect(runAction('get_file_outline', { fileKey: 'file-1' })).rejects.toThrow('2 MiB read limit')
    expect(cancelled).toBe(true)
  })

  it('applies one 15 second timeout across fetch and response streaming', async () => {
    vi.useFakeTimers()
    let cancelled = false
    globalThis.fetch = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      pull() { return new Promise<void>(() => undefined) },
      cancel() { cancelled = true },
    }))) as typeof fetch

    const pending = runAction('get_file_outline', { fileKey: 'file-1' })
    const assertion = expect(pending).rejects.toThrow('timed out after 15 seconds')
    await vi.advanceTimersByTimeAsync(15_001)
    await assertion
    expect(cancelled).toBe(true)
  })

  it.each([
    [403, {}, 'file_content:read permission'],
    [404, {}, 'Check the file key'],
    [429, { 'retry-after': '17' }, 'Retry-After: 17 seconds'],
  ])('returns bounded actionable guidance for HTTP %s without exposing the provider body', async (status, headers, message) => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ secret: 'sensitive-upstream-detail' }, { status, headers })) as typeof fetch
    await expect(runAction('get_file_outline', { fileKey: 'file-1' })).rejects.toThrow(message === 'retry after 17 seconds' ? 'Retry-After: 17' : message as string)
    await expect(runAction('get_file_outline', { fileKey: 'file-1' })).rejects.not.toThrow('sensitive-upstream-detail')
  })

  it('sanitizes untrusted network error messages and invalid Retry-After values', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ private: 'never surfaced' }, {
      status: 429,
      headers: { 'retry-after': 'secret-token '.repeat(100) },
    })) as typeof fetch
    await expect(runAction('get_file_outline', { fileKey: 'file-1' })).rejects.toThrow('Figma rate limit reached.')

    globalThis.fetch = vi.fn(async () => { throw new Error(`private ${'x'.repeat(500)}`) }) as typeof fetch
    await expect(runAction('get_file_outline', { fileKey: 'file-1' })).rejects.toThrow('network error')
    await expect(runAction('get_file_outline', { fileKey: 'file-1' })).rejects.not.toThrow('private')
  })

  it('does not fetch render or image-fill assets as part of design context', async () => {
    const requests: URL[] = []
    globalThis.fetch = vi.fn(async input => {
      const url = new URL(String(input))
      requests.push(url)
      return jsonResponse(selectedNodesResponse())
    }) as typeof fetch

    await runAction('get_node_design_context', { fileKey: 'file-1', nodeIds: '12:34' })
    expect(requests).toHaveLength(1)
    expect(requests[0].pathname).toBe('/v1/files/file-1/nodes')
    expect(requests[0].host).toBe('api.figma.com')
  })
})
