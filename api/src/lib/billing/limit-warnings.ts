import { maybeSendBillingLimitWarning, type BillingLimitMetric } from '@weavz/core/billing'
import type { BaseRuntime } from '@weavz/core/providers'

export function enqueueBillingLimitWarning(
  runtime: BaseRuntime,
  params: {
    orgId: string
    metric: BillingLimitMetric
    metricLabel: string
    current: number
    limit: number
    planName: string
  },
) {
  const promise = maybeSendBillingLimitWarning({
    db: runtime.db,
    cache: runtime.cache,
    config: runtime.config,
    orgId: params.orgId,
    metric: params.metric,
    metricLabel: params.metricLabel,
    current: params.current,
    limit: params.limit,
    planName: params.planName,
  }).catch(error => console.error(`[BillingEmail] Failed to send ${params.metric} limit warning:`, error))

  if (runtime.executionCtx?.waitUntil) runtime.executionCtx.waitUntil(promise)
  else void promise
}

export function enqueueBillingQuotaResultWarning(
  runtime: BaseRuntime,
  params: {
    orgId: string
    metric: BillingLimitMetric
    metricLabel: string
    quota: { current: number; limit: number; plan: string }
    projectedIncrement?: number
  },
) {
  const projectedIncrement = params.projectedIncrement ?? 1
  const current = Number.isFinite(params.quota.limit) && params.quota.current < params.quota.limit
    ? params.quota.current + projectedIncrement
    : params.quota.current

  enqueueBillingLimitWarning(runtime, {
    orgId: params.orgId,
    metric: params.metric,
    metricLabel: params.metricLabel,
    current,
    limit: params.quota.limit,
    planName: params.quota.plan,
  })
}
