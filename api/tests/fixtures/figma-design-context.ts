export function fixtureNode(overrides: Record<string, unknown> = {}) {
  return {
    id: '12:34',
    name: 'Primary Button',
    type: 'COMPONENT',
    absoluteBoundingBox: { x: 10, y: 20, width: 160, height: 48 },
    relativeTransform: [[1, 0, 10], [0, 1, 20]],
    constraints: { vertical: 'TOP', horizontal: 'LEFT' },
    layoutMode: 'HORIZONTAL',
    layoutWrap: 'NO_WRAP',
    primaryAxisSizingMode: 'AUTO',
    counterAxisSizingMode: 'FIXED',
    layoutSizingHorizontal: 'HUG',
    layoutSizingVertical: 'FIXED',
    primaryAxisAlignItems: 'CENTER',
    counterAxisAlignItems: 'CENTER',
    itemSpacing: 8,
    paddingLeft: 16,
    paddingRight: 16,
    gridRowCount: 1,
    gridColumnCount: 2,
    characters: 'Save changes',
    style: { fontFamily: 'Inter', fontSize: 14, fontWeight: 600, lineHeightPx: 20, letterSpacing: 0 },
    fills: [{ type: 'SOLID', color: { r: 0.1, g: 0.2, b: 0.8 }, boundVariables: { color: { id: 'VariableID:fill:1' } } }],
    strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }],
    effects: [{ type: 'DROP_SHADOW', radius: 4, visible: true }],
    componentId: 'comp-key-real',
    componentSetId: 'set-key-real',
    componentProperties: { Size: { value: 'Medium', type: 'VARIANT' }, Disabled: { value: false, type: 'BOOLEAN' } },
    componentPropertyReferences: { mainComponent: 'mainComponent' },
    variantProperties: { Size: 'Medium', State: 'Default' },
    styles: { fill: 'style-id-brand-fill', text: 'style-id-label' },
    boundVariables: { fills: [{ id: 'VariableID:fill:1', alias: 'Color/Brand' }] },
    explicitVariableModes: { 'VariableCollectionId:colors': 'mode-dark' },
    ...overrides,
  }
}

export function outlineResponse() {
  return {
    name: 'Design System',
    role: 'editor',
    lastModified: '2026-11-14T00:00:00Z',
    editorType: 'figma',
    thumbnailUrl: null,
    version: 'v42',
    document: {
      id: '0:0', name: 'Document', type: 'DOCUMENT', children: [
        { id: '1:0', name: 'Components', type: 'CANVAS', children: [
          fixtureNode({ children: [{ id: '12:35', name: 'Label', type: 'TEXT', characters: 'Save' }] }),
        ] },
        { id: '2:0', name: 'Assets', type: 'CANVAS', children: [{ id: '20:1', name: 'Icon', type: 'VECTOR' }] },
      ],
    },
  }
}

export function selectedNodesResponse(nodeIds: string[] = ['12:34']) {
  return {
    name: 'Design System',
    role: 'editor',
    lastModified: '2026-11-14T00:00:00Z',
    editorType: 'figma',
    thumbnailUrl: null,
    version: 'v42',
    nodes: Object.fromEntries(nodeIds.map(id => [id, {
      document: fixtureNode({ id }),
      components: { 'comp-key-real': { key: 'comp-key-real', name: 'Button/Primary' } },
      componentSets: { 'set-key-real': { key: 'set-key-real', name: 'Button' } },
      styles: {
        'style-id-brand-fill': { key: 'style-id-brand-fill', name: 'Color/Brand' },
        'style-id-label': { key: 'style-id-label', name: 'Typography/Label' },
      },
    }])),
  }
}
