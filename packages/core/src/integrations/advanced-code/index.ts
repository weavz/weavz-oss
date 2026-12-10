import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import {
  buildAdvancedCodeExecutionPlan,
  createSandboxClient,
  normalizeAdvancedCodeSettings,
  type AdvancedCodeExecutionPlan,
  type SandboxUsageMeter,
  type SandboxExecutionLease,
  SandboxStorageUnavailableError,
} from '../../lib/sandbox/sandbox-client'

// ============================================================================
// Sandbox Piece — full JS/Python/Shell via managed sandbox runtime
//
// Only registered when a sandbox worker URL or service binding is configured.
// ============================================================================

const runCodeAction = createAction({
  name: 'run_code',
  displayName: 'Run Code',
  description:
    'Execute JavaScript, Python, or shell commands in an isolated managed runtime. Uses the workspace integration sandbox policy for persistence and storage.',
  requireAuth: false,
  props: {
    language: Property.StaticDropdown({
      displayName: 'Language',
      description: 'The language or mode to execute',
      required: true,
      defaultValue: 'javascript',
      options: {
        options: [
          { label: 'JavaScript', value: 'javascript' },
          { label: 'Python', value: 'python' },
          { label: 'Shell', value: 'shell' },
        ],
      },
    }),
    code: Property.LongText({
      displayName: 'Code',
      description: 'Code or command to execute',
      required: true,
    }),
  },
  async run(context) {
    const language = context.propsValue.language as 'javascript' | 'python' | 'shell'
    const userCode = context.propsValue.code as string

    // Internal sandbox config and policy are injected by the API executor.
    const propsAny = context.propsValue as Record<string, unknown>
    const advancedCodeSettings = normalizeAdvancedCodeSettings(propsAny.__advancedCodeSettings)
    const timeout = advancedCodeSettings.timeoutSeconds * 1000
    const sandboxConfig = propsAny.__sandboxConfig as
      | {
          workerUrl?: string
          workerBinding?: { fetch: (request: Request) => Promise<Response> }
          secret?: string
          orgId?: string
          workspaceId?: string
          endUserId?: string
          headers?: HeadersInit
          meter?: SandboxUsageMeter
          storagePreflightComplete?: boolean
        }
      | undefined

    const client = createSandboxClient(sandboxConfig?.workerUrl, sandboxConfig?.secret, sandboxConfig?.workerBinding)
    if (!client) {
      throw new Error(
        'Managed code runtime is not configured.'
      )
    }

    const plan = (propsAny.__advancedCodeExecutionPlan as AdvancedCodeExecutionPlan | undefined)
      ?? await buildAdvancedCodeExecutionPlan({
        settings: advancedCodeSettings,
        orgId: sandboxConfig?.orgId,
        workspaceId: sandboxConfig?.workspaceId,
        endUserId: sandboxConfig?.endUserId,
      })

    // The API executor checks the server-built storage plan before admission.
    // Direct trusted piece consumers still check before invoking a meter.
    if (plan.storagePath && !sandboxConfig?.storagePreflightComplete) {
      if (!client.assertStorageAvailable) throw new SandboxStorageUnavailableError()
      await client.assertStorageAvailable(sandboxConfig?.headers)
    }

    const execute = async (boundedTimeoutMs: number, lease?: SandboxExecutionLease) => {
      if (language === 'shell') {
        const result = await client.execCommand({
          sandboxId: lease?.sandboxId ?? plan.sandboxId,
          lease,
          command: userCode,
          timeout: boundedTimeoutMs,
          storageMount: plan.storagePath ? { prefix: plan.storagePath } : undefined,
          headers: sandboxConfig?.headers,
        })
        return {
          value: { output: { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode }, error: !result.success ? `Shell command failed (exit ${result.exitCode}): ${result.stderr || result.stdout}` : undefined },
          completed: Number.isFinite(result.durationMs), durationMs: result.durationMs, lease: result.lease,
        }
      }
      const result = await client.runCode({
        sandboxId: lease?.sandboxId ?? plan.sandboxId,
        lease,
        code: userCode,
        language,
        context: {},
        timeout: boundedTimeoutMs,
        storageMount: plan.storagePath ? { prefix: plan.storagePath } : undefined,
        headers: sandboxConfig?.headers,
      })

      return {
        value: { output: result.output ?? { logs: result.logs }, error: result.error ? `${language} execution error: ${result.error}` : undefined },
        completed: Number.isFinite(result.durationMs), durationMs: result.durationMs, lease: result.lease,
      }
    }
    const outcome = sandboxConfig?.meter ? await sandboxConfig.meter(timeout, execute, { sandboxId: plan.sandboxId, persistent: plan.persistSandbox }) : (await execute(timeout)).value
    if (outcome.error) throw new Error(outcome.error)
    return outcome.output
  },
})

export const advancedCode = createPiece({
  displayName: 'Sandbox',
  description:
    'Run JavaScript, Python, or shell commands in an isolated managed sandbox. Uses workspace integration settings for persistence and filesystem mounting.',
  logoUrl: 'https://cdn.activepieces.com/pieces/new-core/code.svg',
  authors: [],
  categories: [PieceCategory.CORE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.None(),
  actions: [runCodeAction],
  triggers: [],
})
