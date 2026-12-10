import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

// ============================================================================
// Sequential Thinking — Structured thinking chains for AI agents
// ============================================================================

interface ThoughtNode {
  id: number
  content: string
  type: 'thought' | 'revision' | 'branch'
  branchFrom?: number
  revisesId?: number
  timestamp: string
}

interface ThinkingChain {
  id: string
  thoughts: ThoughtNode[]
  branches: Record<string, ThoughtNode[]>
  createdAt: string
  updatedAt: string
}

function getKvStore(context: any) {
  const kvStore = (context as any).__kvStore
  if (!kvStore) throw new Error('State KV not available')
  return kvStore
}

function chainKey(chainId: string): string {
  return '__thinking_chain_' + chainId
}

async function getChain(kvStore: any, chainId: string): Promise<ThinkingChain | null> {
  const data = await kvStore.get(chainKey(chainId))
  return data || null
}

function createNewChain(chainId: string): ThinkingChain {
  const now = new Date().toISOString()
  return {
    id: chainId,
    thoughts: [],
    branches: {},
    createdAt: now,
    updatedAt: now,
  }
}

function getNextId(chain: ThinkingChain): number {
  let maxId = 0
  for (const t of chain.thoughts) {
    if (t.id > maxId) maxId = t.id
  }
  for (const branchThoughts of Object.values(chain.branches)) {
    for (const t of branchThoughts) {
      if (t.id > maxId) maxId = t.id
    }
  }
  return maxId + 1
}

const addThoughtAction = createAction({
  name: 'add_thought',
  displayName: 'Add Thought',
  description: 'Add a new thought to a thinking chain.',
  requireAuth: false,
  props: {
    chainId: Property.ShortText({
      displayName: 'Chain ID',
      description: 'Identifier for the thinking chain',
      required: true,
      defaultValue: 'default',
    }),
    content: Property.LongText({
      displayName: 'Content',
      description: 'The thought content',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const chainId = (context.propsValue.chainId as string) || 'default'
    const content = context.propsValue.content as string

    let chain = await getChain(kvStore, chainId)
    if (!chain) chain = createNewChain(chainId)

    const thought: ThoughtNode = {
      id: getNextId(chain),
      content,
      type: 'thought',
      timestamp: new Date().toISOString(),
    }

    chain.thoughts.push(thought)
    chain.updatedAt = new Date().toISOString()
    await kvStore.put(chainKey(chainId), chain)

    return { success: true, chainId, thought }
  },
})

const branchThoughtAction = createAction({
  name: 'branch_thought',
  displayName: 'Branch Thought',
  description: 'Create a new branch from an existing thought to explore alternative reasoning.',
  requireAuth: false,
  props: {
    chainId: Property.ShortText({
      displayName: 'Chain ID',
      description: 'Identifier for the thinking chain',
      required: true,
    }),
    thoughtId: Property.Number({
      displayName: 'Thought ID',
      description: 'ID of the thought to branch from',
      required: true,
    }),
    branchName: Property.ShortText({
      displayName: 'Branch Name',
      description: 'Name for this branch of thinking',
      required: true,
    }),
    content: Property.LongText({
      displayName: 'Content',
      description: 'The first thought in this branch',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const chainId = context.propsValue.chainId as string
    const thoughtId = context.propsValue.thoughtId as number
    const branchName = context.propsValue.branchName as string
    const content = context.propsValue.content as string

    const chain = await getChain(kvStore, chainId)
    if (!chain) return { success: false, error: 'Chain not found' }

    if (!chain.branches[branchName]) {
      chain.branches[branchName] = []
    }

    const thought: ThoughtNode = {
      id: getNextId(chain),
      content,
      type: 'branch',
      branchFrom: thoughtId,
      timestamp: new Date().toISOString(),
    }

    chain.branches[branchName].push(thought)
    chain.updatedAt = new Date().toISOString()
    await kvStore.put(chainKey(chainId), chain)

    return { success: true, chainId, branchName, thought }
  },
})

const reviseThoughtAction = createAction({
  name: 'revise_thought',
  displayName: 'Revise Thought',
  description: 'Add a revision to an existing thought, preserving the original.',
  requireAuth: false,
  props: {
    chainId: Property.ShortText({
      displayName: 'Chain ID',
      description: 'Identifier for the thinking chain',
      required: true,
    }),
    thoughtId: Property.Number({
      displayName: 'Thought ID',
      description: 'ID of the thought to revise',
      required: true,
    }),
    content: Property.LongText({
      displayName: 'Content',
      description: 'The revised thought content',
      required: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const chainId = context.propsValue.chainId as string
    const thoughtId = context.propsValue.thoughtId as number
    const content = context.propsValue.content as string

    const chain = await getChain(kvStore, chainId)
    if (!chain) return { success: false, error: 'Chain not found' }

    const revision: ThoughtNode = {
      id: getNextId(chain),
      content,
      type: 'revision',
      revisesId: thoughtId,
      timestamp: new Date().toISOString(),
    }

    chain.thoughts.push(revision)
    chain.updatedAt = new Date().toISOString()
    await kvStore.put(chainKey(chainId), chain)

    return { success: true, chainId, revision }
  },
})

const getChainAction = createAction({
  name: 'get_chain',
  displayName: 'Get Chain',
  description: 'Get the full thinking chain with all thoughts and branches.',
  requireAuth: false,
  props: {
    chainId: Property.ShortText({
      displayName: 'Chain ID',
      description: 'Identifier for the thinking chain',
      required: true,
      defaultValue: 'default',
    }),
    includeBranches: Property.Checkbox({
      displayName: 'Include Branches',
      description: 'Include branch thoughts in the response',
      required: false,
      defaultValue: true,
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const chainId = (context.propsValue.chainId as string) || 'default'
    const includeBranches = context.propsValue.includeBranches !== false

    const chain = await getChain(kvStore, chainId)
    if (!chain) return { chain: null, exists: false }

    if (!includeBranches) {
      return {
        chain: {
          id: chain.id,
          thoughts: chain.thoughts,
          createdAt: chain.createdAt,
          updatedAt: chain.updatedAt,
        },
        exists: true,
        thoughtCount: chain.thoughts.length,
      }
    }

    return {
      chain,
      exists: true,
      thoughtCount: chain.thoughts.length,
      branchCount: Object.keys(chain.branches).length,
    }
  },
})

const summarizeChainAction = createAction({
  name: 'summarize_chain',
  displayName: 'Summarize Chain',
  description: 'Get a summary of the thinking chain with key statistics.',
  requireAuth: false,
  props: {
    chainId: Property.ShortText({
      displayName: 'Chain ID',
      description: 'Identifier for the thinking chain',
      required: true,
      defaultValue: 'default',
    }),
  },
  async run(context) {
    const kvStore = getKvStore(context)
    const chainId = (context.propsValue.chainId as string) || 'default'

    const chain = await getChain(kvStore, chainId)
    if (!chain) return { exists: false, summary: null }

    const mainThoughts = chain.thoughts.filter((t) => t.type === 'thought')
    const revisions = chain.thoughts.filter((t) => t.type === 'revision')
    const branchNames = Object.keys(chain.branches)
    let totalBranchThoughts = 0
    for (const name of branchNames) {
      totalBranchThoughts += chain.branches[name].length
    }

    const latestThought = chain.thoughts.length > 0
      ? chain.thoughts[chain.thoughts.length - 1]
      : null

    return {
      exists: true,
      summary: {
        chainId: chain.id,
        totalThoughts: chain.thoughts.length,
        mainThoughts: mainThoughts.length,
        revisions: revisions.length,
        branches: branchNames.length,
        branchNames,
        totalBranchThoughts,
        latestThought: latestThought
          ? { id: latestThought.id, content: latestThought.content, type: latestThought.type }
          : null,
        createdAt: chain.createdAt,
        updatedAt: chain.updatedAt,
      },
    }
  },
})

export const sequentialThinking = createPiece({
  displayName: 'Sequential Thinking',
  description: 'Structured thinking chains for AI agents. Add thoughts, branch into alternatives, and revise reasoning with full history tracking. Persistence scope is configured on the workspace integration.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/store.svg',
  authors: [],
  categories: [PieceCategory.CORE],
  auth: PieceAuth.None(),
  actions: [
    addThoughtAction,
    branchThoughtAction,
    reviseThoughtAction,
    getChainAction,
    summarizeChainAction,
  ],
  triggers: [],
})
