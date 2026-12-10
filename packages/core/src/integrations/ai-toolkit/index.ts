import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { generateObject, generateText } from 'ai'
import { z } from 'zod'
import { normalizeJsonObjectInput, type AskJsonResult, type JsonValue } from '../ai-json'
import { aiApiKeyProp, aiModelAuthProp, aiProviderProp, getAiSdkModel } from '../ai-model-catalog'

// ============================================================================
// AI Toolkit — Pre-prompted AI actions with multi-provider support
// ============================================================================

function simpleSchemaToZod(schemaObj?: Record<string, unknown>): z.ZodType {
  if (!schemaObj) return z.record(z.string(), z.unknown())
  return z.object(
    Object.entries(schemaObj).reduce(
      (acc, [key, type]) => {
        if (type === 'string') acc[key] = z.string()
        else if (type === 'number') acc[key] = z.number()
        else if (type === 'boolean') acc[key] = z.boolean()
        else if (type === 'array') acc[key] = z.array(z.unknown())
        else acc[key] = z.unknown()
        return acc
      },
      {} as Record<string, z.ZodType>
    )
  )
}

const askJsonAction = createAction({
  name: 'ask_json',
  displayName: 'Ask JSON',
  description: 'Ask the configured AI provider for structured JSON and return a parsed JSON value with raw text metadata.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({
      displayName: 'Prompt',
      description: 'The task or question to answer as JSON.',
      required: true,
    }),
    schema: Property.Json({
      displayName: 'JSON Schema or Shape',
      description: 'Optional JSON object describing the expected output shape, e.g. {"summary": "string", "claims": "array"}.',
      required: false,
    }),
    instructions: Property.LongText({
      displayName: 'Additional Instructions',
      description: 'Optional extra constraints for the JSON response.',
      required: false,
    }),
  },
  async run(context) {
    const prompt = context.propsValue.prompt as string
    const schemaObj = normalizeJsonObjectInput(context.propsValue.schema, 'schema')
    const instructions = context.propsValue.instructions as string | undefined
    const auth = context.auth as unknown as Record<string, unknown>
    const provider = auth.provider as string
    const apiKey = auth.apiKey as string
    const model = auth.model as string

    const aiModel = getAiSdkModel(provider, apiKey, model)
    const finalPrompt = [
      instructions?.trim(),
      'Return a JSON object. Do not include explanatory text outside the JSON value.',
      schemaObj
        ? `The JSON must conform to this schema or shape:\n${JSON.stringify(schemaObj, null, 2)}`
        : undefined,
      `Task:\n${prompt}`,
    ].filter((line): line is string => !!line).join('\n\n')

    const { object } = await generateObject({
      model: aiModel,
      schema: simpleSchemaToZod(schemaObj),
      prompt: finalPrompt,
    })

    const rawText = JSON.stringify(object)
    return {
      json: object as JsonValue,
      rawText,
      parsed: true,
      outputFormat: 'json',
      producedBy: 'ai-toolkit.ask_json',
      attempts: 1,
      schemaProvided: !!schemaObj,
    } satisfies AskJsonResult
  },
})

const extractStructuredDataAction = createAction({
  name: 'extract_structured_data',
  displayName: 'Extract Structured Data',
  description: 'Extract structured data from text using a JSON schema. AI validates and parses the output.',
  requireAuth: true,
  props: {
    text: Property.LongText({
      displayName: 'Text',
      description: 'Text to extract data from',
      required: true,
    }),
    schema: Property.Json({
      displayName: 'JSON Schema',
      description: 'Zod-compatible schema object defining the expected output structure (e.g., {"name": "string", "age": "number"})',
      required: true,
    }),
    instructions: Property.LongText({
      displayName: 'Additional Instructions',
      description: 'Optional additional context or instructions for the AI',
      required: false,
    }),
  },
  async run(context) {
    const text = context.propsValue.text as string
    const schemaObj = context.propsValue.schema as Record<string, unknown>
    const instructions = context.propsValue.instructions as string | undefined
    const auth = context.auth as unknown as Record<string, unknown>
    const provider = auth.provider as string
    const apiKey = auth.apiKey as string
    const model = auth.model as string

    const zodSchema = simpleSchemaToZod(schemaObj)

    const aiModel = getAiSdkModel(provider, apiKey, model)

    const prompt = instructions
      ? `${instructions}\n\nExtract the following information from the text:\n\n${text}`
      : `Extract the following information from the text:\n\n${text}`

    try {
      const { object } = await generateObject({
        model: aiModel,
        schema: zodSchema,
        prompt,
      })

      return { success: true, data: object }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      return { success: false, error: message }
    }
  },
})

const classifyTextAction = createAction({
  name: 'classify_text',
  displayName: 'Classify Text',
  description: 'Classify text into one of the provided categories with confidence score and reasoning.',
  requireAuth: true,
  props: {
    text: Property.LongText({
      displayName: 'Text',
      description: 'Text to classify',
      required: true,
    }),
    categories: Property.Array({
      displayName: 'Categories',
      description: 'Array of category labels (e.g., ["positive", "negative", "neutral"])',
      required: true,
    }),
    instructions: Property.LongText({
      displayName: 'Additional Instructions',
      description: 'Optional additional context or classification criteria',
      required: false,
    }),
  },
  async run(context) {
    const text = context.propsValue.text as string
    const categories = context.propsValue.categories as string[]
    const instructions = context.propsValue.instructions as string | undefined
    const auth = context.auth as unknown as Record<string, unknown>
    const provider = auth.provider as string
    const apiKey = auth.apiKey as string
    const model = auth.model as string

    const schema = z.object({
      category: z.enum(categories as [string, ...string[]]),
      confidence: z.number().min(0).max(1),
      reasoning: z.string(),
    })

    const aiModel = getAiSdkModel(provider, apiKey, model)

    const prompt = instructions
      ? `${instructions}\n\nClassify the following text into one of these categories: ${categories.join(', ')}\n\nText: ${text}`
      : `Classify the following text into one of these categories: ${categories.join(', ')}\n\nProvide your confidence as a number between 0 and 1, and explain your reasoning.\n\nText: ${text}`

    try {
      const { object } = await generateObject({
        model: aiModel,
        schema,
        prompt,
      })

      return { success: true, ...object }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      return { success: false, error: message }
    }
  },
})

const transformDataAction = createAction({
  name: 'transform_data',
  displayName: 'Transform Data',
  description: 'Transform data using natural language instructions. AI reshapes the input data according to your requirements.',
  requireAuth: true,
  props: {
    input: Property.Json({
      displayName: 'Input Data',
      description: 'Data to transform (any JSON-serializable value)',
      required: true,
    }),
    instructions: Property.LongText({
      displayName: 'Transformation Instructions',
      description: 'Natural language description of how to transform the data (e.g., "Convert all field names to camelCase", "Extract only users with status active")',
      required: true,
    }),
    outputSchema: Property.Json({
      displayName: 'Output Schema',
      description: 'Optional Zod-compatible schema for the output (e.g., {"users": "array", "count": "number"}). If omitted, AI decides the structure.',
      required: false,
    }),
  },
  async run(context) {
    const input = context.propsValue.input
    const instructions = context.propsValue.instructions as string
    const outputSchemaObj = context.propsValue.outputSchema as Record<string, unknown> | undefined
    const auth = context.auth as unknown as Record<string, unknown>
    const provider = auth.provider as string
    const apiKey = auth.apiKey as string
    const model = auth.model as string

    const aiModel = getAiSdkModel(provider, apiKey, model)

    if (outputSchemaObj) {
      // Structured output with schema
      const zodSchema = simpleSchemaToZod(outputSchemaObj)

      const prompt = `Transform the following data according to these instructions:\n\n${instructions}\n\nInput data:\n${JSON.stringify(input, null, 2)}`

      try {
        const { object } = await generateObject({
          model: aiModel,
          schema: zodSchema,
          prompt,
        })

        return { success: true, output: object }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        return { success: false, error: message }
      }
    } else {
      // Unstructured output - ask AI to return JSON
      const prompt = `Transform the following data according to these instructions:\n\n${instructions}\n\nInput data:\n${JSON.stringify(input, null, 2)}\n\nReturn the transformed data as valid JSON.`

      try {
        const { text } = await generateText({
          model: aiModel,
          prompt,
        })

        // Try to parse the output as JSON
        try {
          const output = JSON.parse(text)
          return { success: true, output }
        } catch {
          // If parsing fails, return as text
          return { success: true, output: text }
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        return { success: false, error: message }
      }
    }
  },
})

const generateTextAction = createAction({
  name: 'generate_text',
  displayName: 'Generate Text',
  description: 'Generate text from a template with context variables and optional length constraints.',
  requireAuth: true,
  props: {
    template: Property.LongText({
      displayName: 'Template',
      description: 'Text template or prompt (e.g., "Write a product description for {{productName}}")',
      required: true,
    }),
    context: Property.Json({
      displayName: 'Context',
      description: 'Context variables to fill into the template (e.g., {"productName": "Widget Pro", "features": ["Fast", "Reliable"]})',
      required: false,
    }),
    maxLength: Property.Number({
      displayName: 'Max Length',
      description: 'Maximum length in characters (approximate). If omitted, AI decides length.',
      required: false,
    }),
  },
  async run(context) {
    const template = context.propsValue.template as string
    const contextData = (context.propsValue.context as Record<string, unknown>) || {}
    const maxLength = context.propsValue.maxLength as number | undefined
    const auth = context.auth as unknown as Record<string, unknown>
    const provider = auth.provider as string
    const apiKey = auth.apiKey as string
    const model = auth.model as string

    const aiModel = getAiSdkModel(provider, apiKey, model)

    // Replace template variables
    let prompt = template
    for (const [key, value] of Object.entries(contextData)) {
      const placeholder = new RegExp(`\\{\\{${key}\\}\\}`, 'g')
      prompt = prompt.replace(placeholder, String(value))
    }

    // Add length constraint if provided
    if (maxLength) {
      prompt += `\n\nKeep the response under ${maxLength} characters.`
    }

    try {
      const { text } = await generateText({
        model: aiModel,
        prompt,
      })

      return { success: true, text, length: text.length }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      return { success: false, error: message }
    }
  },
})

export const aiToolkit = createPiece({
  displayName: 'AI Toolkit',
  description: 'Pre-prompted AI actions with multi-provider support (OpenAI, Anthropic, Google, xAI). Extract structured data, classify text, transform data, and generate text.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.CustomAuth({
    props: {
      provider: aiProviderProp,
      apiKey: aiApiKeyProp,
      model: aiModelAuthProp,
    },
    required: true,
  }),
  actions: [askJsonAction, extractStructuredDataAction, classifyTextAction, transformDataAction, generateTextAction],
  triggers: [],
})
