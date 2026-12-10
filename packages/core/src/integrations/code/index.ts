import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten-core'
import { getQuickJSModule } from '../../engine/quickjs'

// ============================================================================
// Code Piece — Lightweight code execution using QuickJS WASM sandbox
//
// Works identically on Node.js and Cloudflare Workers.
// No unsafe_eval, no node:vm — pure WASM isolation.
// ============================================================================

const runCodeAction = createAction({
  name: 'run_code',
  displayName: 'Run Code',
  description: 'Execute JavaScript code in a restricted sandbox. No network, no filesystem, no imports — pure data transformation.',
  requireAuth: false,
  props: {
    code: Property.LongText({
      displayName: 'Code',
      description: 'JavaScript code to execute. The return value of the last expression is captured as output. `inputs` variable contains your input data.',
      required: true,
    }),
    inputs: Property.Json({
      displayName: 'Inputs',
      description: 'Data to pass as the `inputs` variable inside the code',
      required: false,
      defaultValue: {},
    }),
  },
  async run(context) {
    const code = context.propsValue.code as string
    const inputs = (context.propsValue.inputs as Record<string, unknown>) || {}

    const logs: string[] = []
    const timeoutMs = 10_000

    try {
      const QuickJS = await getQuickJSModule()
      const { shouldInterruptAfterDeadline } = await import('quickjs-emscripten')
      const runtime = QuickJS.newRuntime()
      runtime.setMemoryLimit(10 * 1024 * 1024) // 10MB
      runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs))

      const ctx = runtime.newContext()

      try {
        // Install console
        installConsole(ctx, logs)

        // Install inputs variable via JSON roundtrip
        const inputsJson = JSON.stringify(inputs)
        const inputsHandle = ctx.unwrapResult(ctx.evalCode(`(${inputsJson})`))
        ctx.setProp(ctx.global, 'inputs', inputsHandle)
        inputsHandle.dispose()

        // Wrap in async IIFE for top-level await support
        const wrappedCode = `(async () => {\n${code}\n})()`
        const result = ctx.evalCode(wrappedCode, 'code-piece.js')

        if (result.error) {
          const errVal = ctx.dump(result.error)
          result.error.dispose()
          const errMsg = typeof errVal === 'object' && errVal !== null && 'message' in errVal
            ? String((errVal as { message: unknown }).message)
            : String(errVal)
          throw new Error(errMsg)
        }

        // Process microtasks (e.g. Promise.resolve chains)
        runtime.executePendingJobs()

        // Read promise result
        const state = ctx.getPromiseState(result.value)
        let output: unknown

        if (state.type === 'fulfilled') {
          output = state.value ? ctx.dump(state.value) : undefined
          state.value?.dispose()
        } else if (state.type === 'rejected') {
          let errMsg = 'Unknown error'
          if (state.error) {
            const errVal = ctx.dump(state.error)
            errMsg = typeof errVal === 'object' && errVal !== null && 'message' in errVal
              ? String((errVal as { message: unknown }).message)
              : String(errVal)
            state.error.dispose()
          }
          result.value.dispose()
          throw new Error(errMsg)
        } else {
          result.value.dispose()
          throw new Error('Code execution did not complete')
        }

        result.value.dispose()
        return { output, logs }
      } finally {
        ctx.dispose()
        runtime.dispose()
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      return { output: null, logs, error: message }
    }
  },
})

function installConsole(context: QuickJSContext, logs: string[]): void {
  const consoleHandle = context.newObject()

  for (const [method, prefix] of Object.entries({
    log: '',
    warn: '[warn] ',
    error: '[error] ',
    info: '',
  })) {
    const fnHandle = context.newFunction(method, (...args: QuickJSHandle[]) => {
      const message = args.map((h) => {
        try { return String(context.dump(h)) }
        catch { return '[object]' }
      }).join(' ')
      logs.push(prefix ? `${prefix}${message}` : message)
    })
    context.setProp(consoleHandle, method, fnHandle)
    fnHandle.dispose()
  }

  context.setProp(context.global, 'console', consoleHandle)
  consoleHandle.dispose()
}

export const code = createPiece({
  displayName: 'JavaScript Sandbox',
  description: 'Run lightweight JavaScript in a restricted sandbox for pure data transformation and computation. No auth, network, filesystem, or imports.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/code.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [runCodeAction],
  triggers: [],
})
