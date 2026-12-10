import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { generateObject } from 'ai'
import { z } from 'zod'
import { agentBrowserActions } from '../agent-browser'
import { getBrowserRunner, sessionIdProp } from '../agent-browser/shared'
import { aiApiKeyProp, aiModelAuthProp, aiProviderProp, getAiSdkModel } from '../ai-model-catalog'

type LlmAuth = {
  provider?: string
  apiKey?: string
  model?: string
}

function getLlm(context: unknown) {
  const auth = (context as { auth?: LlmAuth }).auth
  if (!auth?.apiKey || !auth.provider) {
    throw new Error('Connect a model provider to Agent Browser AI before running model-backed browser actions.')
  }
  return getAiSdkModel(auth.provider, auth.apiKey, auth.model)
}

function jsonSchemaToZod(schema: unknown): z.ZodType {
  const input = schema as Record<string, any> | undefined
  if (!input || typeof input !== 'object') return z.object({}).catchall(z.any())
  if (input.type === 'object' && input.properties) {
    const shape: Record<string, z.ZodType> = {}
    for (const [key, value] of Object.entries(input.properties)) shape[key] = jsonSchemaToZod(value)
    return z.object(shape)
  }
  if (input.type === 'array') return z.array(jsonSchemaToZod(input.items))
  if (input.type === 'number' || input.type === 'integer') return z.number()
  if (input.type === 'boolean') return z.boolean()
  if (input.type === 'string') return z.string()
  return z.any()
}

const ActStep = z.object({
  thought: z.string().describe('Brief reasoning for the next step.'),
  op: z.enum(['navigate', 'click', 'type', 'fill_form', 'select_option', 'hover', 'press_key', 'read_text', 'wait_for', 'done']),
  params: z.record(z.string(), z.any()).optional().describe('Params for the op. For element ops, target must be a ref from snapshot.'),
})

const actAction = createAction({
  name: 'act',
  displayName: 'Act',
  description: 'Use the configured model provider to complete a goal-level browser instruction.',
  requireAuth: true,
  props: {
    instruction: Property.LongText({ displayName: 'Instruction', required: true }),
    maxSteps: Property.Number({ displayName: 'Max steps', required: false, defaultValue: 12 }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    const { op } = getBrowserRunner(context)
    const model = getLlm(context)
    const instruction = String(context.propsValue.instruction)
    const maxSteps = Math.min(Number(context.propsValue.maxSteps || 12), 25)
    const steps: Array<Record<string, unknown>> = []

    for (let i = 0; i < maxSteps; i += 1) {
      const snap = String((await op('snapshot')).snapshot || '').slice(0, 6000)
      const { object } = await generateObject({
        model,
        schema: ActStep,
        prompt:
          `You are operating a web browser to accomplish a task.\n` +
          `Task: ${instruction}\n\n` +
          `Recent steps: ${JSON.stringify(steps.slice(-5))}\n\n` +
          `Current page snapshot. Act by ref, for example target "e5":\n${snap}\n\n` +
          `Choose one next operation. Element ops require target = a ref from the snapshot. ` +
          `Use op "done" when the task is complete or impossible.`,
      })

      if (object.op === 'done') {
        steps.push({ op: 'done', thought: object.thought })
        return { done: true, steps }
      }

      const result = await op(object.op, object.params || {}).catch((error) => ({ error: String(error) }))
      steps.push({
        op: object.op,
        params: object.params,
        thought: object.thought,
        result: JSON.stringify(result).slice(0, 200),
      })
    }

    return { done: false, steps, note: 'maxSteps reached' }
  },
})

const extractAction = createAction({
  name: 'extract',
  displayName: 'Extract',
  description: 'Use the configured model provider to extract structured data from the current page.',
  requireAuth: true,
  props: {
    instruction: Property.LongText({ displayName: 'What to extract', required: true }),
    schema: Property.Json({ displayName: 'JSON schema', description: 'Optional JSON Schema for the result shape.', required: false }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    const { op } = getBrowserRunner(context)
    const model = getLlm(context)
    const text = String((await op('read_text')).text || '').slice(0, 8000)
    const schema = context.propsValue.schema
      ? jsonSchemaToZod(context.propsValue.schema)
      : z.object({ data: z.any() })
    const { object } = await generateObject({
      model,
      schema,
      prompt: `Extract the following from the page.\nInstruction: ${String(context.propsValue.instruction)}\n\nPage text:\n${text}`,
    })
    return { data: object }
  },
})

const observeAction = createAction({
  name: 'observe',
  displayName: 'Observe',
  description: 'Use the configured model provider to identify page elements relevant to an instruction without acting.',
  requireAuth: true,
  props: {
    instruction: Property.LongText({ displayName: 'Instruction', required: true }),
    sessionId: sessionIdProp,
  },
  async run(context) {
    const { op } = getBrowserRunner(context)
    const model = getLlm(context)
    const snap = String((await op('snapshot')).snapshot || '').slice(0, 6000)
    const { object } = await generateObject({
      model,
      schema: z.object({
        candidates: z.array(z.object({
          target: z.string(),
          description: z.string(),
          suggestedOp: z.string(),
        })),
      }),
      prompt: `Given the instruction "${String(context.propsValue.instruction)}", list relevant elements from this page snapshot using their refs as target values:\n${snap}`,
    })
    return object
  },
})

export const agentBrowserAiActions = [actAction, extractAction, observeAction]

export const agentBrowserAi = createPiece({
  displayName: 'Agent Browser AI',
  description:
    'Give agents goal-level browser instructions instead of step-by-step clicks. Agent Browser AI can act on a task, extract structured page data, and find relevant page elements while preserving governed sessions, human handoff, and user-owned model credentials.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    description: 'Connect the model provider this browser agent should use.',
    required: true,
    props: {
      provider: aiProviderProp,
      apiKey: aiApiKeyProp,
      model: aiModelAuthProp,
    },
  }),
  actions: [...agentBrowserActions, ...agentBrowserAiActions],
  triggers: [],
})
