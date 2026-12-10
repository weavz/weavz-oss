import { createPiece, PieceAuth, createAction, Property, createTrigger } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// ============================================================================
// Agent Scratchpad — Persistent named pages for organizing thoughts & notes
// ============================================================================

function getStorage(context: any) {
  const storage = (context as any).__storage
  if (!storage) throw new Error('Storage provider not available')
  return storage
}

const readPageAction = createAction({
  name: 'read_page',
  displayName: 'Read Page',
  description: 'Read a named page from the scratchpad.',
  requireAuth: false,
  props: {
    pageName: Property.ShortText({
      displayName: 'Page Name',
      description: 'Name of the page to read',
      required: true,
    }),
  },
  async run(context) {
    const storage = getStorage(context)
    const pageName = context.propsValue.pageName as string
    const data = await storage.read('scratchpad/' + pageName)
    if (data === null) return { pageName, content: null, exists: false }
    return { pageName, content: data, exists: true }
  },
})

const writePageAction = createAction({
  name: 'write_page',
  displayName: 'Write Page',
  description: 'Write content to a named page in the scratchpad. Overwrites existing content.',
  requireAuth: false,
  props: {
    pageName: Property.ShortText({
      displayName: 'Page Name',
      description: 'Name of the page to write',
      required: true,
    }),
    content: Property.LongText({
      displayName: 'Content',
      description: 'Content to write to the page',
      required: true,
    }),
  },
  async run(context) {
    const storage = getStorage(context)
    const pageName = context.propsValue.pageName as string
    const content = context.propsValue.content as string
    await storage.write('scratchpad/' + pageName, content, 'text/plain')
    return { success: true, pageName }
  },
})

const appendPageAction = createAction({
  name: 'append_page',
  displayName: 'Append to Page',
  description: 'Append text to an existing page. Creates the page if it does not exist.',
  requireAuth: false,
  props: {
    pageName: Property.ShortText({
      displayName: 'Page Name',
      description: 'Name of the page to append to',
      required: true,
    }),
    content: Property.LongText({
      displayName: 'Content',
      description: 'Content to append to the page',
      required: true,
    }),
  },
  async run(context) {
    const storage = getStorage(context)
    const pageName = context.propsValue.pageName as string
    const newContent = context.propsValue.content as string

    const existing = await storage.read('scratchpad/' + pageName)
    const combined = existing ? existing + '\n' + newContent : newContent
    await storage.write('scratchpad/' + pageName, combined, 'text/plain')
    return { success: true, pageName, totalLength: combined.length }
  },
})

const listPagesAction = createAction({
  name: 'list_pages',
  displayName: 'List Pages',
  description: 'List all pages in the scratchpad.',
  requireAuth: false,
  props: {
  },
  async run(context) {
    const storage = getStorage(context)

    const files = await storage.list('scratchpad/')
    const pages = files.map((f: any) => {
      const name = typeof f === 'string' ? f : f.key || f.name || f.path || ''
      return name.replace(/^scratchpad\//, '')
    }).filter((n: string) => n.length > 0)
    return { pages, count: pages.length }
  },
})

const searchPagesAction = createAction({
  name: 'search_pages',
  displayName: 'Search Pages',
  description: 'Search page contents for a keyword or phrase.',
  requireAuth: false,
  props: {
    query: Property.ShortText({
      displayName: 'Query',
      description: 'Text to search for across all pages',
      required: true,
    }),
  },
  async run(context) {
    const storage = getStorage(context)
    const query = (context.propsValue.query as string).toLowerCase()

    const files = await storage.list('scratchpad/')
    const matches: Array<{ pageName: string; snippet: string }> = []

    for (const f of files) {
      const name = typeof f === 'string' ? f : f.key || f.name || f.path || ''
      const pageName = name.replace(/^scratchpad\//, '')
      if (!pageName) continue

      const content = await storage.read('scratchpad/' + pageName)
      if (content && content.toLowerCase().includes(query)) {
        const idx = content.toLowerCase().indexOf(query)
        const start = Math.max(0, idx - 50)
        const end = Math.min(content.length, idx + query.length + 50)
        matches.push({ pageName, snippet: content.substring(start, end) })
      }
    }

    return { matches, count: matches.length, query }
  },
})

const deletePageAction = createAction({
  name: 'delete_page',
  displayName: 'Delete Page',
  description: 'Delete a page from the scratchpad.',
  requireAuth: false,
  props: {
    pageName: Property.ShortText({
      displayName: 'Page Name',
      description: 'Name of the page to delete',
      required: true,
    }),
  },
  async run(context) {
    const storage = getStorage(context)
    const pageName = context.propsValue.pageName as string

    await storage.delete('scratchpad/' + pageName)
    return { success: true, pageName }
  },
})

const clearAllAction = createAction({
  name: 'clear_all',
  displayName: 'Clear All Pages',
  description: 'Delete all pages from the scratchpad.',
  requireAuth: false,
  props: {
  },
  async run(context) {
    const storage = getStorage(context)

    const files = await storage.list('scratchpad/')
    let deleted = 0

    for (const f of files) {
      const name = typeof f === 'string' ? f : f.key || f.name || f.path || ''
      if (name) {
        await storage.delete(name)
        deleted++
      }
    }

    return { success: true, deleted }
  },
})

const pageUpdatedTrigger = createTrigger({
  name: 'page_updated',
  displayName: 'Page Updated',
  description: 'Triggers when a scratchpad page is created or modified.',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
  },
  sampleData: {
    pageName: 'meeting-notes',
    event: 'updated',
  },
  async onEnable(context) {
    const storage = (context as any).__storage
    if (!storage) return
    const files = await storage.list('scratchpad/')
    const snapshot: Record<string, string> = {}
    for (const f of files) {
      const name = typeof f === 'string' ? f : f.key || f.name || f.path || ''
      if (name) {
        const pageName = name.replace(/^scratchpad\//, '')
        const content = await storage.read('scratchpad/' + pageName)
        snapshot[pageName] = content || ''
      }
    }
    await context.store.put('_last_snapshot', snapshot)
  },
  async onDisable(context) {
    await context.store.delete('_last_snapshot')
  },
  async run(context) {
    const storage = (context as any).__storage
    if (!storage) return []
    const lastSnapshot = ((await context.store.get('_last_snapshot')) as Record<string, string>) || {}

    const files = await storage.list('scratchpad/')
    const currentSnapshot: Record<string, string> = {}
    const changes: Array<{ pageName: string; event: 'created' | 'updated' }> = []

    for (const f of files) {
      const name = typeof f === 'string' ? f : f.key || f.name || f.path || ''
      if (!name) continue
      const pageName = name.replace(/^scratchpad\//, '')
      if (!pageName) continue
      const content = await storage.read('scratchpad/' + pageName)
      currentSnapshot[pageName] = content || ''

      if (!(pageName in lastSnapshot)) {
        changes.push({ pageName, event: 'created' })
      } else if (lastSnapshot[pageName] !== currentSnapshot[pageName]) {
        changes.push({ pageName, event: 'updated' })
      }
    }

    await context.store.put('_last_snapshot', currentSnapshot)
    return changes
  },
})

export const agentScratchpad = createPiece({
  displayName: 'Agent Scratchpad',
  description: 'Persistent scratchpad for organizing thoughts, notes, and working memory across executions. Read, write, append, search, and manage named pages. Persistence scope is configured on the workspace integration.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/store.svg',
  authors: [],
  categories: [PieceCategory.CORE],
  auth: PieceAuth.None(),
  actions: [
    readPageAction,
    writePageAction,
    appendPageAction,
    listPagesAction,
    searchPagesAction,
    deletePageAction,
    clearAllAction,
  ],
  triggers: [pageUpdatedTrigger],
})
