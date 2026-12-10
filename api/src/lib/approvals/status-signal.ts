import type { Runtime } from '@weavz/core/providers'

const APPROVAL_STATUS_SIGNAL_PREFIX = 'approval-status-change:'
const APPROVAL_STATUS_SIGNAL_TTL_SECONDS = 300

type ApprovalStatusSignal = {
  approvalId: string
  status: string
  changedAt: number
}

function signalKey(approvalId: string): string {
  return `${APPROVAL_STATUS_SIGNAL_PREFIX}${approvalId}`
}

export async function signalApprovalStatusChange(
  runtime: Runtime,
  approval: { id: string; status: string },
  changedAt = Date.now(),
): Promise<void> {
  const signal: ApprovalStatusSignal = {
    approvalId: approval.id,
    status: approval.status,
    changedAt,
  }
  await runtime.cache.set(signalKey(approval.id), JSON.stringify(signal), APPROVAL_STATUS_SIGNAL_TTL_SECONDS)
}

export async function readApprovalStatusChangeSignal(
  runtime: Runtime,
  approvalIds: string[],
  changedAfter: number,
): Promise<ApprovalStatusSignal | null> {
  const signals = await Promise.all(approvalIds.map(async (approvalId) => {
    const raw = await runtime.cache.get(signalKey(approvalId))
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as Partial<ApprovalStatusSignal>
      if (
        parsed.approvalId !== approvalId
        || typeof parsed.status !== 'string'
        || typeof parsed.changedAt !== 'number'
        || parsed.changedAt < changedAfter
      ) {
        return null
      }
      return parsed as ApprovalStatusSignal
    } catch {
      return null
    }
  }))

  return signals.find((signal): signal is ApprovalStatusSignal => !!signal) || null
}
