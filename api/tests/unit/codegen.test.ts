import { describe, it, expect } from 'vitest'
import { generateIntegrationDeclarations, generateToolSummary } from '../../src/lib/mcp/codegen'
import { toolInputVisibilityKey } from '../../src/lib/mcp/input-visibility'
import type { SerializedIntegrationProperty, IntegrationMetadata } from '@weavz/core/integrations'
import type { McpServerTool } from '@weavz/core/db'

// ============================================================================
// Helpers
// ============================================================================

function makeProp(overrides: Partial<SerializedIntegrationProperty> & { type: string }): SerializedIntegrationProperty {
  return {
    displayName: 'Test',
    required: true,
    ...overrides,
  }
}

function makeTool(overrides: Partial<McpServerTool> = {}): McpServerTool {
  const integrationName = (overrides.integrationName as string) || 'slack'
  return {
    id: '00000000-0000-0000-0000-000000000001',
    mcpServerId: '00000000-0000-0000-0000-000000000002',
    integrationName,
    integrationAlias: integrationName,
    actionName: 'send_message',
    description: null,
    inputDefaults: null,
    connectionId: null,
    sourceWorkspaceIntegrationId: null,
    sortOrder: 0,
    createdAt: new Date(),
    ...overrides,
  } as McpServerTool
}

function makeMetadata(
  actions: Record<string, { displayName: string; description: string; props: Record<string, SerializedIntegrationProperty> }>,
  overrides: Partial<IntegrationMetadata> = {},
): IntegrationMetadata {
  return {
    name: 'slack',
    displayName: 'Slack',
    description: 'Slack integration',
    logoUrl: '',
    version: '1.0.0',
    categories: [],
    actions: Object.fromEntries(
      Object.entries(actions).map(([name, a]) => [name, { ...a, requireAuth: true }])
    ),
    triggers: {},
    ...overrides,
  } as IntegrationMetadata
}

// ============================================================================
// generateIntegrationDeclarations
// ============================================================================

describe('generateIntegrationDeclarations', () => {
  it('generates namespace with function declarations for each tool', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: 'Send a message to a channel',
        props: {
          channel: makeProp({ type: 'SHORT_TEXT', displayName: 'Channel' }),
          text: makeProp({ type: 'LONG_TEXT', displayName: 'Text' }),
        },
      },
    })
    const tools = [makeTool()]

    const result = generateIntegrationDeclarations('slack', metadata, tools)

    expect(result).toContain('declare namespace weavz')
    expect(result).toContain('namespace slack')
    expect(result).toContain('function send_message(input:')
    expect(result).toContain('channel: string')
    expect(result).toContain('text: string')
    expect(result).toContain('Promise<unknown>')
  })

  it('includes JSDoc with action description', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: 'Send a message to a channel',
        props: {},
      },
    })
    const tools = [makeTool()]

    const result = generateIntegrationDeclarations('slack', metadata, tools)
    expect(result).toContain('/** Send a message to a channel */')
  })

  it('omits properties with inputDefaults', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: '',
        props: {
          channel: makeProp({ type: 'SHORT_TEXT', displayName: 'Channel' }),
          text: makeProp({ type: 'LONG_TEXT', displayName: 'Text' }),
        },
      },
    })
    const tools = [makeTool({ inputDefaults: { channel: '#general' } })]

    const result = generateIntegrationDeclarations('slack', metadata, tools)

    expect(result).not.toContain('channel:')
    expect(result).toContain('text: string')
  })

  it('omits properties hidden by partial/default visibility metadata', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: '',
        props: {
          channel: makeProp({ type: 'SHORT_TEXT', displayName: 'Channel' }),
          text: makeProp({ type: 'LONG_TEXT', displayName: 'Text' }),
        },
      },
    })
    const tool = makeTool()
    const hiddenInputs = new Map([[toolInputVisibilityKey(tool), new Set(['channel'])]])

    const result = generateIntegrationDeclarations('slack', metadata, [tool], hiddenInputs)

    expect(result).not.toContain('channel:')
    expect(result).toContain('Preconfigured by Weavz; do not ask the user for or send these fields: channel.')
    expect(result).toContain('text: string')
  })

  it('marks optional properties', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: '',
        props: {
          channel: makeProp({ type: 'SHORT_TEXT', displayName: 'Channel', required: true }),
          thread_ts: makeProp({ type: 'SHORT_TEXT', displayName: 'Thread', required: false }),
        },
      },
    })
    const tools = [makeTool()]

    const result = generateIntegrationDeclarations('slack', metadata, tools)

    expect(result).toMatch(/channel: string/)
    expect(result).toMatch(/thread_ts\?: string/)
  })

  it('generates empty input type when all props are defaulted', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: '',
        props: {
          channel: makeProp({ type: 'SHORT_TEXT', displayName: 'Channel' }),
        },
      },
    })
    const tools = [makeTool({ inputDefaults: { channel: '#general' } })]

    const result = generateIntegrationDeclarations('slack', metadata, tools)
    expect(result).toContain('input: {}')
  })

  it('only includes tools belonging to the requested integration', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: '',
        props: {},
      },
    })
    const tools = [
      makeTool({ integrationName: 'slack', actionName: 'send_message' }),
      makeTool({ integrationName: 'gmail', actionName: 'send_email' }),
    ]

    const result = generateIntegrationDeclarations('slack', metadata, tools)
    expect(result).toContain('send_message')
    expect(result).not.toContain('send_email')
  })

  it('skips tools whose action is not in metadata', () => {
    const metadata = makeMetadata({})
    const tools = [makeTool({ actionName: 'nonexistent_action' })]

    const result = generateIntegrationDeclarations('slack', metadata, tools)
    expect(result).not.toContain('function nonexistent_action')
  })

  it('uses action outputSchema when available', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: '',
        props: {},
        outputSchema: {
          type: 'object',
          required: ['ok', 'ts'],
          properties: {
            ok: { type: 'boolean' },
            ts: { type: 'string' },
            channel: { type: 'string' },
          },
        },
      } as any,
    })
    const tools = [makeTool()]

    const result = generateIntegrationDeclarations('slack', metadata, tools)

    expect(result).toContain('Promise<{ "ok": boolean; "ts": string; "channel"?: string }>')
  })

  it('uses known Web Reader contracts for fetch_multiple', () => {
    const metadata = makeMetadata({
      fetch_multiple: {
        displayName: 'Fetch Multiple URLs',
        description: 'Fetch multiple URLs in parallel and return their content.',
        props: {
          urls: makeProp({ type: 'ARRAY', displayName: 'URLs', description: 'URLs to fetch, one URL string per item' }),
          format: makeProp({
            type: 'STATIC_DROPDOWN',
            displayName: 'Format',
            required: false,
            options: {
              options: [
                { label: 'Plain Text', value: 'text' },
                { label: 'Markdown', value: 'markdown' },
              ],
            },
          }),
        },
      },
    }, { name: 'web-reader', displayName: 'Web Reader' })
    const tools = [makeTool({ integrationName: 'web-reader', integrationAlias: 'web', actionName: 'fetch_multiple' })]

    const result = generateIntegrationDeclarations('web', metadata, tools)

    expect(result).toContain('urls: string[]')
    expect(result).toContain('emptyContent: boolean')
    expect(result).toContain('emptyCount: number')
    expect(result).toContain('Promise<{ results: Array<{ url: string; status: number; content: string | null; contentLength: number; emptyContent: boolean; error: string | null; warning?: string }>; count: number; emptyCount: number; warnings: string[]; format: "text" | "markdown" }>')
  })

  it('uses known DeepSeek return contract', () => {
    const metadata = makeMetadata({
      ask_deepseek: {
        displayName: 'Ask Deepseek',
        description: 'Ask Deepseek anything you want!',
        props: {
          prompt: makeProp({ type: 'LONG_TEXT', displayName: 'Question' }),
        },
      },
    }, { name: 'deepseek', displayName: 'DeepSeek' })
    const tools = [makeTool({ integrationName: 'deepseek', integrationAlias: 'deepseek', actionName: 'ask_deepseek' })]

    const result = generateIntegrationDeclarations('deepseek', metadata, tools)

    expect(result).toContain('function ask_deepseek')
    expect(result).toContain('Promise<string>')
  })

  it('uses known ask_json return contracts for AI integrations', () => {
    for (const integrationName of ['openai', 'deepseek', 'ai-toolkit']) {
      const metadata = makeMetadata({
        ask_json: {
          displayName: 'Ask JSON',
          description: 'Ask for structured JSON',
          props: {
            prompt: makeProp({ type: 'LONG_TEXT', displayName: 'Prompt' }),
            schema: makeProp({ type: 'JSON', displayName: 'Schema', required: false }),
          },
        },
      }, { name: integrationName, displayName: integrationName })
      const alias = integrationName === 'ai-toolkit' ? 'ai' : integrationName
      const tools = [makeTool({ integrationName, integrationAlias: alias, actionName: 'ask_json' })]

      const result = generateIntegrationDeclarations(alias, metadata, tools)

      expect(result).toContain('function ask_json')
      expect(result).toContain('json: Record<string, unknown> | unknown[] | string | number | boolean | null')
      expect(result).toContain('rawText: string')
      expect(result).toContain('producedBy: string')
      expect(result).toContain('schemaProvided: boolean')
    }
  })
})

// ============================================================================
// Property type → TS type mapping
// ============================================================================

describe('property type mapping via generateIntegrationDeclarations', () => {
  function declWithProp(prop: SerializedIntegrationProperty): string {
    const metadata = makeMetadata({
      test_action: { displayName: 'Test', description: '', props: { field: prop } },
    })
    return generateIntegrationDeclarations('test', metadata, [
      makeTool({ integrationName: 'test', actionName: 'test_action' }),
    ])
  }

  it('maps NUMBER to number', () => {
    expect(declWithProp(makeProp({ type: 'NUMBER' }))).toContain('field: number')
  })

  it('maps CHECKBOX to boolean', () => {
    expect(declWithProp(makeProp({ type: 'CHECKBOX' }))).toContain('field: boolean')
  })

  it('maps STATIC_DROPDOWN to union of literal values', () => {
    const result = declWithProp(makeProp({
      type: 'STATIC_DROPDOWN',
      options: { options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
    }))
    expect(result).toContain('"a" | "b"')
  })

  it('maps STATIC_DROPDOWN with no options to string', () => {
    const result = declWithProp(makeProp({ type: 'STATIC_DROPDOWN' }))
    expect(result).toContain('field: string')
  })

  it('maps DROPDOWN to string', () => {
    expect(declWithProp(makeProp({ type: 'DROPDOWN' }))).toContain('field: string')
  })

  it('maps MULTI_SELECT_DROPDOWN to string[]', () => {
    expect(declWithProp(makeProp({ type: 'MULTI_SELECT_DROPDOWN' }))).toContain('field: string[]')
  })

  it('maps OBJECT with nested props to inline object type', () => {
    const result = declWithProp(makeProp({
      type: 'OBJECT',
      properties: {
        name: makeProp({ type: 'SHORT_TEXT', displayName: 'Name' }),
        age: makeProp({ type: 'NUMBER', displayName: 'Age', required: false }),
      },
    }))
    expect(result).toContain('name: string')
    expect(result).toContain('age?: number')
  })

  it('maps OBJECT without nested props to Record<string, unknown>', () => {
    expect(declWithProp(makeProp({ type: 'OBJECT' }))).toContain('Record<string, unknown>')
  })

  it('maps ARRAY with nested props to Array<...>', () => {
    const result = declWithProp(makeProp({
      type: 'ARRAY',
      properties: {
        email: makeProp({ type: 'SHORT_TEXT', displayName: 'Email' }),
      },
    }))
    expect(result).toContain('Array<')
    expect(result).toContain('email: string')
  })

  it('maps ARRAY without nested props to unknown[]', () => {
    expect(declWithProp(makeProp({ type: 'ARRAY' }))).toContain('unknown[]')
  })

  it('maps JSON to Record<string, unknown>', () => {
    expect(declWithProp(makeProp({ type: 'JSON' }))).toContain('Record<string, unknown>')
  })

  it('uses the Agent Browser fill_form field array contract', () => {
    const metadata = makeMetadata({
      fill_form: {
        displayName: 'Fill Form',
        description: '',
        props: {
          fields: makeProp({ type: 'JSON', displayName: 'Fields' }),
        },
      },
    }, { name: 'agent-browser', displayName: 'Agent Browser' })
    const result = generateIntegrationDeclarations('browser', metadata, [
      makeTool({ integrationName: 'agent-browser', integrationAlias: 'browser', actionName: 'fill_form' }),
    ])

    expect(result).toContain('fields: Array<{ target: string; type?: "textbox" | "checkbox" | "radio" | "combobox" | string; value: unknown }>')
  })

  it('uses the Agent Browser Stealth fill_form field array contract', () => {
    const metadata = makeMetadata({
      fill_form: {
        displayName: 'Fill Form',
        description: '',
        props: {
          fields: makeProp({ type: 'JSON', displayName: 'Fields' }),
        },
      },
    }, { name: 'agent-browser-stealth', displayName: 'Agent Browser (Stealth)' })
    const result = generateIntegrationDeclarations('stealth_browser', metadata, [
      makeTool({ integrationName: 'agent-browser-stealth', integrationAlias: 'stealth_browser', actionName: 'fill_form' }),
    ])

    expect(result).toContain('fields: Array<{ target: string; type?: "textbox" | "checkbox" | "radio" | "combobox" | string; value: unknown }>')
  })

  it('uses the browser AI fill_form field array contract', () => {
    for (const browser of [
      { integrationName: 'agent-browser-ai', alias: 'browser_ai', displayName: 'Agent Browser AI' },
      { integrationName: 'agent-browser-stealth-ai', alias: 'stealth_browser_ai', displayName: 'Agent Browser (Stealth AI)' },
    ]) {
      const metadata = makeMetadata({
        fill_form: {
          displayName: 'Fill Form',
          description: '',
          props: {
            fields: makeProp({ type: 'JSON', displayName: 'Fields' }),
          },
        },
      }, { name: browser.integrationName, displayName: browser.displayName })
      const result = generateIntegrationDeclarations(browser.alias, metadata, [
        makeTool({ integrationName: browser.integrationName, integrationAlias: browser.alias, actionName: 'fill_form' }),
      ])

      expect(result).toContain('fields: Array<{ target: string; type?: "textbox" | "checkbox" | "radio" | "combobox" | string; value: unknown }>')
    }
  })

  it('maps DYNAMIC to Record<string, unknown>', () => {
    expect(declWithProp(makeProp({ type: 'DYNAMIC' }))).toContain('Record<string, unknown>')
  })

  it('maps FILE to a reusable file input union', () => {
    const result = declWithProp(makeProp({ type: 'FILE' }))
    expect(result).toContain('type WeavzFileInput = string | { base64: string')
    expect(result).toContain('field: WeavzFileInput')
  })

  it('maps nested FILE fields inside structured arrays', () => {
    const result = declWithProp(makeProp({
      type: 'ARRAY',
      properties: {
        file: makeProp({ type: 'FILE', displayName: 'File' }),
        filename: makeProp({ type: 'SHORT_TEXT', displayName: 'Filename', required: false }),
      },
    }))

    expect(result).toContain('type WeavzFileInput = string | { base64: string')
    expect(result).toContain('file: WeavzFileInput')
    expect(result).toContain('filename?: string')
  })

  it('maps DATE_TIME to string', () => {
    expect(declWithProp(makeProp({ type: 'DATE_TIME' }))).toContain('field: string')
  })

  it('maps SECRET_TEXT to string', () => {
    expect(declWithProp(makeProp({ type: 'SECRET_TEXT' }))).toContain('field: string')
  })

  it('maps unknown types to string', () => {
    expect(declWithProp(makeProp({ type: 'SOME_FUTURE_TYPE' }))).toContain('field: string')
  })
})

// ============================================================================
// JSDoc generation
// ============================================================================

describe('JSDoc generation via generateIntegrationDeclarations', () => {
  function declWithProp(prop: SerializedIntegrationProperty): string {
    const metadata = makeMetadata({
      test: { displayName: 'Test', description: '', props: { field: prop } },
    })
    return generateIntegrationDeclarations('test', metadata, [
      makeTool({ integrationName: 'test', actionName: 'test' }),
    ])
  }

  it('includes description in JSDoc', () => {
    const result = declWithProp(makeProp({
      type: 'SHORT_TEXT',
      description: 'The target channel',
    }))
    expect(result).toContain('The target channel')
  })

  it('includes $options hint for DROPDOWN', () => {
    const result = declWithProp(makeProp({
      type: 'DROPDOWN',
      displayName: 'Channel',
    }))
    expect(result).toContain('weavz.$options')
  })

  it('includes refresher dependencies', () => {
    const result = declWithProp(makeProp({
      type: 'DROPDOWN',
      displayName: 'Sheet',
      refreshers: ['spreadsheetId'],
    }))
    expect(result).toContain('Depends on: spreadsheetId')
  })

  it('includes default value', () => {
    const result = declWithProp(makeProp({
      type: 'NUMBER',
      displayName: 'Limit',
      defaultValue: 100,
    }))
    expect(result).toContain('@default 100')
  })
})

// ============================================================================
// generateToolSummary
// ============================================================================

describe('generateToolSummary', () => {
  it('groups tools by integration with displayName header', () => {
    const tools = [
      makeTool({ integrationName: 'slack', actionName: 'send_message' }),
      makeTool({ integrationName: 'slack', actionName: 'list_channels' }),
      makeTool({ integrationName: 'gmail', actionName: 'send_email' }),
    ]
    const metadataMap = new Map<string, IntegrationMetadata>([
      ['slack', makeMetadata({
        send_message: { displayName: 'Send Message', description: 'Send a Slack message', props: {} },
        list_channels: { displayName: 'List Channels', description: '', props: {} },
      })],
      ['gmail', {
        ...makeMetadata({
          send_email: { displayName: 'Send Email', description: 'Send an email', props: {} },
        }),
        name: 'gmail',
        displayName: 'Gmail',
      } as IntegrationMetadata],
    ])

    const result = generateToolSummary(tools, metadataMap)

    expect(result).toContain('## slack — Slack')
    expect(result).toContain('Alias: `slack` | Namespace: `weavz.slack` | App: Slack (`slack`)')
    expect(result).toContain('Description: Slack integration')
    expect(result).toContain('`send_message({})`')
    expect(result).toContain('`list_channels({})`')
    expect(result).toContain('## gmail — Gmail')
    expect(result).toContain('`send_email({})`')
    expect(result).toContain('Send a Slack message')
    expect(result).toContain('Send an email')
  })

  it('describes hidden partial/default inputs in tool summaries', () => {
    const tool = makeTool({ integrationName: 'slack', integrationAlias: 'slack', actionName: 'send_message' })
    const metadataMap = new Map<string, IntegrationMetadata>([
      ['slack', makeMetadata({
        send_message: {
          displayName: 'Send Message',
          description: 'Send a Slack message',
          props: {
            channel: makeProp({ type: 'SHORT_TEXT', displayName: 'Channel' }),
            text: makeProp({ type: 'LONG_TEXT', displayName: 'Text' }),
          },
        },
      })],
    ])
    const hiddenInputs = new Map([[toolInputVisibilityKey(tool), new Set(['channel'])]])

    const result = generateToolSummary([tool], metadataMap, hiddenInputs)

    expect(result).toContain('`send_message({ text: string })`')
    expect(result).toContain('Preconfigured by Weavz; do not ask the user for or send these fields: channel.')
    expect(result).not.toContain('channel: string')
  })

  it('uses integration name as header when metadata is missing', () => {
    const tools = [makeTool({ integrationName: 'unknown-integration', actionName: 'do_thing' })]
    const result = generateToolSummary(tools, new Map())

    expect(result).toContain('## unknown-integration')
    expect(result).toContain('`do_thing({})`')
  })

  it('handles empty tools list', () => {
    const result = generateToolSummary([], new Map())
    expect(result.trim()).toBe('')
  })

  it('groups tools by integrationAlias not integrationName', () => {
    const tools = [
      makeTool({ integrationName: 'slack', integrationAlias: 'slack_bot', actionName: 'send_message' }),
      makeTool({ integrationName: 'slack', integrationAlias: 'slack_user', actionName: 'list_channels' }),
    ]
    const metadataMap = new Map<string, IntegrationMetadata>([
      ['slack', makeMetadata({
        send_message: { displayName: 'Send Message', description: 'Send a message', props: {} },
        list_channels: { displayName: 'List Channels', description: '', props: {} },
      })],
    ])

    const result = generateToolSummary(tools, metadataMap)

    // Should show two separate sections
    expect(result).toContain('## slack_bot — Slack')
    expect(result).toContain('## slack_user — Slack')
    expect(result).toContain('Alias: `slack_bot` | Namespace: `weavz.slack_bot` | App: Slack (`slack`)')
    expect(result).toContain('Alias: `slack_user` | Namespace: `weavz.slack_user` | App: Slack (`slack`)')
  })

  it('does not show alias label when alias equals integrationName', () => {
    const tools = [makeTool({ integrationName: 'slack', actionName: 'send_message' })]
    const metadataMap = new Map<string, IntegrationMetadata>([
      ['slack', makeMetadata({
        send_message: { displayName: 'Send Message', description: '', props: {} },
      })],
    ])

    const result = generateToolSummary(tools, metadataMap)

    expect(result).toContain('## slack — Slack')
    expect(result).toContain('Alias: `slack` | Namespace: `weavz.slack` | App: Slack (`slack`)')
  })
})

// ============================================================================
// integrationAlias-specific tests
// ============================================================================

describe('generateIntegrationDeclarations with aliases', () => {
  it('uses alias as namespace name', () => {
    const metadata = makeMetadata({
      send_message: {
        displayName: 'Send Message',
        description: 'Send a message',
        props: { text: makeProp({ type: 'SHORT_TEXT', displayName: 'Text' }) },
      },
    })
    const tools = [makeTool({ integrationName: 'slack', integrationAlias: 'slack_bot', actionName: 'send_message' })]

    const result = generateIntegrationDeclarations('slack_bot', metadata, tools)

    expect(result).toContain('namespace slack_bot')
    expect(result).not.toContain('namespace slack {')
    expect(result).toContain('function send_message')
  })

  it('filters tools by integrationAlias not integrationName', () => {
    const metadata = makeMetadata({
      send_message: { displayName: 'Send Message', description: '', props: {} },
      list_channels: { displayName: 'List Channels', description: '', props: {} },
    })
    const tools = [
      makeTool({ integrationName: 'slack', integrationAlias: 'slack_bot', actionName: 'send_message' }),
      makeTool({ integrationName: 'slack', integrationAlias: 'slack_user', actionName: 'list_channels' }),
    ]

    const botResult = generateIntegrationDeclarations('slack_bot', metadata, tools)
    const userResult = generateIntegrationDeclarations('slack_user', metadata, tools)

    expect(botResult).toContain('send_message')
    expect(botResult).not.toContain('list_channels')
    expect(userResult).toContain('list_channels')
    expect(userResult).not.toContain('send_message')
  })

  it('includes alias info in comment when alias differs from integrationName', () => {
    const metadata = makeMetadata({
      send_message: { displayName: 'Send Message', description: '', props: {} },
    })
    const tools = [makeTool({ integrationName: 'slack', integrationAlias: 'slack_bot', actionName: 'send_message' })]

    const result = generateIntegrationDeclarations('slack_bot', metadata, tools)
    expect(result).toContain('// TypeScript declarations for alias slack_bot')
    expect(result).toContain('// App: Slack (slack)')
  })
})
