/**
 * CF Sandbox Executor — runs code-mode JavaScript in a Cloudflare Sandbox container
 * via the separate sandbox worker.
 *
 * Architecture:
 * 1. Main API registers execution context in the callback registry
 * 2. Main API sends bridge runtime + user code to the sandbox worker via HTTP
 * 3. Sandbox worker writes files to container, runs them with `node`
 * 4. Bridge creates the `weavz` global with HTTP callback proxies
 * 5. User code calls weavz.integration.action() → HTTP POST to Main API's callback endpoint
 * 6. Main API's callback endpoint executes the integration action and returns the result
 * 7. Container finishes, sandbox worker returns structured output to Main API
 */

import type { Runtime } from '@weavz/core/providers'
import type { McpServer, McpServerTool } from '@weavz/core/db'
import { registerExecution, removeExecution } from './callback-registry'
import type { SandboxResult, ActionTrace, CodeApprovalOptions } from '../mcp/sandbox'
import type { SandboxClient, SandboxExecutionLease } from '@weavz/core/sandbox'
import { SandboxQuotaExceededError, withPrepaidCodeSandbox } from '@weavz/core/billing'
import { assertNoCodeNamespaceCollisions, codeSafeName } from '../mcp/code-names'
import { markSandboxDestroyed, trackSandboxInstance } from './instances'
import { outboundHeaderRecordWithObservability } from '../observability/propagation'
import type { ObservabilityContext } from '@weavz/core/observability'
import { recordOperationSpan } from '../observability/spans'
import { captureLastExpressionReturn } from '../mcp/code-output'
import { acquireCodeModeSandboxLease, releaseCodeModeSandboxLease, replenishCodeModeSandboxPool } from './code-mode-pool'
import { CODE_MODE_SANDBOX_TIMEOUT_MS } from '../mcp/settings'

function spanTimingAttributes(
  timings: Record<string, number | undefined>,
  workerTimings?: {
    materializeMs?: number
    writeFileMs?: number
    execMs?: number
    parseMs?: number
    totalMs?: number
  },
): Record<string, number> {
  const attributes: Record<string, number> = {}
  for (const [key, value] of Object.entries(timings)) {
    if (typeof value === 'number' && Number.isFinite(value)) attributes[`timing.${key}`] = value
  }
  if (workerTimings) {
    for (const [key, value] of Object.entries(workerTimings)) {
      if (typeof value === 'number' && Number.isFinite(value)) attributes[`sandbox_worker.timing.${key}`] = value
    }
  }
  return attributes
}

/**
 * Generate the bridge runtime JS that creates the weavz global object.
 * Each weavz.integration.action() call makes an HTTP POST to the callback URL.
 */
function generateBridgeRuntime(
  callbackUrl: string,
  toolsByAlias: Map<string, Array<{ actionName: string; integrationName: string; integrationAlias: string }>>,
  callbackHeaders: Record<string, string> = {},
): string {
  const integrationBlocks: string[] = []
  const aliasToIntegration: Record<string, string> = {}

  for (const [alias, tools] of toolsByAlias) {
    if (tools[0]) aliasToIntegration[alias] = tools[0].integrationName
    const safeName = codeSafeName(alias)
    const actions: string[] = []

    for (const tool of tools) {
      actions.push(`
    async ${codeSafeName(tool.actionName)}(input = {}) {
      return __weavzCall('${tool.integrationName}', '${tool.actionName}', input, '${tool.integrationAlias}');
    }`)
    }

    integrationBlocks.push(`  ${safeName}: {${actions.join(',')}\n  }`)
  }

  return `
// Weavz Bridge Runtime — generated per execution
// Makes scoped callbacks for integration action execution
(() => {
const __CALLBACK_URL = ${JSON.stringify(callbackUrl)};
const __CALLBACK_TOKEN = (() => {
  const token = globalThis.process?.env?.WEAVZ_CALLBACK_TOKEN || '';
  try { delete globalThis.process?.env?.WEAVZ_CALLBACK_TOKEN; } catch {}
  return token;
})();
const __ALIAS_TO_INTEGRATION = ${JSON.stringify(aliasToIntegration)};
const __CALLBACK_HEADERS = ${JSON.stringify(callbackHeaders)};
const __actionsExecuted = [];
const __consoleLogs = [];
const __fetch = globalThis.fetch.bind(globalThis);
const __jsonStringify = JSON.stringify.bind(JSON);

function __getCallbackToken() {
  if (!__CALLBACK_TOKEN) throw new Error('Weavz callback token unavailable');
  return __CALLBACK_TOKEN;
}

async function __weavzCall(integration, action, input, alias) {
  const start = Date.now();
  const trace = { integration, integrationAlias: alias, action, duration: 0, success: false };
  try {
    const res = await __fetch(__CALLBACK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + __getCallbackToken(),
        ...__CALLBACK_HEADERS,
      },
      body: __jsonStringify({ integration, action, input, alias }),
    });
    const data = await res.json();
    trace.duration = Date.now() - start;
    if (!res.ok || data.error) {
      trace.error = data.error || 'Unknown error';
      __actionsExecuted.push(trace);
      throw new Error(trace.error);
    }
    trace.success = true;
    __actionsExecuted.push(trace);
    return data.result;
  } catch (err) {
    if (!trace.duration) trace.duration = Date.now() - start;
    if (!trace.error) trace.error = err.message || String(err);
    if (!__actionsExecuted.includes(trace)) __actionsExecuted.push(trace);
    throw err;
  }
}

async function __weavzOptions(integration, action, propName, context, alias) {
  const resolvedAlias = alias || (__ALIAS_TO_INTEGRATION[integration] ? integration : undefined);
  const resolvedIntegration = __ALIAS_TO_INTEGRATION[integration] || integration;
  const res = await __fetch(__CALLBACK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + __getCallbackToken(),
      ...__CALLBACK_HEADERS,
    },
    body: __jsonStringify({ type: 'options', integration: resolvedIntegration, action, propName, context, alias: resolvedAlias }),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error || 'Unknown error');
  return data.result;
}

async function __weavzSchema(integration, action, context, alias) {
  const resolvedAlias = alias || (__ALIAS_TO_INTEGRATION[integration] ? integration : undefined);
  const resolvedIntegration = __ALIAS_TO_INTEGRATION[integration] || integration;
  const res = await __fetch(__CALLBACK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + __getCallbackToken(),
      ...__CALLBACK_HEADERS,
    },
    body: __jsonStringify({ type: 'schema', integration: resolvedIntegration, action, context: context || {}, alias: resolvedAlias }),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error || 'Unknown error');
  return data.result;
}

async function __weavzValidate(integration, action, input, alias) {
  const resolvedAlias = alias || (__ALIAS_TO_INTEGRATION[integration] ? integration : undefined);
  const resolvedIntegration = __ALIAS_TO_INTEGRATION[integration] || integration;
  const res = await __fetch(__CALLBACK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + __getCallbackToken(),
      ...__CALLBACK_HEADERS,
    },
    body: __jsonStringify({ type: 'validate', integration: resolvedIntegration, action, input: input || {}, alias: resolvedAlias }),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error || 'Unknown error');
  return data.result;
}

const __weavzApi = Object.freeze({
${integrationBlocks.join(',\n')},
  $options: __weavzOptions,
  $schema: __weavzSchema,
  $validate: __weavzValidate,
});
Object.defineProperty(globalThis, 'weavz', { value: __weavzApi, writable: false, configurable: false });

// Capture console.log output
const __origConsole = { log: console.log, warn: console.warn, error: console.error, info: console.info };
console.log = (...args) => { __consoleLogs.push(args.map(String).join(' ')); __origConsole.log(...args); };
console.warn = (...args) => { __consoleLogs.push('[warn] ' + args.map(String).join(' ')); __origConsole.warn(...args); };
console.error = (...args) => { __consoleLogs.push('[error] ' + args.map(String).join(' ')); __origConsole.error(...args); };
console.info = (...args) => { __consoleLogs.push(args.map(String).join(' ')); __origConsole.info(...args); };
Object.defineProperty(globalThis, '__weavzRuntime', {
  value: Object.freeze({
    getLogs: () => __consoleLogs.slice(),
    getActionsExecuted: () => __actionsExecuted.slice(),
  }),
  writable: false,
  configurable: false,
});
})();
`
}

/**
 * Generate the runner script that wraps user code and captures output.
 */
function generateRunnerScript(userCode: string): string {
  const executableCode = captureLastExpressionReturn(userCode)
  return `
// Runner — wraps user code in async IIFE, captures output
(async () => {
  try {
    const __result = await (async () => {
${executableCode}
    })();
    // Output result as JSON for the Worker to parse
    const output = JSON.stringify({
      success: true,
      output: __result,
      logs: globalThis.__weavzRuntime.getLogs(),
      actionsExecuted: globalThis.__weavzRuntime.getActionsExecuted(),
    });
    process.stdout.write('\\n__WEAVZ_RESULT__' + output + '__WEAVZ_END__\\n');
  } catch (err) {
    const output = JSON.stringify({
      success: false,
      output: null,
      logs: globalThis.__weavzRuntime.getLogs(),
      actionsExecuted: globalThis.__weavzRuntime.getActionsExecuted(),
      error: err.message || String(err),
    });
    process.stdout.write('\\n__WEAVZ_RESULT__' + output + '__WEAVZ_END__\\n');
  }
})();
`
}

/**
 * Execute code in a CF Sandbox container via the sandbox worker HTTP API.
 *
 * @param sandboxClient - HTTP client for the sandbox worker
 * @param runtime - Weavz runtime (db, config, providers)
 * @param mcpServer - The MCP server this execution belongs to
 * @param serverTools - Tools configured on the server
 * @param code - User code to execute
 * @param timeoutMs - Execution timeout (default 5 minutes)
 */
export async function executeCfSandboxCode(
  sandboxClient: SandboxClient,
  runtime: Runtime,
  mcpServer: McpServer,
  serverTools: McpServerTool[],
  code: string,
  timeoutMs = CODE_MODE_SANDBOX_TIMEOUT_MS,
  observability?: ObservabilityContext,
  approvalOptions?: CodeApprovalOptions,
): Promise<SandboxResult> {
  const start = Date.now()
  const timings: Record<string, number | undefined> = {}
  assertNoCodeNamespaceCollisions(serverTools)

  let phaseStart = Date.now()
  const sandboxLease = await acquireCodeModeSandboxLease(runtime, mcpServer)
  timings.lease_acquire_ms = Date.now() - phaseStart
  const sandboxId = sandboxLease.sandboxId
  const spanAttributes = {
    'remote.worker.name': 'sandbox',
    'org.id': mcpServer.orgId,
    'workspace.id': mcpServer.workspaceId || undefined,
    'end_user.id': mcpServer.endUserId || undefined,
    'mcp.server_id': mcpServer.id,
    'mcp.mode': 'CODE',
    'sandbox.id': sandboxId,
    'sandbox.pool': sandboxLease.pooled,
    'sandbox.pool.slot': sandboxLease.slot,
    'timeout.ms': timeoutMs,
    'tool.count': serverTools.length,
  }
  phaseStart = Date.now()
  await trackSandboxInstance(runtime.db, {
    orgId: mcpServer.orgId,
    workspaceId: mcpServer.workspaceId || undefined,
    endUserId: mcpServer.endUserId || undefined,
    sandboxId,
    runtime: 'mcp-code',
    persistent: false,
  })
  timings.instance_track_ms = Date.now() - phaseStart

  // Callbacks resolve credentials for the requested tool through their own
  // request-bound runtime. Preloading the entire catalog delays even pure JS
  // runs and repeats failed lookups for every action of an unconnected app.
  // Keep this empty so same-isolate callbacks use the established lazy path,
  // just like callbacks reconstructed in a different isolate.
  const authCache = new Map<string, unknown>()
  timings.auth_pre_resolve_ms = 0

  // Register execution context for callbacks
  phaseStart = Date.now()
  const callbackToken = registerExecution({
    mcpServer,
    serverTools,
    authCache,
    source: approvalOptions?.source,
    mcpAuthMethod: approvalOptions?.mcpAuthMethod,
    approvedPolicyIds: approvalOptions?.approvedPolicyIds,
    approvedCodeRunActionGrants: approvalOptions?.approvedCodeRunActionGrants,
    approvedCodeRunApprovalId: approvalOptions?.approvedCodeRunApprovalId,
    codeRunCode: approvalOptions?.codeRunCode,
    codeRunApprovalInput: approvalOptions?.codeRunApprovalInput,
    createdAt: Date.now(),
  })
  timings.callback_register_ms = Date.now() - phaseStart

  // Persist token → mcpServerId in shared cache for cross-isolate resilience.
  // In-memory registry only works when the callback hits the same Worker isolate;
  // on CF Workers the sandbox container's HTTP callback may land on a different isolate.
  phaseStart = Date.now()
  if (runtime.cache) {
    await runtime.cache.set(
      `sandbox-cb:${callbackToken}`,
      JSON.stringify({
        mcpServerId: mcpServer.id,
        endUserId: mcpServer.endUserId || null,
        source: approvalOptions?.source,
        mcpAuthMethod: approvalOptions?.mcpAuthMethod,
        approvedPolicyIds: approvalOptions?.approvedPolicyIds,
        approvedCodeRunActionGrants: approvalOptions?.approvedCodeRunActionGrants,
        approvedCodeRunApprovalId: approvalOptions?.approvedCodeRunApprovalId,
        codeRunCode: approvalOptions?.codeRunCode,
        codeRunApprovalInput: approvalOptions?.codeRunApprovalInput,
      }),
      300, // 5 minutes (matches TTL_MS in callback-registry)
    ).catch(() => {}) // non-critical — in-memory path still works for same-isolate
  }

  timings.callback_cache_ms = Date.now() - phaseStart

  const callbackBaseUrl = runtime.config.sandboxCallbackUrl || runtime.config.publicUrl
  const callbackUrl = `${callbackBaseUrl}/api/internal/sandbox/callback`
  let keepPooledSandbox = false

  try {
    // Group tools by alias for bridge generation
    phaseStart = Date.now()
    const toolsByAlias = new Map<string, Array<{ actionName: string; integrationName: string; integrationAlias: string }>>()
    for (const tool of serverTools) {
      const group = toolsByAlias.get(tool.integrationAlias) || []
      group.push({ actionName: tool.actionName, integrationName: tool.integrationName, integrationAlias: tool.integrationAlias })
      toolsByAlias.set(tool.integrationAlias, group)
    }

    // Generate bridge runtime and runner script
    const propagationHeaders = outboundHeaderRecordWithObservability(undefined, observability)
    const bridgeRuntime = generateBridgeRuntime(callbackUrl, toolsByAlias, propagationHeaders)
    const runner = generateRunnerScript(code)
    const fullScript = bridgeRuntime + '\n' + runner
    timings.script_generation_ms = Date.now() - phaseStart

    // Execute via sandbox worker HTTP API
    phaseStart = Date.now()
    const invoke = async (boundedTimeoutMs: number, lease?: SandboxExecutionLease) => {
      const result = await sandboxClient.executeCode({
        sandboxId: lease?.sandboxId ?? sandboxId,
        lease,
        code: fullScript,
        bridgeRuntime,
        callbackUrl,
        callbackToken,
        timeout: boundedTimeoutMs,
        headers: propagationHeaders,
      })
      return { value: result, completed: Number.isFinite(result.durationMs), durationMs: result.durationMs, lease: result.lease }
    }
    const result = approvalOptions?.source === 'playground' && approvalOptions.mcpAuthMethod === 'dashboard' && !runtime.config.billingCountPlayground
      ? (await invoke(timeoutMs)).value
      : await withPrepaidCodeSandbox(runtime, { orgId: mcpServer.orgId, workspaceId: mcpServer.workspaceId, endUserId: mcpServer.endUserId }, timeoutMs, invoke, { sandboxId, persistent: false, stop: lease => sandboxClient.destroySandbox(lease.sandboxId, propagationHeaders) })
    timings.sandbox_worker_http_ms = Date.now() - phaseStart
    keepPooledSandbox = sandboxLease.pooled && (!result.error || result.errorKind === 'user')

    const duration = Date.now() - start
    const sandboxDurationMs = result.durationMs
    const sandboxTimings = {
      ...(result.timings || {}),
      leaseAcquireMs: timings.lease_acquire_ms,
      authPreResolveMs: timings.auth_pre_resolve_ms,
      instanceTrackMs: timings.instance_track_ms,
      callbackCacheMs: timings.callback_cache_ms,
      callbackRegisterMs: timings.callback_register_ms,
      scriptGenerationMs: timings.script_generation_ms,
      sandboxWorkerHttpMs: timings.sandbox_worker_http_ms,
    }
    const sandboxPool = {
      pooled: sandboxLease.pooled,
      ...(sandboxLease.slot !== undefined ? { slot: sandboxLease.slot } : {}),
      ...(sandboxLease.readyTtlSeconds ? { readyTtlSeconds: sandboxLease.readyTtlSeconds } : {}),
    }

    if (result.error) {
      recordOperationSpan({
        runtime,
        context: observability,
        name: 'weavz.sandbox.execute',
        startedAt: start,
        attributes: {
          ...spanAttributes,
          'action.count': (result.actionsExecuted || []).length,
          'sandbox.worker_duration_ms': sandboxDurationMs,
          ...(result.errorKind ? { 'sandbox.error_kind': result.errorKind } : {}),
          ...spanTimingAttributes(timings, result.timings),
        },
        error: new Error('Sandbox execution failed'),
        alwaysExport: true,
      })
      return {
        success: false,
        output: result.output,
        logs: result.logs || [],
        actionsExecuted: (result.actionsExecuted || []) as ActionTrace[],
        duration,
        sandboxDurationMs,
        sandboxTimings,
        sandboxPool,
        error: result.error,
      }
    }

    recordOperationSpan({
      runtime,
      context: observability,
      name: 'weavz.sandbox.execute',
      startedAt: start,
      attributes: {
        ...spanAttributes,
        'action.count': (result.actionsExecuted || []).length,
        'sandbox.worker_duration_ms': sandboxDurationMs,
        ...spanTimingAttributes(timings, result.timings),
      },
      alwaysExport: true,
    })

    return {
      success: true,
      output: result.output,
      logs: result.logs || [],
      actionsExecuted: (result.actionsExecuted || []) as ActionTrace[],
      duration,
      sandboxDurationMs,
      sandboxTimings,
      sandboxPool,
    }
  } catch (error: unknown) {
    if (timings.sandbox_worker_http_ms === undefined) timings.sandbox_worker_http_ms = Date.now() - phaseStart
    if (error instanceof SandboxQuotaExceededError) throw error
    const message = error instanceof Error ? error.message : String(error)
    recordOperationSpan({
      runtime,
      context: observability,
      name: 'weavz.sandbox.execute',
      startedAt: start,
      attributes: {
        ...spanAttributes,
        ...spanTimingAttributes(timings),
      },
      error: new Error('Sandbox execution failed'),
      alwaysExport: true,
    })
    return {
      success: false,
      output: null,
      logs: [],
      actionsExecuted: [],
      duration: Date.now() - start,
      sandboxTimings: {
        leaseAcquireMs: timings.lease_acquire_ms,
        authPreResolveMs: timings.auth_pre_resolve_ms,
        instanceTrackMs: timings.instance_track_ms,
        callbackCacheMs: timings.callback_cache_ms,
        callbackRegisterMs: timings.callback_register_ms,
        scriptGenerationMs: timings.script_generation_ms,
        sandboxWorkerHttpMs: timings.sandbox_worker_http_ms,
      },
      sandboxPool: {
        pooled: sandboxLease.pooled,
        ...(sandboxLease.slot !== undefined ? { slot: sandboxLease.slot } : {}),
        ...(sandboxLease.readyTtlSeconds ? { readyTtlSeconds: sandboxLease.readyTtlSeconds } : {}),
      },
      error: message,
    }
  } finally {
    removeExecution(callbackToken)
    runtime.cache?.delete(`sandbox-cb:${callbackToken}`).catch(() => {})
    if (sandboxLease.pooled && keepPooledSandbox) {
      await releaseCodeModeSandboxLease(runtime, mcpServer.id, sandboxLease, false).catch((error) => {
        console.error(`[MCP] Failed to release CODE sandbox pool lease ${sandboxId}:`, error)
      })
    } else {
      const cleanup = (async () => {
        let destroyedOrRetired = false
        try {
          await sandboxClient.destroySandbox(sandboxId)
          await markSandboxDestroyed(runtime.db, sandboxId)
          destroyedOrRetired = true
        } catch (error) {
          console.error(`[MCP] Failed to destroy CODE sandbox ${sandboxId}:`, error)
          destroyedOrRetired = sandboxLease.pooled
        }

        await releaseCodeModeSandboxLease(runtime, mcpServer.id, sandboxLease, destroyedOrRetired).catch((error) => {
          console.error(`[MCP] Failed to release CODE sandbox pool lease ${sandboxId}:`, error)
        })
        await replenishCodeModeSandboxPool(sandboxClient, runtime, mcpServer, observability).catch((error) => {
          console.error(`[MCP] Failed to replenish CODE sandbox pool for server ${mcpServer.id}:`, error)
        })
      })()
      if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(cleanup)
      else await cleanup
    }
  }
}
